// The editing panels in the left column: Select, Transform, Edit, Fill and Place, plus the
// Undo / Redo / Save to world buttons in the top bar.
//
// Select and Place are always available; Transform, Edit and Fill need a selected region.
// Clicks in the 3D view go to Select (place or move a shape) or Place (set the anchor point),
// whichever is open — or, when both are open, whichever was used last.

import { designerStatus, requestDesign } from '../build/ai';
import { imageUrl, loadReferenceImage, type ReferenceImage } from '../build/refImage';
import { account } from '../cloud/account';
import { encodeMask, renderPlan, type SavedPlan } from '../library/plan';
import { DESIGN_LIMITS, IMAGE_LIMITS, designChanges, parseBlockInput, type DesignRequest } from '../build/design';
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
import { ICONS } from './icons';
import { Panel } from './panel';

type PanelId = 'select' | 'transform' | 'edit' | 'fill' | 'place';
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
}

/** Largest selection (in blocks) that can be saved to the library. */
const MAX_LIBRARY_BLOCKS = 2_000_000;
/** Largest bounding box (in blocks) a fill reads at once. */
const MAX_FILL_VOLUME = 4_000_000;

const PRESETS: Record<string, string> = {
  house: 'A cozy two-room wooden house with a stone foundation, a pitched roof, windows on every side, a porch, and a furnished interior.',
  tower: 'A tall stone watchtower with a spiral staircase inside, arrow-slit windows, a lookout platform with crenellations at the top, and a lantern-lit entrance.',
  cave: 'A natural cave carved into the rock: winding passages opening into a large chamber, dripstone hanging from the ceiling, a small underground pool, glow lichen and moss, and a few exposed ore veins.',
  garden: 'A walled flower garden with winding gravel paths, flower beds, a small pond with lily pads, hedges, benches and lanterns.',
};

const OP_LABELS: Record<ShapeOp, string> = { add: 'Union', subtract: 'Subtract', intersect: 'Intersect' };
const REPLACE_SHORT: Record<Replace, string> = { all: 'Everything', empty: 'Only empty space', solid: 'Only solid blocks' };
const ROTATIONS = '<option value="0">0°</option><option value="90">90° ↻</option><option value="180">180°</option><option value="270">90° ↺</option>';
const NEEDS_SELECTION = 'Select a region first (open Select and add a shape).';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const xyzInputs = (prefix: string, label: string, keys = ['x', 'y', 'z'], value = '') => `
  <div class="xyzrow"><span class="lbl">${label}</span>
    ${keys.map((k) => `<label>${k.at(-1)!.toUpperCase()}<input type="number" name="${prefix}${k}" value="${value}" /></label>`).join('')}
  </div>`;

export class BuildPanels {
  readonly panels: Record<PanelId, Panel>;
  /** Undo, redo and save, for the top bar. */
  readonly changesEl: HTMLDivElement;

  // Select
  private shapes: Shape[] = [];
  private names = new Map<number, string>();
  private kindCount: Partial<Record<ShapeKind, number>> = {};
  private activeId = 0;
  private expanded = true;
  private op: ShapeOp = 'add';
  private anchor: Anchor = 'center';
  private kind: ShapeKind = 'box';
  private selection: Selection | null = null;
  private selTimer = 0;
  private lastPick: BlockPick | null = null;
  private listKey = '';
  private shapeEdit: HTMLDivElement;

  // Transform
  private flip = { tx: false, tz: false, px: false, pz: false };

  // Place: `point` is where the source's anchor block goes.
  private paste = { src: 'clipboard', turns: 0, skipAir: true, point: null as Vec3 | null, preview: true };
  private libClip: { id: string; clip: Clip } | null = null;
  private srcOptions = '';

  // Fill
  private fillKind: FillKind = 'block';
  private ai = { busy: false, abort: null as AbortController | null, lastLabel: '', model: '', images: [] as ReferenceImage[] };

  private messages: Partial<Record<PanelId, string>> = {};
  /** Of Select and Place, the one used last (gets the clicks when both are open). */
  private focus: 'select' | 'place' = 'select';
  /** False while the Build tab is hidden or the sidebar is collapsed: clicks then show block info. */
  private shown = true;

