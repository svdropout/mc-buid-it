// Build mode: select volumes, remove / copy / paste / move blocks, and AI builds.

import { designerStatus, requestDesign } from '../build/ai';
import { account } from '../cloud/supabase';
import { DESIGN_LIMITS, designChanges, parseBlockInput, type DesignRequest } from '../build/design';
import { LAND_LABELS, LandKind, REPLACE_LABELS, Replace, bboxPositions, fillBlock, fillLand, guessLand } from '../build/fill';
import { Clip, Editor, Transform, transformClip, transformPoint, transformShapes } from '../build/editor';
import { clipGeometry, selectionGeometry } from '../build/ghost';
import { SHAPE_LABELS, Selection, Shape, ShapeKind, ShapeOp, selectionFromShapes, selectionPositions } from '../build/shapes';
import { cropClip, defaultAnchor, type Library, type Vec3 } from '../library/library';
import type { CameraState, Viewer } from '../render/viewer';
import type { WorkerPool } from '../worker/pool';
import { displayName } from '../world/blocks';
import { stateName } from '../world/state';
import type { BlockPick, Dimension } from '../world/types';

type ClickMode = 'shape' | 'paste';
type FillKind = 'block' | 'land' | 'opus';
type Anchor = 'center' | 'top' | 'below';

interface Deps {
  editor: Editor;
  pool: WorkerPool;
  viewer: Viewer;
  dim: () => Dimension;
  camera: () => CameraState;
  save: () => void;
  /** Block names seen in the world, for the fill block suggestions. */
  blockNames: () => string[];
  library: Library;
  worldName: () => string;
  /** Called after a selection is saved to the library. */
  onSavedToLibrary?: (id: string) => void;
}

/** Largest selection (in blocks) that can be saved to the library. */
const MAX_LIBRARY_BLOCKS = 2_000_000;

const PRESETS: Record<string, string> = {
  house: 'A cozy two-room wooden house with a stone foundation, a pitched roof, windows on every side, a porch, and a furnished interior.',
  tower: 'A tall stone watchtower with a spiral staircase inside, arrow-slit windows, a lookout platform with crenellations at the top, and a lantern-lit entrance.',
  cave: 'A natural cave carved into the rock: winding passages opening into a large chamber, dripstone hanging from the ceiling, a small underground pool, glow lichen and moss, and a few exposed ore veins.',
  garden: 'A walled flower garden with winding gravel paths, flower beds, a small pond with lily pads, hedges, benches and lanterns.',
};

/** Largest bounding box (in blocks) a fill reads at once. */
const MAX_FILL_VOLUME = 4_000_000;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export class BuildPanel {
  readonly el: HTMLDivElement;
  private shapes: Shape[] = [];
  private activeId = 0;
  private nextId = 1;
  private op: ShapeOp = 'add';
  private anchor: Anchor = 'center';
  private mode: ClickMode = 'shape';
  private selection: Selection | null = null;
  private selTimer = 0;
  private lastPick: BlockPick | null = null;

  /** Placing the clipboard or a library item: `point` is where its anchor block goes. */
  private paste = { src: 'clipboard', turns: 0, flipX: false, flipZ: false, skipAir: true, point: null as Vec3 | null };
  private libClip: { id: string; clip: Clip } | null = null;
  private srcOptions = '';
  private fillKind: FillKind = 'block';
  private ai = { busy: false, abort: null as AbortController | null, lastLabel: '' };
  private message = '';

  constructor(private deps: Deps) {
    this.el = document.createElement('div');
    this.el.className = 'panel build';
    this.el.innerHTML = this.template();
    this.bind();
    deps.editor.onChange = () => this.refresh();
    deps.library.subscribe(() => {
      if (this.paste.src !== 'clipboard' && !deps.library.get(this.paste.src)) this.setSource('clipboard');
      this.updateGhost();
      this.refresh();
    });
    this.refresh();
    this.checkDesigner();
  }

  /** True while this panel should receive clicks from the 3D view. */
  active = false;

  // ---- public ---------------------------------------------------------------------

  handleClick(p: BlockPick | null): void {
    if (!p) return;
    this.lastPick = p;
    if (this.mode === 'shape') {
      if (!this.shapes.length) this.addShape('box');
      else this.placeShape(this.activeShape()!, p);
    } else if (this.mode === 'paste') {
      // The anchor goes in the empty block next to the clicked face (on top of it, usually).
      this.paste.point = { x: p.x + p.face[0], y: p.y + p.face[1], z: p.z + p.face[2] };
      this.message = '';
      this.updateGhost();
    }
    this.refresh();
  }

  /** Switches to placing a library item (from the Library tab). */
  startPlacing(id: string): void {
    this.setSource(id);
    this.setMode('paste');
    this.message = this.paste.point ? '' : 'Click a block in the world: the item\'s anchor goes on it.';
    this.refresh();
    this.el.querySelector('.place-section')?.scrollIntoView({ block: 'nearest' });
  }

  /** Clears selection and previews (world or dimension changed). */
  reset(): void {
    this.shapes = [];
    this.selection = null;
    this.paste.point = null;
    this.ai.abort?.abort();
    this.message = '';
    this.deps.viewer.setSelectionGeometry(null);
    this.deps.viewer.setGhostGeometry(null);
    this.refresh();
  }

  /** Shows or hides this panel's 3D overlays (when switching tabs). */
  setVisible(on: boolean): void {
    this.active = on;
    this.el.hidden = !on;
    if (!on) {
      this.deps.viewer.setSelectionGeometry(null);
      this.deps.viewer.setGhostGeometry(null);
      this.deps.viewer.setSelected(null);
    } else {
      this.updateSelectionMesh();
      this.updateGhost();
    }
  }

  // ---- shapes ---------------------------------------------------------------------

  private activeShape(): Shape | undefined {
    return this.shapes.find((s) => s.id === this.activeId);
  }

  private addShape(kind: ShapeKind): void {
    const prev = this.activeShape();
    const size = prev ? { sx: prev.sx, sy: prev.sy, sz: prev.sz } : { sx: 9, sy: 7, sz: 9 };
    const s: Shape = { id: this.nextId++, kind, op: this.shapes.length ? this.op : 'add', x: 0, y: 0, z: 0, ...size, flip: false };
    const p = this.lastPick;
    if (p) this.placeShape(s, p, false);
    else if (prev) Object.assign(s, { x: prev.x, y: prev.y, z: prev.z });
    else {
      const c = this.deps.camera();
      Object.assign(s, { x: Math.floor(c.x) - 4, y: Math.floor(c.y) - 20, z: Math.floor(c.z) - 4 });
    }
    this.shapes.push(s);
    this.activeId = s.id;
    this.mode = 'shape';
    this.selectionChanged();
  }

  private placeShape(s: Shape, p: BlockPick, notify = true): void {
    s.x = p.x - Math.floor(s.sx / 2);
    s.z = p.z - Math.floor(s.sz / 2);
    s.y = this.anchor === 'center' ? p.y - Math.floor(s.sy / 2) : this.anchor === 'top' ? p.y + 1 : p.y - s.sy + 1;
    if (notify) this.selectionChanged();
  }

  private selectionChanged(): void {
    clearTimeout(this.selTimer);
    this.selTimer = window.setTimeout(() => {
      try {
        this.selection = selectionFromShapes(this.shapes);
        this.message = '';
      } catch (err) {
        this.selection = null;
        this.message = (err as Error).message;
      }
      this.updateSelectionMesh();
      this.refresh();
    }, 60);
    this.refresh();
  }

  private updateSelectionMesh(): void {
    if (!this.active) return;
    this.deps.viewer.setSelectionGeometry(this.selection ? selectionGeometry(this.selection) : null);
  }

  // ---- paste preview ----------------------------------------------------------

  /** What would be placed, untransformed, with its anchor (null while a library item loads). */
  private source(): { clip: Clip; anchor: Vec3; name: string; count: number } | null {
    if (this.paste.src === 'clipboard') {
      const clip = this.deps.editor.clipboard;
      return clip ? { clip, anchor: defaultAnchor(clip.sx, clip.sz), name: 'Clipboard', count: clip.blocks.idx.length } : null;
    }
    const item = this.deps.library.get(this.paste.src);
    if (!item || this.libClip?.id !== item.id) return null;
    return { clip: this.libClip.clip, anchor: item.anchor, name: item.name, count: item.count };
  }

  /** The rotated/flipped clip and the corner it goes at, once a point is chosen. */
  private placement(): { clip: Clip; x: number; y: number; z: number } | null {
    const src = this.source(), pt = this.paste.point;
    if (!src || !pt) return null;
    const { turns, flipX, flipZ } = this.paste;
    const clip = transformClip(src.clip, turns, flipX, flipZ);
    const a = transformPoint(src.anchor, src.clip.sx, src.clip.sz, turns, flipX, flipZ);
    return { clip, x: pt.x - a.x, y: pt.y - a.y, z: pt.z - a.z };
  }

  private setSource(src: string): void {
    this.paste.src = src;
    this.updateGhost();
    if (src !== 'clipboard' && this.libClip?.id !== src) {
      this.deps.library.clip(src).then((clip) => {
        this.libClip = { id: src, clip };
        this.updateGhost();
        this.refresh();
      }, (err) => { this.message = (err as Error).message; this.refresh(); });
    }
  }

  private updateGhost(): void {
    if (!this.active) return;
    const on = this.mode === 'paste';
    const pl = on ? this.placement() : null;
    this.deps.viewer.setGhostGeometry(pl ? clipGeometry(pl.clip, pl.x, pl.y, pl.z, this.paste.skipAir) : null);
    this.deps.viewer.setSelected(on ? this.paste.point : null); // gold box = anchor point
  }

  private setMode(m: ClickMode): void {
    this.mode = m;
    this.updateGhost();
    this.refresh();
  }

  // ---- actions ------------------------------------------------------------------------

  private async run(label: string, fn: () => Promise<void>): Promise<void> {
    try {
      this.message = `${label}…`;
      this.refresh();
      await fn();
      if (this.message === `${label}…`) this.message = '';
    } catch (err) {
      console.error(err);
      this.message = (err as Error).message;
    }
    this.refresh();
  }

  private readTransform(): Transform {
    const n = (k: string) => Number(this.input(`t-${k}`).value) || 0;
    return {
      dx: n('dx'), dy: n('dy'), dz: n('dz'),
      turns: Number(this.input('t-rot').value) / 90,
      flipX: this.input('t-fx').checked, flipZ: this.input('t-fz').checked,
    };
  }

  private async act(act: string): Promise<void> {
    const { editor } = this.deps;
    const dim = this.deps.dim();
    const sel = this.selection;
    switch (act) {
      case 'clear-sel':
        this.shapes = [];
        this.selectionChanged();
        break;
      case 'remove':
        if (sel) await this.run('Removing', async () => { await editor.remove(dim, sel); });
        break;
      case 'copy':
        if (sel) await this.run('Copying', async () => {
          await editor.copy(dim, sel);
          this.message = `Copied ${sel.count.toLocaleString()} blocks. Use Paste to place them.`;
        });
        break;
      case 'transform':
        if (sel) await this.run('Transforming', async () => {
          const t = this.readTransform();
          if (!t.dx && !t.dy && !t.dz && !t.turns && !t.flipX && !t.flipZ) throw new Error('Set an offset, rotation or flip first.');
          const moved = await editor.transform(dim, sel, t, this.input('t-air').checked);
          if (moved) { this.shapes = transformShapes(this.shapes, sel, t); this.selectionChanged(); }
        });
        break;
      case 'save-lib':
        if (sel) await this.run('Saving to library', async () => {
          if (sel.count > MAX_LIBRARY_BLOCKS) throw new Error(`That selection is too big for the library (${sel.count.toLocaleString()} blocks; the limit is ${MAX_LIBRARY_BLOCKS.toLocaleString()}).`);
          const { clip, offset, count } = cropClip(await editor.readClip(dim, sel));
          const nameInput = this.input('lib-name');
          const item = await this.deps.library.add(nameInput.value, clip, count, {
            world: this.deps.worldName(), dim, x: sel.x + offset.x, y: sel.y + offset.y, z: sel.z + offset.z,
          });
          nameInput.value = '';
          this.message = `Saved "${item.name}" (${count.toLocaleString()} blocks) to the library.`;
          this.deps.onSavedToLibrary?.(item.id);
        });
        break;
      case 'paste-start':
        this.setMode('paste');
        if (!this.paste.point && sel) this.paste.point = { x: sel.x + Math.floor(sel.sx / 2), y: sel.y, z: sel.z + Math.floor(sel.sz / 2) };
        this.updateGhost();
        break;
      case 'paste-place': {
        const pl = this.placement(), src = this.source();
        if (pl && src) await this.run('Placing', async () => {
          await editor.paste(dim, pl.clip, pl.x, pl.y, pl.z, this.paste.skipAir, src.name === 'Clipboard' ? 'Paste' : `Place ${src.name}`);
        });
        break;
      }
      case 'paste-cancel':
        this.paste.point = null;
        this.setMode('shape');
        break;
      case 'preset-house': case 'preset-tower': case 'preset-cave': case 'preset-garden':
        this.input('ai-prompt').value = PRESETS[act.slice(7)];
        break;
      case 'fill-block':
        if (sel) await this.run('Filling', async () => {
          this.checkFillSize(sel);
          const state = parseBlockInput(this.input('f-block').value);
          const replace = this.input('f-replace').value as Replace;
          const existing = replace === 'all' ? null : await this.deps.pool.read(dim, bboxPositions(sel));
          const cs = fillBlock(sel, state, replace, existing);
          if (!cs.size) throw new Error('Nothing to fill: no blocks in the selection match the "replace" setting.');
          await editor.apply(dim, `Fill with ${displayName(stateName(state))}`, cs);
        });
        break;
      case 'fill-land':
        if (sel) await this.run('Filling with land', async () => {
          this.checkFillSize(sel);
          let kind = this.input('f-land').value as LandKind;
          if (kind === 'auto') {
            const around = await this.deps.pool.surface(dim, sel.x - 4, sel.z - 4, sel.sx + 8, sel.sz + 8, sel.y + sel.sy + 48);
            kind = guessLand(around.names, dim);
          }
          const existing = await this.deps.pool.read(dim, bboxPositions(sel, 1));
          const cs = fillLand(sel, kind, this.input('f-land-replace').value as Replace, existing, dim);
          if (!cs.size) throw new Error('Nothing to fill: the selection has no empty space.');
          await editor.apply(dim, `Fill with land (${LAND_LABELS[kind].toLowerCase()})`, cs);
        });
        break;
      case 'ai-go': await this.designAndBuild(false); break;
      case 'ai-retry': await this.designAndBuild(true); break;
      case 'ai-cancel': this.ai.abort?.abort(); break;
      case 'undo': await this.run('Undoing', () => editor.undo()); break;
      case 'redo': await this.run('Redoing', () => editor.redo()); break;
      case 'save': this.deps.save(); break;
    }
    this.refresh();
  }

  private checkFillSize(sel: Selection): void {
    if (sel.sx * sel.sy * sel.sz > MAX_FILL_VOLUME) {
      throw new Error(`That selection is too big to fill at once (${sel.sx}×${sel.sy}×${sel.sz}). Fill it in smaller parts.`);
    }
  }

  /** Plain-language description of the selection shape for Opus (empty when it's the whole box). */
  private describeShape(sel: Selection): string {
    if (sel.count === sel.sx * sel.sy * sel.sz) return '';
    const parts = this.shapes.map((sh, i) => {
      const rx = sh.x - sel.x, ry = sh.y - sel.y, rz = sh.z - sel.z;
      const what = sh.kind === 'box' ? 'box' : sh.kind === 'sphere' ? 'ellipsoid' : sh.kind === 'cylinder' ? 'vertical cylinder'
        : `${sh.kind} pointing ${sh.flip ? 'down' : 'up'}`;
      const verb = i === 0 || sh.op === 'add' ? 'add' : sh.op;
      return `${verb} ${/^[aeiou]/.test(what) ? 'an' : 'a'} ${what} filling x ${rx}-${rx + sh.sx - 1}, y ${ry}-${ry + sh.sy - 1}, z ${rz}-${rz + sh.sz - 1}`;
    });
    const pct = Math.round((sel.count / (sel.sx * sel.sy * sel.sz)) * 100);
    return `${parts.join('; then ')}. That's ${sel.count.toLocaleString()} blocks (${pct}% of the box).`;
  }

  private async designAndBuild(retry: boolean): Promise<void> {
    const { editor, pool } = this.deps;
    const sel = this.selection;
    const prompt = this.input('ai-prompt').value.trim();
    const status = this.el.querySelector<HTMLElement>('.ai-status')!;
    if (!sel) { this.message = 'Select a volume first. Opus designs inside it.'; return; }
    if (!prompt) { this.message = 'Describe what to build.'; return; }
    const { sx: w, sy: h, sz: d } = sel;
    if (w > DESIGN_LIMITS.maxSide || d > DESIGN_LIMITS.maxSide || h > DESIGN_LIMITS.maxHeight) {
      this.message = `For Opus, keep the selection within ${DESIGN_LIMITS.maxSide}×${DESIGN_LIMITS.maxSide} and ${DESIGN_LIMITS.maxHeight} tall (it's ${w}×${d}, ${h} tall).`;
      return;
    }
    if (w < 3 || d < 3 || h < 3) { this.message = 'Make the selection at least 3×3×3 for Opus.'; return; }
    if (this.ai.busy) return;
    const dim = this.deps.dim();
    this.ai.busy = true;
    this.ai.abort = new AbortController();
    this.refresh();
    try {
      if (retry && editor.undoLabel === this.ai.lastLabel) await editor.undo();
      status.textContent = 'Looking at the selection…';
      const ground = await pool.surface(dim, sel.x, sel.z, w, d, sel.y + h + 48);
      const terrain = Array.from(ground.heights, (y) => Math.max(-16, Math.min(h, y - sel.y)));
      const top = (names: string[], n: number) => {
        const counts = new Map<string, number>();
        for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
        return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
      };
      const groundNames = top(ground.names, 4).map(([name]) => displayName(name));
      const inside = await pool.read(dim, selectionPositions(sel));
      const states = Array.from(inside.idx, (i) => stateName(inside.palette[i]));
      const contents = top(states, 6).map(([name, n]) => `${displayName(name)} ${Math.round((n / states.length) * 100)}%`);
      const cam = this.deps.camera();
      const dx = cam.x - (sel.x + w / 2), dz = cam.z - (sel.z + d / 2);
      const facing = Math.abs(dx) > Math.abs(dz) ? (dx > 0 ? 'east' : 'west') : (dz > 0 ? 'south' : 'north');
      const req: DesignRequest = {
        prompt: retry ? `${prompt}\n\n(Make a different design from last time.)` : prompt,
        w, d, h, terrain, ground: groundNames, contents, shape: this.describeShape(sel), facing, dimension: dim,
      };
      const { design, usage, quota } = await requestDesign(req, (e) => {
        status.textContent = e.phase === 'thinking'
          ? `Opus is designing… ${e.seconds}s`
          : `Writing the build plan… ${e.chars.toLocaleString()} characters, ${e.seconds}s`;
      }, this.ai.abort.signal);
      status.textContent = 'Placing blocks…';
      const keep = (x: number, y: number, z: number) => sel.mask[(y * sel.sz + z) * sel.sx + x] === 1;
      const cs = designChanges(design, sel.x, sel.y, sel.z, keep);
      this.ai.lastLabel = `Opus: ${design.title}`;
      await editor.apply(dim, this.ai.lastLabel, cs);
      status.innerHTML = `<b>${esc(design.title)}</b> — ${esc(design.description)}<br><span class="muted">${design.operations.length} operations, ${cs.size.toLocaleString()} blocks · ${usage.input.toLocaleString()} in / ${usage.output.toLocaleString()} out tokens${quota ? ` · ${quota.limit - quota.used} of ${quota.limit} designs left today` : ''}</span>`;
    } catch (err) {
      status.textContent = (err as Error).name === 'AbortError' ? 'Cancelled.' : (err as Error).message;
    } finally {
      this.ai.busy = false;
      this.ai.abort = null;
      this.refresh();
    }
  }

  /** Re-checks whether Opus designs can be used (after signing in or out). */
  refreshDesigner(): void { void this.checkDesigner(); }

  private async checkDesigner(): Promise<void> {
    const s = await designerStatus();
    const el = this.el.querySelector<HTMLElement>('.ai-key')!;
    if (!s.available) el.innerHTML = 'Opus designs aren\'t available here: the server that calls Opus isn\'t running.';
    else if (!s.keyConfigured) {
      el.innerHTML = import.meta.env.DEV
        ? 'Add <code>ANTHROPIC_API_KEY=…</code> to <code>.env.local</code> in the project folder, then restart <code>npm run dev</code>.'
        : 'Opus designs aren\'t set up on this site yet (the server has no Anthropic API key).';
    } else if (s.signInRequired && !account.user) el.innerHTML = '<b>Sign in</b> (top right) to use Opus designs.';
    else el.textContent = '';
    el.hidden = !el.innerHTML;
  }

  // ---- DOM ------------------------------------------------------------------------------

  private input(name: string): HTMLInputElement {
    return this.el.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
  }

  private template(): string {
    const opts = (labels: Record<string, string>, first?: string) => {
      const keys = Object.keys(labels);
      if (first) keys.sort((a, b) => (a === first ? -1 : b === first ? 1 : 0));
      return keys.map((k) => `<option value="${k}">${labels[k]}</option>`).join('');
    };
    const REPLACE_OPTS = opts(REPLACE_LABELS);
    const LAND_REPLACE_OPTS = opts(REPLACE_LABELS, 'empty');
    const LAND_OPTS = opts(LAND_LABELS);
    const shapeBtns = (Object.keys(SHAPE_LABELS) as ShapeKind[])
      .map((k) => `<button data-add="${k}" title="Add a ${SHAPE_LABELS[k].toLowerCase()}">${SHAPE_LABELS[k]}</button>`).join('');
    const xyz = (prefix: string, label: string) => `
      <span class="lbl">${label}</span>
      ${['x', 'y', 'z'].map((a) => `<label class="num">${a.toUpperCase()}<input type="number" name="${prefix}${a}" /></label>`).join('')}`;
    return `
      <div class="modebar">
        <span>Click in the world to</span>
        <div class="seg" data-group="mode">
          <button data-mode="shape">Select</button>
          <button data-mode="paste">Place</button>
        </div>
      </div>
      <div class="build-msg" hidden></div>
      <div class="build-scroll">
      <section>
        <h3>Selection</h3>
        <div class="shape-btns">${shapeBtns}</div>
        <div class="seg ops" data-group="op" title="How the next shape combines with the selection">
          <button data-op="add">Add</button><button data-op="subtract">Subtract</button><button data-op="intersect">Intersect</button>
        </div>
        <label class="line">Clicked block is the shape's
          <select name="anchor"><option value="center">center</option><option value="top">floor (shape sits on it)</option><option value="below">top (shape digs down)</option></select>
        </label>
        <div class="shape-list"></div>
        <div class="shape-edit grid3">
          ${xyz('s-', 'Corner')}
          <span class="lbl">Size</span>
          ${['sx', 'sy', 'sz'].map((a) => `<label class="num">${a[1].toUpperCase()}<input type="number" min="1" max="256" name="s-${a}" /></label>`).join('')}
          <label class="line flip"><input type="checkbox" name="s-flip" /> Point down</label>
        </div>
        <div class="sel-summary muted"></div>
      </section>
      <section>
        <h3>Selected blocks</h3>
        <div class="row">
          <button data-act="remove" class="danger">Remove blocks</button>
          <button data-act="copy">Copy</button>
          <button data-act="clear-sel">Clear selection</button>
        </div>
        <div class="row">
          <input name="lib-name" class="lib-name-input" placeholder="Name, e.g. Oak cottage" autocomplete="off" />
          <button data-act="save-lib" title="Save the selected blocks as a library item">Save to library</button>
        </div>
        <h4>Move, rotate, flip</h4>
        <div class="grid3">
          <span class="lbl">Move by</span>
          ${['dx', 'dy', 'dz'].map((a) => `<label class="num">${a[1].toUpperCase()}<input type="number" value="0" name="t-${a}" /></label>`).join('')}
        </div>
        <div class="row">
          <label class="line">Rotate <select name="t-rot"><option value="0">0°</option><option value="90">90° ↻</option><option value="180">180°</option><option value="270">90° ↺</option></select></label>
          <label class="line"><input type="checkbox" name="t-fx" /> Flip E–W</label>
          <label class="line"><input type="checkbox" name="t-fz" /> Flip N–S</label>
        </div>
        <div class="row">
          <label class="line"><input type="checkbox" name="t-air" checked /> Don't move air</label>
          <button data-act="transform">Apply</button>
        </div>
      </section>
      <section>
        <h3>Fill selection</h3>
        <div class="seg" data-group="fill">
          <button data-fill="block">Block</button><button data-fill="land">Land</button><button data-fill="opus">Opus 5.5</button>
        </div>
        <div class="fill-pane" data-pane="block">
          <input name="f-block" list="mcb-block-names" placeholder="Block, e.g. stone, oak_planks, glass" autocomplete="off" />
          <datalist id="mcb-block-names"></datalist>
          <label class="line">Replace <select name="f-replace">${REPLACE_OPTS}</select></label>
          <div class="row"><span class="spacer"></span><button data-act="fill-block" class="primary">Fill</button></div>
        </div>
        <div class="fill-pane" data-pane="land" hidden>
          <label class="line">Land <select name="f-land">${LAND_OPTS}</select></label>
          <label class="line">Replace <select name="f-land-replace">${LAND_REPLACE_OPTS}</select></label>
          <div class="muted hint">Grass (or sand, snow…) where it meets the sky, a few layers of dirt, then stone.</div>
          <div class="row"><span class="spacer"></span><button data-act="fill-land" class="primary">Fill with land</button></div>
        </div>
        <div class="fill-pane" data-pane="opus" hidden>
          <div class="ai-key note" hidden></div>
          <textarea name="ai-prompt" rows="3" placeholder="What should Opus make in the selection? e.g. a cozy cottage, a cave with a hidden lake"></textarea>
          <div class="row">
            <button data-act="preset-house">House</button>
            <button data-act="preset-tower">Tower</button>
            <button data-act="preset-cave">Cave</button>
            <button data-act="preset-garden">Garden</button>
          </div>
          <div class="muted hint">Opus designs inside the selection (up to 64×64, 96 tall) and only places blocks within its shape.
            To build on the ground, use a Rectangle with "floor" and click the ground; for a cave, select a volume underground.</div>
          <div class="row"><span class="spacer"></span><button data-act="ai-go" class="primary">Design &amp; fill</button></div>
          <div class="ai-status muted"></div>
          <div class="row ai-after">
            <button data-act="ai-retry">Try another design</button>
            <button data-act="ai-cancel">Cancel</button>
          </div>
        </div>
      </section>
      <section class="place-section">
        <h3>Place (paste or library)</h3>
        <label class="line">Place <select name="p-src"></select></label>
        <div class="paste-info muted"></div>
        <div class="row">
          <label class="line">Rotate <select name="p-rot"><option value="0">0°</option><option value="90">90° ↻</option><option value="180">180°</option><option value="270">90° ↺</option></select></label>
          <label class="line"><input type="checkbox" name="p-fx" /> Flip E–W</label>
          <label class="line"><input type="checkbox" name="p-fz" /> Flip N–S</label>
        </div>
        <label class="line"><input type="checkbox" name="p-air" checked /> Skip air (keep what's already there)</label>
        <div class="paste-pos grid3">${xyz('p-', 'Anchor at')}</div>
        <div class="row">
          <button data-act="paste-start">Choose point…</button>
          <button data-act="paste-place" class="primary">Place</button>
          <button data-act="paste-cancel">Cancel</button>
        </div>
      </section>
      </div>
      <section class="changes">
        <div class="row">
          <button data-act="undo" title="Ctrl+Z">↶ Undo</button>
          <button data-act="redo" title="Ctrl+Shift+Z">↷ Redo</button>
          <span class="spacer"></span>
          <button data-act="save" class="primary">Save to world…</button>
        </div>
        <div class="changes-info muted"></div>
      </section>`;
  }

  private bind(): void {
    this.el.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('button, [data-shape]');
      if (!t) return;
      if (t.dataset.add) this.addShape(t.dataset.add as ShapeKind);
      else if (t.dataset.op) {
        this.op = t.dataset.op as ShapeOp;
        const s = this.activeShape();
        if (s && this.shapes.indexOf(s) > 0) { s.op = this.op; this.selectionChanged(); }
        this.refresh();
      } else if (t.dataset.mode) this.setMode(t.dataset.mode as ClickMode);
      else if (t.dataset.fill) { this.fillKind = t.dataset.fill as FillKind; this.refresh(); }
      else if (t.dataset.del) {
        this.shapes = this.shapes.filter((s) => s.id !== Number(t.dataset.del));
        if (this.shapes.length) this.shapes[0].op = 'add';
        if (!this.activeShape()) this.activeId = this.shapes.at(-1)?.id ?? 0;
        this.selectionChanged();
      } else if (t.dataset.shape) {
        this.activeId = Number(t.dataset.shape);
        const s = this.activeShape();
        if (s) this.op = s.op;
        this.mode = 'shape';
        this.refresh();
      } else if (t.dataset.act) this.act(t.dataset.act);
    });
    // Suggest block names from the loaded world when typing a fill block.
    this.input('f-block').addEventListener('focus', () => {
      const list = this.el.querySelector('#mcb-block-names')!;
      const names = this.deps.blockNames().map((n) => n.replace('minecraft:', '')).sort();
      list.innerHTML = names.map((n) => `<option value="${n}"></option>`).join('');
    });
    this.el.addEventListener('input', (e) => {
      const el = e.target as HTMLInputElement;
      const name = el.name;
      const s = this.activeShape();
      if (name.startsWith('s-') && s) {
        const k = name.slice(2);
        if (k === 'flip') s.flip = el.checked;
        else if (el.value !== '') {
          const v = Math.round(Number(el.value));
          (s as unknown as Record<string, number>)[k] = k.startsWith('s') ? Math.max(1, Math.min(256, v)) : v;
        }
        this.selectionChanged();
      } else if (name === 'anchor') this.anchor = el.value as Anchor;
      else if (name.startsWith('p-')) {
        if (name === 'p-src') this.setSource(el.value);
        else if (name === 'p-rot') this.paste.turns = Number(el.value) / 90;
        else if (name === 'p-fx') this.paste.flipX = el.checked;
        else if (name === 'p-fz') this.paste.flipZ = el.checked;
        else if (name === 'p-air') this.paste.skipAir = el.checked;
        else if (el.value !== '') {
          this.paste.point ??= { x: 0, y: 0, z: 0 };
          this.paste.point[name.slice(2) as 'x' | 'y' | 'z'] = Math.round(Number(el.value));
        }
        this.updateGhost();
        this.refresh();
      }
    });
    // select elements fire 'change' (and 'input' in most browsers); handle both.
    this.el.addEventListener('change', (e) => {
      const el = e.target as HTMLElement;
      if (el instanceof HTMLSelectElement) el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  private setValue(name: string, v: string | number | boolean): void {
    const el = this.input(name);
    if (!el || document.activeElement === el) return;
    if (el.type === 'checkbox') el.checked = !!v;
    else el.value = String(v);
  }

  private refresh(): void {
    const { editor } = this.deps;
    const q = <T extends HTMLElement>(sel: string) => this.el.querySelector<T>(sel)!;
    this.el.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === this.mode));
    this.el.querySelectorAll<HTMLButtonElement>('[data-op]').forEach((b) => b.classList.toggle('on', b.dataset.op === this.op));

    // Shape list + editor.
    const s = this.activeShape();
    q('.shape-list').innerHTML = this.shapes.map((sh, i) => `
      <div class="shape-row${sh.id === this.activeId ? ' on' : ''}" data-shape="${sh.id}">
        <span class="op op-${sh.op}">${i === 0 ? '+' : sh.op === 'add' ? '+' : sh.op === 'subtract' ? '−' : '∩'}</span>
        <span class="nm">${SHAPE_LABELS[sh.kind]}</span>
        <span class="muted">${sh.sx}×${sh.sy}×${sh.sz}</span>
        <button data-del="${sh.id}" title="Remove shape">×</button>
      </div>`).join('') || '<div class="muted hint">Pick a shape above, then click a block in the world to place it.</div>';
    q('.shape-edit').hidden = !s;
    if (s) {
      for (const k of ['x', 'y', 'z', 'sx', 'sy', 'sz'] as const) this.setValue(`s-${k}`, s[k]);
      this.setValue('s-flip', s.flip);
      q('.flip').hidden = s.kind !== 'cone' && s.kind !== 'pyramid';
    }
    const sel = this.selection;
    q('.sel-summary').textContent = sel
      ? `${sel.count.toLocaleString()} blocks selected · box ${sel.sx}×${sel.sy}×${sel.sz} at ${sel.x}, ${sel.y}, ${sel.z}`
      : 'Nothing selected.';
    for (const a of ['remove', 'copy', 'transform', 'save-lib']) q<HTMLButtonElement>(`[data-act="${a}"]`).disabled = !sel || editor.busy;

    // Place: clipboard or a library item.
    const lib = this.deps.library.items;
    const clipN = editor.clipboard?.blocks.idx.length;
    const options = `<option value="clipboard">Clipboard${clipN ? ` (${clipN.toLocaleString()} blocks)` : ' (empty)'}</option>`
      + (lib.length ? `<optgroup label="Library">${lib.map((it) => `<option value="${it.id}">${esc(it.name)} · ${it.sx}×${it.sy}×${it.sz}</option>`).join('')}</optgroup>` : '');
    const srcSel = this.el.querySelector<HTMLSelectElement>('[name="p-src"]')!;
    if (options !== this.srcOptions) { srcSel.innerHTML = options; this.srcOptions = options; }
    if (srcSel.value !== this.paste.src) srcSel.value = this.paste.src;
    const src = this.source(), pt = this.paste.point, placing = this.mode === 'paste';
    const what = this.paste.src === 'clipboard' ? 'Clipboard' : 'Item';
    q('.paste-info').textContent = src
      ? `${what}: ${src.count.toLocaleString()} blocks, ${src.clip.sx}×${src.clip.sy}×${src.clip.sz}. `
        + (!placing ? 'Press "Choose point…" or switch to Place mode.'
          : pt ? 'The gold block is the anchor point. Click elsewhere to move it.'
          : 'Click a block in the world: the anchor goes on it.')
      : this.paste.src === 'clipboard' ? 'Copy a selection first, or choose a library item.' : 'Loading the library item…';
    q('.paste-pos').hidden = !(placing && pt);
    if (pt) { this.setValue('p-x', pt.x); this.setValue('p-y', pt.y); this.setValue('p-z', pt.z); }
    q<HTMLButtonElement>('[data-act="paste-start"]').disabled = placing;
    q<HTMLButtonElement>('[data-act="paste-place"]').disabled = !(src && pt && placing) || editor.busy;
    q<HTMLButtonElement>('[data-act="paste-cancel"]').hidden = this.mode !== 'paste';

    // Fill.
    this.el.querySelectorAll<HTMLButtonElement>('[data-fill]').forEach((b) => b.classList.toggle('on', b.dataset.fill === this.fillKind));
    this.el.querySelectorAll<HTMLElement>('.fill-pane').forEach((p) => { p.hidden = p.dataset.pane !== this.fillKind; });
    for (const a of ['fill-block', 'fill-land']) q<HTMLButtonElement>(`[data-act="${a}"]`).disabled = !sel || editor.busy;
    q<HTMLButtonElement>('[data-act="ai-go"]').disabled = !sel || this.ai.busy || editor.busy;
    q<HTMLButtonElement>('[data-act="ai-retry"]').hidden = this.ai.busy || editor.undoLabel !== this.ai.lastLabel || !this.ai.lastLabel;
    q<HTMLButtonElement>('[data-act="ai-cancel"]').hidden = !this.ai.busy;

    // Changes.
    const undo = q<HTMLButtonElement>('[data-act="undo"]'), redo = q<HTMLButtonElement>('[data-act="redo"]');
    undo.disabled = !editor.canUndo || editor.busy;
    redo.disabled = !editor.canRedo || editor.busy;
    undo.title = editor.undoLabel ? `Undo: ${editor.undoLabel} (Ctrl+Z)` : 'Nothing to undo';
    redo.title = editor.redoLabel ? `Redo: ${editor.redoLabel} (Ctrl+Shift+Z)` : 'Nothing to redo';
    const regions = editor.changedRegions.length;
    q<HTMLButtonElement>('[data-act="save"]').disabled = !regions || editor.busy;
    q('.changes-info').textContent = regions
      ? `Unsaved changes in ${regions} region file${regions === 1 ? '' : 's'}.`
      : editor.canUndo ? 'All changes saved.' : 'No changes yet.';

    const msg = q('.build-msg');
    msg.textContent = this.message;
    msg.hidden = !this.message;
  }

  /** Keyboard shortcuts while the Build tab is open. */
  handleKey(e: KeyboardEvent): boolean {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.code === 'KeyZ') {
      this.act(e.shiftKey ? 'redo' : 'undo');
      return true;
    }
    return false;
  }
}