  constructor(private deps: Deps) {
    this.panels = {
      select: new Panel('select', 'Select', 'select', false, false), // always starts closed
      transform: new Panel('transform', 'Transform', 'transform'),
      edit: new Panel('edit', 'Edit', 'edit'),
      fill: new Panel('fill', 'Fill', 'fill'),
      place: new Panel('place', 'Place', 'place'),
    };
    this.panels.select.body.innerHTML = this.selectTemplate();
    this.panels.transform.body.innerHTML = this.transformTemplate();
    this.panels.edit.body.innerHTML = this.editTemplate();
    this.panels.fill.body.innerHTML = this.fillTemplate();
    this.panels.place.body.innerHTML = this.placeTemplate();
    this.shapeEdit = this.q('select', '.shape-edit');
    this.changesEl = document.createElement('div');
    this.changesEl.className = 'changes';
    this.changesEl.innerHTML = `
      <button data-act="undo" title="Undo (Ctrl+Z)">↶</button>
      <button data-act="redo" title="Redo (Ctrl+Shift+Z)">↷</button>
      <button data-act="save" class="primary">Save to world…</button>`;

    for (const [id, p] of Object.entries(this.panels) as [PanelId, Panel][]) {
      this.bindPanel(id, p);
      p.onToggle = (open) => {
        if (open && (id === 'select' || id === 'place')) this.focus = id;
        if (open && id === 'place' && !this.paste.point) this.messages.place = '';
        this.updateGhost();
        this.refresh();
      };
    }
    this.changesEl.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
      if (act) void this.act('edit', act);
    });
    deps.editor.onChange = () => this.refresh();
    deps.library.subscribe(() => {
      if (this.paste.src !== 'clipboard' && !deps.library.get(this.paste.src)) this.setSource('clipboard');
      this.updateGhost();
      this.refresh();
    });
    this.refresh();
    void this.checkDesigner();
  }

  // ---- public -----------------------------------------------------------------------

  /** Where a click in the 3D view goes: a shape, the place anchor, or neither (block info). */
  get clickMode(): 'shape' | 'paste' | null {
    if (!this.shown) return null;
    const s = this.panels.select.open, p = this.panels.place.open;
    if (s && p) return this.focus === 'place' ? 'paste' : 'shape';
    return p ? 'paste' : s ? 'shape' : null;
  }

  /** Handles a click in the 3D view; false if no panel wants it. */
  handleClick(p: BlockPick | null): boolean {
    const mode = this.clickMode;
    if (!mode) return false;
    if (!p) return true;
    this.lastPick = p;
    if (mode === 'shape') {
      const s = this.activeShape();
      if (s) this.placeShape(s, p);
      else this.addShape();
    } else {
      // The anchor goes in the empty block next to the clicked face (on top of it, usually).
      this.paste.point = { x: p.x + p.face[0], y: p.y + p.face[1], z: p.z + p.face[2] };
      this.messages.place = '';
      this.updateGhost();
    }
    this.refresh();
    return true;
  }

  /** Called when the Build tab is shown or hidden (or the sidebar collapses). */
  setShown(on: boolean): void {
    if (this.shown === on) return;
    this.shown = on;
    this.updateGhost();
    this.refresh();
  }

  /** Opens Place with a library item (from the Library tab). */
  startPlacing(id: string): void {
    this.setSource(id);
    this.focus = 'place';
    this.panels.place.setOpen(true);
    this.panels.place.el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    this.refresh();
  }

  /** Clears the selection and previews (world or dimension changed). */
  reset(): void {
    this.shapes = [];
    this.names.clear();
    this.kindCount = {};
    this.selection = null;
    this.paste.point = null;
    this.ai.abort?.abort();
    this.messages = {};
    this.deps.viewer.setSelectionGeometry(null);
    this.deps.viewer.setGhostGeometry(null);
    this.deps.viewer.setSelected(null);
    this.refresh();
  }

  /** Re-checks whether Opus designs can be used (after signing in or out). */
  refreshDesigner(): void { void this.checkDesigner(); }

  /** Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z. */
  handleKey(e: KeyboardEvent): boolean {
    if ((e.metaKey || e.ctrlKey) && e.code === 'KeyZ') {
      void this.act('edit', e.shiftKey ? 'redo' : 'undo');
      return true;
    }
    return false;
  }

  // ---- shapes -----------------------------------------------------------------------

  private activeShape(): Shape | undefined {
    return this.shapes.find((s) => s.id === this.activeId);
  }

  private addShape(): void {
    const prev = this.activeShape();
    const size = prev ? { sx: prev.sx, sy: prev.sy, sz: prev.sz } : { sx: 9, sy: 7, sz: 9 };
    const id = Math.max(0, ...this.shapes.map((s) => s.id)) + 1;
    const s: Shape = { id, kind: this.kind, op: this.shapes.length ? this.op : 'add', x: 0, y: 0, z: 0, ...size, flip: false };
    const p = this.lastPick;
    if (p) this.placeShape(s, p, false);
    else if (prev) Object.assign(s, { x: prev.x, y: prev.y, z: prev.z });
    else {
      const c = this.deps.camera();
      Object.assign(s, { x: Math.floor(c.x) - 4, y: Math.floor(c.y) - 20, z: Math.floor(c.z) - 4 });
    }
    const n = (this.kindCount[s.kind] ?? 0) + 1;
    this.kindCount[s.kind] = n;
    this.names.set(s.id, `${SHAPE_LABELS[s.kind]} ${n}`);
    this.shapes.push(s);
    this.activeId = s.id;
    this.expanded = true;
    this.focus = 'select';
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
        this.selection = this.shapes.length ? selectionFromShapes(this.shapes) : null;
        this.messages.select = '';
      } catch (err) {
        this.selection = null;
        this.messages.select = (err as Error).message;
      }
      this.deps.viewer.setSelectionGeometry(this.selection ? selectionGeometry(this.selection) : null);
      this.refresh();
    }, 60);
    this.refresh();
  }

  // ---- place --------------------------------------------------------------------------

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
    const { turns } = this.paste, { px, pz } = this.flip;
    const clip = transformClip(src.clip, turns, px, pz);
    const a = transformPoint(src.anchor, src.clip.sx, src.clip.sz, turns, px, pz);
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
      }, (err) => { this.messages.place = (err as Error).message; this.refresh(); });
    }
  }

  private updateGhost(): void {
    const on = this.shown && this.panels.place.open;
    const pl = on && this.paste.preview ? this.placement() : null;
    this.deps.viewer.setGhostGeometry(pl ? clipGeometry(pl.clip, pl.x, pl.y, pl.z, this.paste.skipAir) : null);
    this.deps.viewer.setSelected(on ? this.paste.point : null); // gold box = anchor point
  }

  // ---- actions --------------------------------------------------------------------------

  private async run(panel: PanelId, label: string, fn: () => Promise<void>): Promise<void> {
    try {
      this.messages[panel] = `${label}…`;
      this.refresh();
      await fn();
      if (this.messages[panel] === `${label}…`) this.messages[panel] = '';
    } catch (err) {
      console.error(err);
      this.messages[panel] = (err as Error).message;
    }
    this.refresh();
  }

  private readTransform(): Transform {
    const n = (k: string) => Number(this.input('transform', `t-${k}`).value) || 0;
    return {
      dx: n('dx'), dy: n('dy'), dz: n('dz'),
      turns: Number(this.input('transform', 't-rot').value) / 90,
      flipX: this.flip.tx, flipZ: this.flip.tz,
    };
  }

  /** Copies the selection, and also saves it to the library when "Copy to library" is ticked. */
  private async copySelection(sel: Selection, dim: Dimension): Promise<string> {
    const { editor } = this.deps;
    await editor.copy(dim, sel);
    let msg = `Copied ${sel.count.toLocaleString()} blocks.`;
    if (this.input('edit', 'e-lib').checked) {
      if (sel.count > MAX_LIBRARY_BLOCKS) throw new Error(`That selection is too big for the library (${sel.count.toLocaleString()} blocks; the limit is ${MAX_LIBRARY_BLOCKS.toLocaleString()}).`);
      const { clip, offset, count } = cropClip(editor.clipboard!);
      const nameInput = this.input('edit', 'lib-name');
      const item = await this.deps.library.add(nameInput.value, clip, count, {
        world: this.deps.worldName(), dim, x: sel.x + offset.x, y: sel.y + offset.y, z: sel.z + offset.z,
      });
      nameInput.value = '';
      msg += ` Saved "${item.name}" to the library.`;
    }
    return msg;
  }

  private async act(panel: PanelId, act: string): Promise<void> {
    const { editor } = this.deps;
    const dim = this.deps.dim();
    const sel = this.selection;
    switch (act) {
      case 'add': this.addShape(); break;
      case 'transform':
        if (sel) await this.run(panel, 'Transforming', async () => {
          const t = this.readTransform();
          const dup = this.input('transform', 't-dup').checked;
          if (!t.dx && !t.dy && !t.dz && !t.turns && !t.flipX && !t.flipZ) throw new Error('Set a move, rotation or flip first.');
          const moved = await editor.transform(dim, sel, t, this.input('transform', 't-air').checked, dup);
          // The selection follows the blocks (for a duplicate, it moves to the copy).
          if (!moved) throw new Error('Nothing changed: the selection is only air.');
          this.shapes = transformShapes(this.shapes, sel, t);
          this.selectionChanged();
        });
        break;
      case 'copy':
        if (sel) await this.run(panel, 'Copying', async () => {
          this.messages.edit = `${await this.copySelection(sel, dim)} Open Place to put them somewhere.`;
        });
        break;
      case 'cut':
        if (sel) await this.run(panel, 'Cutting', async () => {
          const msg = await this.copySelection(sel, dim);
          await editor.remove(dim, sel, `Cut ${sel.count.toLocaleString()} blocks`);
          this.messages.edit = `${msg.replace('Copied', 'Cut')} Open Place to put them somewhere.`;
        });
        break;
      case 'remove':
        if (sel) await this.run(panel, 'Clearing', async () => { await editor.remove(dim, sel); });
        break;
      case 'paste-place': {
        const pl = this.placement(), src = this.source();
        if (pl && src) await this.run(panel, 'Placing', async () => {
          const done = await editor.paste(dim, pl.clip, pl.x, pl.y, pl.z, this.paste.skipAir, src.name === 'Clipboard' ? 'Paste' : `Place ${src.name}`);
          if (!done) throw new Error('Nothing to place: the source is only air.');
        });
        break;
      }
      case 'preview':
        this.paste.preview = !this.paste.preview;
        this.updateGhost();
        break;
      case 'preset-house': case 'preset-tower': case 'preset-cave': case 'preset-garden':
        this.input('fill', 'ai-prompt').value = PRESETS[act.slice(7)];
        break;
      case 'fill':
        if (this.fillKind === 'opus') { await this.designAndBuild(false); break; }
        if (sel) await this.run(panel, 'Filling', async () => {
          this.checkFillSize(sel);
          if (this.fillKind === 'block') {
            const state = parseBlockInput(this.input('fill', 'f-block').value);
            const replace = this.input('fill', 'f-replace').value as Replace;
            const existing = replace === 'all' ? null : await this.deps.pool.read(dim, bboxPositions(sel));
            const cs = fillBlock(sel, state, replace, existing);
            if (!cs.size) throw new Error('Nothing to fill: no blocks in the selection match the "replace" setting.');
            await editor.apply(dim, `Fill with ${displayName(stateName(state))}`, cs);
          } else {
            let kind = this.input('fill', 'f-land').value as LandKind;
            if (kind === 'auto') {
              const around = await this.deps.pool.surface(dim, sel.x - 4, sel.z - 4, sel.sx + 8, sel.sz + 8, sel.y + sel.sy + 48);
              kind = guessLand(around.names, dim);
            }
            const existing = await this.deps.pool.read(dim, bboxPositions(sel, 1));
            const cs = fillLand(sel, kind, this.input('fill', 'f-land-replace').value as Replace, existing, dim);
            if (!cs.size) throw new Error('Nothing to fill: the selection has no empty space.');
            await editor.apply(dim, `Fill with land (${LAND_LABELS[kind].toLowerCase()})`, cs);
          }
        });
        break;
      case 'ai-retry': await this.designAndBuild(true); break;
      case 'ai-cancel': this.ai.abort?.abort(); break;
      case 'ai-image-remove-0': case 'ai-image-remove-1': case 'ai-image-remove-2':
        this.ai.images.splice(Number(act.slice(-1)), 1);
        this.messages.fill = '';
        this.showReferenceImages();
        break;
      case 'undo': await this.run(panel, 'Undoing', () => editor.undo()); break;
      case 'redo': await this.run(panel, 'Redoing', () => editor.redo()); break;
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
    const prompt = this.input('fill', 'ai-prompt').value.trim();
    const status = this.q('fill', '.ai-status');
    if (!sel) { this.messages.fill = 'Select a region first. Opus designs inside it.'; return; }
    if (!prompt) { this.messages.fill = 'Describe what to build.'; return; }
    const { sx: w, sy: h, sz: d } = sel;
    if (w > DESIGN_LIMITS.maxSide || d > DESIGN_LIMITS.maxSide || h > DESIGN_LIMITS.maxHeight) {
      this.messages.fill = `For Opus, keep the selection within ${DESIGN_LIMITS.maxSide}×${DESIGN_LIMITS.maxSide} and ${DESIGN_LIMITS.maxHeight} tall (it's ${w}×${d}, ${h} tall).`;
      return;
    }
    if (w < 3 || d < 3 || h < 3) { this.messages.fill = 'Make the selection at least 3×3×3 for Opus.'; return; }
    if (this.ai.busy) return;
    const dim = this.deps.dim();
    this.messages.fill = '';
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
        ...(this.ai.images.length ? { images: this.ai.images.map((i) => i.send) } : {}),
      };
      const { design, usage, quota } = await requestDesign(req, (e) => {
        status.textContent = e.phase === 'thinking'
          ? `Opus is designing… ${e.seconds}s`
          : `Writing the build plan… ${e.chars.toLocaleString()} characters, ${e.seconds}s`;
      }, this.ai.abort.signal);
      status.textContent = 'Placing blocks…';
      const keep = (x: number, y: number, z: number) =>
        x >= 0 && y >= 0 && z >= 0 && x < sel.sx && y < sel.sy && z < sel.sz && sel.mask[(y * sel.sz + z) * sel.sx + x] === 1;
      const cs = designChanges(design, sel.x, sel.y, sel.z, keep);
      this.ai.lastLabel = `Opus: ${design.title}`;
      await editor.apply(dim, this.ai.lastLabel, cs);
      // Every design is kept in the library with what was asked for and the plan Opus wrote.
      let saved = '';
      try {
        const plan: SavedPlan = {
          version: 1, prompt, model: this.ai.model, created: Date.now(),
          w, d, h, mask: encodeMask(sel.mask), design,
          ...(this.ai.images.length ? { images: this.ai.images.map((i) => i.keep) } : {}),
        };
        const { clip, count } = renderPlan(plan);
        const item = await this.deps.library.add(design.title, clip, count, { world: this.deps.worldName(), dim, x: sel.x, y: sel.y, z: sel.z }, plan);
        saved = ` · saved to the library as "${esc(item.name)}"`;
      } catch (err) {
        console.error('Could not save the design to the library', err);
        saved = ` · <span class="bad">couldn't save it to the library: ${esc((err as Error).message)}</span>`;
      }
      status.innerHTML = `<b>${esc(design.title)}</b> — ${esc(design.description)}<br><span class="muted">${design.operations.length} operations, ${cs.size.toLocaleString()} blocks · ${usage.input.toLocaleString()} in / ${usage.output.toLocaleString()} out tokens${quota ? ` · ${quota.limit - quota.used} of ${quota.limit} designs left today` : ''}${saved}</span>`;
    } catch (err) {
      status.textContent = (err as Error).name === 'AbortError' ? 'Cancelled.' : (err as Error).message;
    } finally {
      this.ai.busy = false;
      this.ai.abort = null;
      this.refresh();
    }
  }

  /** Adds pictures to the AI request, up to IMAGE_LIMITS.maxImages in all. */
  private async addReferenceImages(files: File[]): Promise<void> {
    if (this.ai.busy) { this.messages.fill = 'Wait for the current design to finish before changing the pictures.'; this.refresh(); return; }
    const room = IMAGE_LIMITS.maxImages - this.ai.images.length;
    const status = this.q('fill', '.ai-status');
    const problems: string[] = [];
    if (files.length > room) problems.push(`Opus takes up to ${IMAGE_LIMITS.maxImages} pictures, so ${files.length - room === 1 ? 'one was' : `${files.length - room} were`} left out.`);
    status.textContent = files.length > 1 ? 'Reading the pictures…' : 'Reading the picture…';
    for (const file of files.slice(0, Math.max(0, room))) {
      try {
        this.ai.images.push(await loadReferenceImage(file));
      } catch (err) {
        problems.push(`${file.name}: ${(err as Error).message}`);
      }
    }
    status.textContent = '';
    this.messages.fill = problems.join(' ');
    this.showReferenceImages();
    this.refresh();
  }

  private showReferenceImages(): void {
    const imgs = this.ai.images, max = IMAGE_LIMITS.maxImages;
    const full = imgs.length >= max;
    this.q('fill', '.ai-ref-pick').hidden = full;
    const hint = this.q('fill', '.ai-ref-hint');
    hint.textContent = imgs.length ? (full ? `${max} of ${max} pictures · sent with each design` : `${imgs.length} of ${max} · sent with each design`) : `JPG or PNG, up to ${max}`;
    this.q('fill', '.ai-ref-pick').firstChild!.textContent = imgs.length ? 'Add another…' : 'Add reference images…';
    this.q('fill', '.ai-ref-list').innerHTML = imgs.map((img, i) => `
      <div class="ai-ref-item" title="${esc(img.name)} (${img.width}×${img.height})">
        <img src="${imageUrl(img.keep)}" alt="Reference image ${i + 1}" />
        <span class="ai-ref-num">${i + 1}</span>
        <button class="ai-ref-x" data-act="ai-image-remove-${i}" title="Don't use ${esc(img.name)}" aria-label="Remove reference image ${i + 1}">${ICONS.close}</button>
      </div>`).join('');
  }

  private async checkDesigner(): Promise<void> {
    const s = await designerStatus();
    this.ai.model = s.model ?? '';
    const el = this.q('fill', '.ai-key');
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

  private q<T extends HTMLElement = HTMLElement>(panel: PanelId, sel: string): T {
    return this.panels[panel].body.querySelector<T>(sel)!;
  }

  private input(panel: PanelId, name: string): HTMLInputElement {
    return this.q<HTMLInputElement>(panel, `[name="${name}"]`);
  }

  private selectTemplate(): string {
    const kinds = (Object.keys(SHAPE_LABELS) as ShapeKind[]).map((k) => `<option value="${k}">${SHAPE_LABELS[k]}</option>`).join('');
    return `
      <div class="cap">Add a shape to select blocks</div>
      <div class="row">
        <select name="s-kind" title="Shape">${kinds}</select>
        <select name="anchor" title="Where the shape goes: centered on the block you click, sitting on it (Floor), or digging down from it (Top)">
          <option value="center" title="The shape is centered on the block you click">Centered</option>
          <option value="top" title="The shape sits on the surface you click">Floor</option>
          <option value="below" title="The shape digs down from the block you click">Top</option>
        </select>
        <span class="spacer"></span>
        <button class="primary" data-act="add">Add</button>
      </div>
      <div class="shapes-area">
        <hr class="rule" />
        <div class="seg neutral ops" title="How the open shape combines with the ones above it">
          ${(Object.keys(OP_LABELS) as ShapeOp[]).map((o) => `<button data-op="${o}">${OP_LABELS[o]}</button>`).join('')}
        </div>
        <div class="shape-list"></div>
        <div class="cap sel-summary"></div>
      </div>
      <div class="shape-edit">
        ${xyzInputs('s-', 'Corner')}
        ${xyzInputs('s-', 'Size', ['sx', 'sy', 'sz'])}
        <label class="cbx flip"><input type="checkbox" name="s-flip" /> Point down</label>
      </div>
      <div class="pmsg"></div>`;
  }

  private transformTemplate(): string {
    return `
      <label class="cbx"><input type="checkbox" name="t-dup" /> Duplicate</label>
      <label class="cbx"><input type="checkbox" name="t-air" checked /> Don’t change empty space</label>
      ${xyzInputs('t-', 'Move by', ['dx', 'dy', 'dz'], '0')}
      <div class="row">
        <span class="lbl">Rotate by</span>
        <select name="t-rot" class="rot">${ROTATIONS}</select>
        <button class="icon-btn" data-flip="tx" title="Flip east–west">${ICONS.flipH}</button>
        <button class="icon-btn" data-flip="tz" title="Flip north–south">${ICONS.flipV}</button>
      </div>
      <div class="row"><button class="primary" data-act="transform">Transform</button></div>
      <div class="pmsg"></div>`;
  }

  private editTemplate(): string {
    return `
      <div class="row">
        <button class="primary" data-act="copy">Copy</button>
        <label class="cbx"><input type="checkbox" name="e-lib" /> Copy to library</label>
      </div>
      <input class="text" name="lib-name" placeholder="Library entry name…" autocomplete="off" disabled />
      <hr class="rule" />
      <div class="row">
        <button class="primary" data-act="cut" title="Copy the selected blocks, then clear them">Cut</button>
        <button class="danger" data-act="remove" title="Remove the selected blocks (set them to air)">Clear</button>
      </div>
      <div class="pmsg"></div>`;
  }

  private fillTemplate(): string {
    const opts = (labels: Record<string, string>, first?: string) => {
      const keys = Object.keys(labels);
      if (first) keys.sort((a, b) => (a === first ? -1 : b === first ? 1 : 0));
      return keys.map((k) => `<option value="${k}">${labels[k]}</option>`).join('');
    };
    return `
      <div class="seg" data-group="fill">
        <button data-fill="block">Block</button><button data-fill="land">Land</button><button data-fill="opus">AI</button>
      </div>
      <div class="fill-pane" data-pane="block">
        <input class="text" name="f-block" list="mcb-block-names" placeholder="Block, e.g. stone, oak_planks, glass" autocomplete="off" />
        <datalist id="mcb-block-names"></datalist>
        <div class="row"><span class="lbl">Replace</span><select name="f-replace" title="${esc(REPLACE_LABELS.empty)}">${opts(REPLACE_SHORT)}</select></div>
      </div>
      <div class="fill-pane" data-pane="land" hidden>
        <div class="row"><span class="lbl">Land</span><select name="f-land">${opts(LAND_LABELS)}</select></div>
        <div class="row"><span class="lbl">Replace</span><select name="f-land-replace">${opts(REPLACE_SHORT, 'empty')}</select></div>
        <div class="cap">Grass (or sand, snow…) where it meets the sky, a few layers of dirt, then stone.</div>
      </div>
      <div class="fill-pane" data-pane="opus" hidden>
        <div class="ai-key note" hidden></div>
        <div class="cap">Opus designs inside the selection (up to ${DESIGN_LIMITS.maxSide}×${DESIGN_LIMITS.maxSide}, ${DESIGN_LIMITS.maxHeight} tall) and only places blocks within its shape.
          To build on the ground, use a Rectangle with "Floor" and click the ground; for a cave, select a volume underground.</div>
        <textarea class="text" name="ai-prompt" rows="3" placeholder="What should Opus make in the selection? e.g. a cozy cottage, a cave with a hidden lake"></textarea>
        <div class="ai-ref" title="Optional: up to ${IMAGE_LIMITS.maxImages} photos, sketches or screenshots for Opus to take inspiration from. You can also drop pictures here. Refer to them by number in your request, e.g. &quot;the roof from 2&quot;.">
          <div class="ai-ref-list"></div>
          <label class="file-btn ai-ref-pick">Add reference images…<input type="file" name="ai-image" accept=".jpg,.jpeg,.png,image/jpeg,image/png" multiple hidden /></label>
          <span class="ai-ref-hint muted">JPG or PNG, up to ${IMAGE_LIMITS.maxImages}</span>
        </div>
        <div class="row">
          <button data-act="preset-house">House</button>
          <button data-act="preset-tower">Tower</button>
          <button data-act="preset-cave">Cave</button>
          <button data-act="preset-garden">Garden</button>
        </div>
        <div class="ai-status cap"></div>
      </div>
      <div class="row">
        <button data-act="ai-retry">Try another design</button>
        <button data-act="ai-cancel">Cancel</button>
        <span class="spacer"></span>
        <button class="primary" data-act="fill">Fill</button>
      </div>
      <div class="pmsg"></div>`;
  }

  private placeTemplate(): string {
    return `
      <div class="cap">Copy a selection, or choose a library item.</div>
      <div class="row"><span class="lbl">Source</span><select name="p-src"></select></div>
      <div class="cap paste-info"></div>
      <hr class="rule" />
      <div class="note place-note">Click a block in the world to set the anchor point.</div>
      <div class="place-ctl">
        ${xyzInputs('p-', 'Anchor')}
        <div class="row">
          <span class="lbl">Rotate by</span>
          <select name="p-rot" class="rot">${ROTATIONS}</select>
          <button class="icon-btn" data-flip="px" title="Flip east–west">${ICONS.flipH}</button>
          <button class="icon-btn" data-flip="pz" title="Flip north–south">${ICONS.flipV}</button>
        </div>
        <label class="cbx"><input type="checkbox" name="p-air" checked /> Don’t change empty space</label>
      </div>
      <div class="row">
        <button data-act="preview" title="Show or hide the preview of the blocks in the world">Preview</button>
        <span class="spacer"></span>
        <button class="primary" data-act="paste-place">Place</button>
      </div>
      <div class="pmsg"></div>`;
  }

  private bindPanel(id: PanelId, p: Panel): void {
    const body = p.body;
    // Using Select or Place makes it the one that gets clicks in the 3D view.
    if (id === 'select' || id === 'place') {
      p.el.addEventListener('pointerdown', () => {
        if (this.focus !== id) { this.focus = id; this.refresh(); }
      });
    }
    body.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('button, [data-shape]');
      if (!t) return;
      if (t.dataset.op) {
        this.op = t.dataset.op as ShapeOp;
        const s = this.activeShape();
        if (s && this.shapes.indexOf(s) > 0) { s.op = this.op; this.selectionChanged(); }
        this.refresh();
      } else if (t.dataset.fill) { this.fillKind = t.dataset.fill as FillKind; this.messages.fill = ''; this.refresh(); }
      else if (t.dataset.flip) {
        const k = t.dataset.flip as keyof typeof this.flip;
        this.flip[k] = !this.flip[k];
        if (k[0] === 'p') this.updateGhost();
        this.refresh();
      } else if (t.dataset.del) {
        this.shapes = this.shapes.filter((s) => s.id !== Number(t.dataset.del));
        this.names.delete(Number(t.dataset.del));
        if (this.shapes.length) this.shapes[0].op = 'add';
        if (!this.activeShape()) this.activeId = this.shapes.at(-1)?.id ?? 0;
        this.selectionChanged();
      } else if (t.dataset.shape) {
        const sid = Number(t.dataset.shape);
        this.expanded = sid === this.activeId ? !this.expanded : true;
        this.activeId = sid;
        const s = this.activeShape();
        if (s) this.op = s.op;
        this.refresh();
      } else if (t.dataset.act) void this.act(id, t.dataset.act);
    });
    body.addEventListener('input', (e) => this.onInput(e.target as HTMLInputElement));
    // select elements fire 'change' (and 'input' in most browsers); handle both.
    body.addEventListener('change', (e) => {
      if (e.target instanceof HTMLSelectElement || (e.target as HTMLInputElement).type === 'checkbox') this.onInput(e.target as HTMLInputElement);
    });
    if (id === 'fill') {
      // Reference pictures for AI designs: pick them, or drop them on the AI pane.
      const file = this.input('fill', 'ai-image');
      file.addEventListener('change', () => {
        const files = [...(file.files ?? [])];
        file.value = '';
        if (files.length) void this.addReferenceImages(files);
      });
      const pane = this.q('fill', '[data-pane="opus"]');
      pane.addEventListener('dragover', (e) => {
        if (!e.dataTransfer?.types.includes('Files')) return;
        e.preventDefault();
        pane.classList.add('drop');
      });
      pane.addEventListener('dragleave', (e) => { if (!pane.contains(e.relatedTarget as Node)) pane.classList.remove('drop'); });
      pane.addEventListener('drop', (e) => {
        pane.classList.remove('drop');
        const files = [...(e.dataTransfer?.files ?? [])];
        if (!files.length) return;
        e.preventDefault();
        void this.addReferenceImages(files);
      });
      // Suggest block names from the loaded world when typing a fill block.
      this.input('fill', 'f-block').addEventListener('focus', () => {
        const list = body.querySelector('#mcb-block-names')!;
        const names = this.deps.blockNames().map((n) => n.replace('minecraft:', '')).sort();
        list.innerHTML = names.map((n) => `<option value="${n}"></option>`).join('');
      });
    }
  }

  private onInput(el: HTMLInputElement): void {
    const name = el.name;
    const s = this.activeShape();
    if (name === 's-kind') this.kind = el.value as ShapeKind;
    else if (name === 'anchor') this.anchor = el.value as Anchor;
    else if (name.startsWith('s-') && s) {
      const k = name.slice(2);
      if (k === 'flip') s.flip = el.checked;
      else if (el.value !== '') {
        const v = Math.round(Number(el.value));
        (s as unknown as Record<string, number>)[k] = k.startsWith('s') ? Math.max(1, Math.min(256, v)) : v;
      }
      this.selectionChanged();
      return;
    } else if (name === 'e-lib') this.input('edit', 'lib-name').disabled = !el.checked;
    else if (name.startsWith('p-')) {
      if (name === 'p-src') this.setSource(el.value);
      else if (name === 'p-rot') this.paste.turns = Number(el.value) / 90;
      else if (name === 'p-air') this.paste.skipAir = el.checked;
      else if (el.value !== '') {
        this.paste.point ??= { x: 0, y: 0, z: 0 };
        this.paste.point[name.slice(2) as 'x' | 'y' | 'z'] = Math.round(Number(el.value));
      }
      this.updateGhost();
    } else return;
    this.refresh();
  }

  private setValue(panel: PanelId, name: string, v: string | number | boolean): void {
    const el = this.input(panel, name);
    if (!el || document.activeElement === el) return;
    if (el.type === 'checkbox') el.checked = !!v;
    else el.value = String(v);
  }

  private refresh(): void {
    const { editor } = this.deps;
    const sel = this.selection;
    const busy = editor.busy;

    // Panel availability and which one gets clicks.
    for (const id of ['transform', 'edit', 'fill'] as const) this.panels[id].setDisabled(sel ? '' : NEEDS_SELECTION);
    const mode = this.clickMode;
    this.panels.select.setActive(mode === 'shape');
    this.panels.place.setActive(mode === 'paste');

    this.refreshSelect(sel);

    // Transform.
    for (const b of this.panels.transform.body.querySelectorAll<HTMLButtonElement>('[data-flip]')) b.classList.toggle('on', this.flip[b.dataset.flip as 'tx']);
    this.q<HTMLButtonElement>('transform', '[data-act="transform"]').disabled = !sel || busy;

    // Edit.
    for (const a of ['copy', 'cut', 'remove']) this.q<HTMLButtonElement>('edit', `[data-act="${a}"]`).disabled = !sel || busy;

    // Fill.
    this.panels.fill.body.querySelectorAll<HTMLButtonElement>('[data-fill]').forEach((b) => b.classList.toggle('on', b.dataset.fill === this.fillKind));
    this.panels.fill.body.querySelectorAll<HTMLElement>('.fill-pane').forEach((p) => { p.hidden = p.dataset.pane !== this.fillKind; });
    const opus = this.fillKind === 'opus';
    this.q<HTMLButtonElement>('fill', '[data-act="fill"]').disabled = !sel || busy || (opus && this.ai.busy);
    this.q<HTMLButtonElement>('fill', '[data-act="ai-retry"]').hidden = !opus || this.ai.busy || editor.undoLabel !== this.ai.lastLabel || !this.ai.lastLabel;
    this.q<HTMLButtonElement>('fill', '[data-act="ai-cancel"]').hidden = !opus || !this.ai.busy;

    this.refreshPlace();

    // Undo / redo / save.
    const c = (a: string) => this.changesEl.querySelector<HTMLButtonElement>(`[data-act="${a}"]`)!;
    c('undo').disabled = !editor.canUndo || busy;
    c('redo').disabled = !editor.canRedo || busy;
    c('undo').title = editor.undoLabel ? `Undo: ${editor.undoLabel} (Ctrl+Z)` : 'Nothing to undo';
    c('redo').title = editor.redoLabel ? `Redo: ${editor.redoLabel} (Ctrl+Shift+Z)` : 'Nothing to redo';
    const regions = editor.changedRegions.length;
    c('save').disabled = !regions || busy;
    c('save').title = regions
      ? `Unsaved changes in ${regions} region file${regions === 1 ? '' : 's'}. Close the world in Minecraft before saving.`
      : editor.canUndo ? 'All changes are saved.' : 'No changes yet.';
    this.changesEl.hidden = !editor.canUndo && !editor.canRedo && !regions;

    for (const [id, p] of Object.entries(this.panels) as [PanelId, Panel][]) {
      const m = p.body.querySelector<HTMLElement>(':scope > .pmsg')!;
      m.textContent = this.messages[id] ?? '';
      m.hidden = !m.textContent;
    }
  }

  private refreshSelect(sel: Selection | null): void {
    const body = this.panels.select.body;
    const s = this.activeShape();
    this.setValue('select', 's-kind', this.kind);
    this.setValue('select', 'anchor', this.anchor);
    this.q('select', '.shapes-area').hidden = !this.shapes.length;
    this.q('select', '.ops').hidden = this.shapes.length < 2;
    body.querySelectorAll<HTMLButtonElement>('[data-op]').forEach((b) => {
      b.classList.toggle('on', b.dataset.op === (s ? s.op : this.op));
      // The first shape is always the base; only later shapes can subtract or intersect.
      b.disabled = !!s && this.shapes.indexOf(s) === 0 && b.dataset.op !== 'add';
    });

    // Shape rows. Rebuilt only when the list changes, so typing in the inputs keeps focus.
    const list = this.q('select', '.shape-list');
    const key = this.shapes.map((sh) => `${sh.id}:${sh.kind}`).join(',') + `|${this.activeId}|${this.expanded}`;
    if (key !== this.listKey) {
      this.listKey = key;
      this.shapeEdit.remove();
      list.innerHTML = this.shapes.map((sh) => {
        const open = sh.id === this.activeId && this.expanded;
        return `
          <div class="shape-row${sh.id === this.activeId ? ' on' : ''}" data-shape="${sh.id}">
            <span class="chev">${open ? ICONS.open : ICONS.closed}</span>
            <span class="nm">${esc(this.names.get(sh.id) ?? SHAPE_LABELS[sh.kind])}</span>
            <span class="dims"></span>
            <button class="del" data-del="${sh.id}" title="Remove this shape">✕</button>
          </div>`;
      }).join('');
      const row = list.querySelector(`[data-shape="${this.activeId}"]`);
      if (row && this.expanded) row.after(this.shapeEdit);
    }
    for (const sh of this.shapes) {
      const d = list.querySelector(`[data-shape="${sh.id}"] .dims`);
      if (d) d.textContent = `X:${sh.sx} Y:${sh.sy} Z:${sh.sz}`;
    }
    if (s) {
      for (const k of ['x', 'y', 'z', 'sx', 'sy', 'sz'] as const) this.setValue('select', `s-${k}`, s[k]);
      this.setValue('select', 's-flip', s.flip);
      this.shapeEdit.querySelector<HTMLElement>('.flip')!.hidden = s.kind !== 'cone' && s.kind !== 'pyramid';
    }
    this.q('select', '.sel-summary').textContent = sel
      ? `${sel.count.toLocaleString()} blocks selected · box ${sel.sx}×${sel.sy}×${sel.sz} at ${sel.x}, ${sel.y}, ${sel.z}`
      : this.shapes.length ? 'Nothing selected.' : '';
  }

  private refreshPlace(): void {
    const { editor } = this.deps;
    const lib = this.deps.library.items;
    const clipN = editor.clipboard?.blocks.idx.length;
    const options = `<option value="clipboard">Clipboard${clipN ? ` (${clipN.toLocaleString()} blocks)` : ' (empty)'}</option>`
      + (lib.length ? `<optgroup label="Library">${lib.map((it) => `<option value="${it.id}">${esc(it.name)} · ${it.sx}×${it.sy}×${it.sz}</option>`).join('')}</optgroup>` : '');
    const srcSel = this.q<HTMLSelectElement>('place', '[name="p-src"]');
    if (options !== this.srcOptions) { srcSel.innerHTML = options; this.srcOptions = options; }
    if (srcSel.value !== this.paste.src) srcSel.value = this.paste.src;

    const src = this.source(), pt = this.paste.point;
    const info = this.q('place', '.paste-info');
    info.textContent = src
      ? `${src.count.toLocaleString()} blocks, ${src.clip.sx}×${src.clip.sy}×${src.clip.sz}.`
      : this.paste.src === 'clipboard' ? '' : 'Loading the library item…';
    info.hidden = !info.textContent;
    this.q('place', '.place-note').textContent = !src && this.paste.src === 'clipboard'
      ? 'The clipboard is empty. Copy a selection (Edit), or choose a library item.'
      : 'Click a block in the world to set the anchor point.';
    this.q('place', '.place-note').hidden = !!(pt && src);
    this.q('place', '.place-ctl').hidden = !(pt && src);
    if (pt) { this.setValue('place', 'p-x', pt.x); this.setValue('place', 'p-y', pt.y); this.setValue('place', 'p-z', pt.z); }
    for (const b of this.panels.place.body.querySelectorAll<HTMLButtonElement>('[data-flip]')) b.classList.toggle('on', this.flip[b.dataset.flip as 'px']);
    const preview = this.q<HTMLButtonElement>('place', '[data-act="preview"]');
    preview.classList.toggle('on', this.paste.preview);
    preview.setAttribute('aria-pressed', String(this.paste.preview));
    preview.disabled = !(src && pt);
    this.q<HTMLButtonElement>('place', '[data-act="paste-place"]').disabled = !(src && pt) || editor.busy;
  }
}
