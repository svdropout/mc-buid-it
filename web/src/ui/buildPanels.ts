// The editing panels in the Build tab: Select, Transform and Fill, plus the Undo / Redo /
// Save to world buttons in the top bar.
//
// Select is one box, placed and sized the way the mod does it (see build/box.ts): a click puts
// its corner, the anchor, in front of the block you click, and it grows away from you. It also has
// Copy, Cut and Clear. Transform and Fill need a selection. Fill fills it (Block, Land, AI) or
// places blocks (Clipboard, Library) starting at the anchor. While the Build tab is shown, clicks
// in the 3D view place the box and the mod's shortcuts work.

import { designerStatus, requestDesign } from '../build/ai';
import { imageUrl, loadReferenceImage, type ReferenceImage } from '../build/refImage';
import { account } from '../cloud/account';
import { encodeMask, renderPlan, type SavedPlan } from '../library/plan';
import { DESIGN_LIMITS, IMAGE_LIMITS, designChanges, parseBlockInput, type DesignRequest } from '../build/design';
import { LAND_LABELS, LandKind, REPLACE_LABELS, Replace, bboxPositions, fillBlock, fillLand, guessLand } from '../build/fill';
import { Clip, Editor, Transform, transformClip, transformShapes } from '../build/editor';
import { anchorOf, boxFromAnchor, facingFromYaw, ahead, toLeft, placeAtAnchor, relDims, type Box, type Facing, type Point } from '../build/box';
import { clipGeometry } from '../build/ghost';
import { Selection, Shape, selectionFromShapes, selectionPositions } from '../build/shapes';
import { cropClip, defaultAnchor, type Library, type Vec3 } from '../library/library';
import type { CameraState, Viewer } from '../render/viewer';
import type { WorkerPool } from '../worker/pool';
import { displayName } from '../world/blocks';
import { stateName } from '../world/state';
import type { BlockPick, Dimension } from '../world/types';
import { ICONS } from './icons';
import { Panel } from './panel';

type PanelId = 'select' | 'transform' | 'fill';
type FillKind = 'block' | 'land' | 'opus' | 'clipboard' | 'library';
/** Fill kinds that place blocks at a clicked point instead of filling the selection. */
const PLACING: FillKind[] = ['clipboard', 'library'];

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
  /** Shows a short message over the 3D view, for what the shortcuts do. */
  toast: (text: string) => void;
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

const REPLACE_SHORT: Record<Replace, string> = { all: 'Everything', empty: 'Only empty space', solid: 'Only solid blocks' };
const ROTATIONS = '<option value="0">0°</option><option value="90">90° ↻</option><option value="180">180°</option><option value="270">90° ↺</option>';
const NEEDS_SELECTION = 'Select a region first (click a block in the world).';
/** Size of a new selection box (width, height, depth) and the longest side allowed. */
const DEFAULT_SIZE: [number, number, number] = [9, 7, 9];
const MAX_SIDE = 256;

const MAC = /Mac|iP(hone|ad|od)/.test(navigator.platform);
/** A shortcut's name, e.g. Cmd+C or Ctrl+C. */
const keyName = (key: string) => `${MAC ? 'Cmd' : 'Ctrl'}+${key}`;
/** Numpad sizing: which size (0 width, 1 height, 2 depth) and which way. */
const SIZE_KEYS: Record<string, [0 | 1 | 2, 1 | -1]> = {
  Numpad7: [0, 1], Numpad4: [0, -1], Numpad8: [1, 1], Numpad5: [1, -1], Numpad9: [2, 1], Numpad6: [2, -1],
};

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const xyzInputs = (prefix: string, label: string, keys = ['x', 'y', 'z'], value = '') => `
  <div class="xyzrow"><span class="lbl">${label}</span>
    ${keys.map((k) => `<label>${k.at(-1)!.toUpperCase()}<input type="number" name="${prefix}${k}" value="${value}" /></label>`).join('')}
  </div>`;

export class BuildPanels {
  readonly panels: Record<PanelId, Panel>;
  /** Undo, redo and save, for the top bar. */
  readonly changesEl: HTMLDivElement;

  // Select: one box (kept as a one-item list for the shape helpers).
  private shapes: Shape[] = [];
  private selection: Selection | null = null;
  private selTimer = 0;
  /** Which way you faced when the box was placed: it says which corner is the anchor. */
  private facing: Facing = 'north';
  /** Numpad keys move the box (true) or change its size (false); numpad 1 switches. */
  private keysMove = false;

  // Transform
  private flip = { tx: false, tz: false, px: false, pz: false };

  // Fill → Clipboard / Library. They place at the selection's corner. `libId` is the library
  // item chosen in the Library pane.
  /** The field being typed in, until a shortcut is used. */
  private typedIn: HTMLInputElement | null = null;
  private paste = { src: 'clipboard', libId: '', turns: 0, skipAir: true, preview: true };
  private libClip: { id: string; clip: Clip } | null = null;
  private srcOptions = '';

  // Fill
  private fillKind: FillKind = 'block';
  private ai = { busy: false, abort: null as AbortController | null, lastLabel: '', model: '', images: [] as ReferenceImage[] };

  private messages: Partial<Record<PanelId, string>> = {};
  /** False while the Build tab is hidden or the sidebar is collapsed: clicks then show block info. */
  private shown = true;

  constructor(private deps: Deps) {
    this.panels = {
      select: new Panel('select', 'Select', 'select', false, false), // always starts closed
      transform: new Panel('transform', 'Transform', 'transform'),
      fill: new Panel('fill', 'Fill', 'fill'),
    };
    this.panels.select.body.innerHTML = this.selectTemplate();
    this.panels.transform.body.innerHTML = this.transformTemplate();
    this.panels.fill.body.innerHTML = this.fillTemplate();
    this.changesEl = document.createElement('div');
    this.changesEl.className = 'changes';
    this.changesEl.innerHTML = `
      <button data-act="undo" title="Undo (${keyName('Z')})">↶</button>
      <button data-act="redo" title="Redo (${keyName('Y')})">↷</button>
      <button data-act="save" class="primary">Save to world…</button>`;

    for (const [id, p] of Object.entries(this.panels) as [PanelId, Panel][]) {
      this.bindPanel(id, p);
      p.onToggle = (open) => {
        this.updateGhost();
        this.refresh();
      };
    }
    this.changesEl.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
      if (act) void this.act('select', act);
    });
    deps.viewer.setBuildMode(this.shown);
    deps.editor.onChange = () => this.refresh();
    deps.library.subscribe(() => {
      if (this.paste.libId && !deps.library.get(this.paste.libId)) this.paste.libId = '';
      if (this.fillKind === 'library' && this.paste.src !== this.libraryChoice()) this.setSource(this.libraryChoice());
      this.updateGhost();
      this.refresh();
    });
    this.refresh();
    void this.checkDesigner();
  }

  // ---- public -----------------------------------------------------------------------

  /** Where a click in the 3D view goes: the selection box, or nowhere (block info). */
  get clickMode(): 'shape' | null {
    return this.shown ? 'shape' : null;
  }

  /** Handles a click in the 3D view; false if no panel wants it. */
  handleClick(p: BlockPick | null): boolean {
    if (!this.clickMode) return false;
    if (p) this.placeCorner({ x: p.x + p.face[0], y: p.y + p.face[1], z: p.z + p.face[2] });
    return true;
  }

  /** Handles a right-click in the 3D view: the corner goes on that block of air. */
  handleAirClick(p: Point): void {
    if (this.clickMode) this.placeCorner(p);
  }

  /** Called when the Build tab is shown or hidden (or the sidebar collapses). */
  setShown(on: boolean): void {
    if (this.shown === on) return;
    this.shown = on;
    this.deps.viewer.setBuildMode(on);
    this.updateGhost();
    this.refresh();
  }

  /** Opens Fill → Library with a library item (from the Library tab). */
  startPlacing(id: string): void {
    this.fillKind = 'library';
    this.paste.libId = id;
    this.setSource(id);
    this.messages.fill = '';
    // Fill opens once there's a selection; without one, Select asks for it first.
    this.panels.fill.setOpen(true);
    if (!this.selection) {
      const name = this.deps.library.get(id)?.name ?? 'the item';
      this.messages.select = `Click a block in the world where "${name}" should go: it starts at the selection's yellow corner, from Fill → Library.`;
      this.panels.select.setOpen(true);
    }
    (this.selection ? this.panels.fill : this.panels.select).el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    this.refresh();
  }

  /** Clears the selection and previews (world or dimension changed). */
  reset(): void {
    clearTimeout(this.selTimer);
    this.selTimer = 0;
    this.shapes = [];
    this.selection = null;
    this.ai.abort?.abort();
    this.messages = {};
    this.deps.viewer.setSelectionBox(null, this.facing);
    this.deps.viewer.setGhostGeometry(null);
    this.deps.viewer.setSelected(null);
    this.refresh();
  }

  /** Re-checks whether Opus designs can be used (after signing in or out). */
  refreshDesigner(): void { void this.checkDesigner(); }

  /**
   * The mod's keys (client/Shortcuts.java). Undo and redo work on every tab, like their buttons;
   * the rest only while building. True if the key press was one of them.
   */
  handleKey(e: KeyboardEvent): boolean {
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
    if (this.shown && plain) {
      if (e.code in SIZE_KEYS) {
        const [axis, way] = SIZE_KEYS[e.code];
        this.sizeKey(axis, way * (e.shiftKey ? 5 : 1));
        return true;
      }
      if (e.code === 'Numpad1') {
        if (e.repeat) return true;
        this.keysMove = !this.keysMove;
        this.deps.toast(this.keysMove ? 'Sizing keys now move the corner.' : 'Sizing keys now change the size.');
        this.refresh();
        return true;
      }
      if (e.code === 'Delete' || e.code === 'Backspace') {
        if (!e.repeat) this.shortcut('remove');
        return true;
      }
    }
    if (e.altKey || (MAC ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey)) return false;
    // The letter typed, or the key's position on keyboards that don't type a to z.
    const typed = e.key.toLowerCase();
    const key = /^[a-z]$/.test(typed) ? typed : e.code.replace('Key', '').toLowerCase();
    let act = '';
    if (key === 'z' && !e.shiftKey) act = 'undo';
    else if (key === 'y') act = 'redo';
    else if (this.shown) {
      if (key === 'x') act = 'cut';
      // Text you've marked on the page still copies as text, but not the number in a field, which
      // its arrows mark.
      else if (key === 'c' && (document.activeElement instanceof HTMLInputElement || !getSelection()?.toString())) act = 'copy';
      else if (key === 'v') act = 'paste';
      // Off the Mac, Ctrl also flies fast and D flies right, so it needs Shift too.
      else if (key === 'd' && (MAC || e.shiftKey)) act = 'deselect';
    }
    if (!act) return false;
    if (!e.repeat) this.shortcut(act); // holding a key doesn't repeat the edit
    return true;
  }

  private shortcut(act: string): void {
    const { editor, toast } = this.deps;
    if (act === 'deselect') {
      if (!this.activeShape()) return;
      toast('Deselected.');
    } else if (editor.busy) return toast('Still working on the last edit.');
    else if (act === 'undo' && !editor.canUndo) return toast('Nothing to undo.');
    else if (act === 'redo' && !editor.canRedo) return toast('Nothing to redo.');
    else if (act === 'paste' && !this.activeShape()) return toast('Select where to paste first.');
    else if (act === 'paste' && !editor.clipboard) return toast('The clipboard is empty: Copy or Cut first.');
    else if (['cut', 'copy', 'remove'].includes(act) && !this.activeShape()) return toast('Nothing selected.');
    const done = act === 'undo' ? `Undid: ${editor.undoLabel}` : act === 'redo' ? `Redid: ${editor.redoLabel}` : act === 'remove' ? 'Cleared the selection.' : '';
    this.messages.select = '';
    this.typedIn = null; // the field you were in shows the result too
    void this.act('select', act).then(() => { if (act !== 'deselect') toast(this.messages.select || done); });
  }

  // ---- selection box --------------------------------------------------------------

  private activeShape(): Shape | undefined {
    return this.shapes[0];
  }

  /** Makes a box the selection. */
  private setBox(b: Box): void {
    this.shapes = [{ id: 1, kind: 'box', op: 'add', flip: false, ...b }];
    this.selectionChanged();
  }

  /** Puts the anchor on a block, facing the way you look now. Keeps the width, height and depth. */
  private placeCorner(p: Point): void {
    const s = this.activeShape();
    const dims = s ? relDims(s, this.facing) : DEFAULT_SIZE;
    this.messages.select = '';
    this.facing = facingFromYaw(this.deps.camera().yaw);
    this.setBox(boxFromAnchor(p, this.facing, ...dims));
  }

  /** A numpad key: changes one size, the anchor staying put, or moves the whole box. */
  private sizeKey(axis: 0 | 1 | 2, delta: number): void {
    const s = this.activeShape();
    if (!s) return;
    if (this.keysMove) {
      const d = axis === 0 ? toLeft(this.facing) : axis === 1 ? { x: 0, y: 1, z: 0 } : ahead(this.facing);
      this.setBox({ x: s.x + d.x * delta, y: s.y + d.y * delta, z: s.z + d.z * delta, sx: s.sx, sy: s.sy, sz: s.sz });
    } else {
      const dims = relDims(s, this.facing);
      dims[axis] = Math.max(1, Math.min(MAX_SIDE, dims[axis] + delta));
      this.setBox(boxFromAnchor(anchorOf(s, this.facing), this.facing, ...dims));
    }
    const [w, h, d] = relDims(this.activeShape()!, this.facing), a = anchorOf(this.activeShape()!, this.facing);
    this.deps.toast(this.keysMove ? `Corner at ${a.x}, ${a.y}, ${a.z}` : `${w} wide × ${h} high × ${d} deep`);
  }

  private selectionChanged(): void {
    // Drawn right away; working out the blocks in it can wait until it stops changing.
    this.deps.viewer.setSelectionBox(this.activeShape() ?? null, this.facing);
    clearTimeout(this.selTimer);
    this.selTimer = window.setTimeout(() => this.updateSelection(), 60);
    this.refresh();
  }

  private updateSelection(): void {
    clearTimeout(this.selTimer);
    this.selTimer = 0;
    try {
      this.selection = this.shapes.length ? selectionFromShapes(this.shapes) : null;
    } catch (err) {
      this.selection = null;
      this.messages.select = (err as Error).message;
    }
    this.updateGhost(); // placements follow the selection's corner
    this.refresh();
  }

  // ---- placing (Fill → Clipboard / Library) ----------------------------------------------

  private get placing(): boolean {
    return PLACING.includes(this.fillKind);
  }

  /** The library item the Library pane uses: the one chosen, else the first. */
  private libraryChoice(): string {
    return this.paste.libId || this.deps.library.items[0]?.id || '';
  }

  /** What would be placed, untransformed, with its anchor (null while a library item loads). */
  private source(from = this.paste.src): { clip: Clip; anchor: Vec3; name: string; count: number } | null {
    if (from === 'clipboard') {
      const clip = this.deps.editor.clipboard;
      return clip ? { clip, anchor: defaultAnchor(clip.sx, clip.sz), name: 'Clipboard', count: clip.blocks.idx.length } : null;
    }
    const item = this.deps.library.get(from);
    if (!item || this.libClip?.id !== item.id) return null;
    return { clip: this.libClip.clip, anchor: item.anchor, name: item.name, count: item.count };
  }

  /** The rotated/flipped clip and where it goes: from the selection's anchor, growing the same way. */
  private placement(src = this.source()): { clip: Clip; x: number; y: number; z: number } | null {
    const sel = this.selection;
    if (!src || !sel) return null;
    const clip = transformClip(src.clip, this.paste.turns, this.flip.px, this.flip.pz);
    const { x, y, z } = placeAtAnchor(sel, this.facing, clip.sx, clip.sy, clip.sz);
    return { clip, x, y, z };
  }

  private setSource(src: string): void {
    this.paste.src = src;
    this.updateGhost();
    if (src && src !== 'clipboard' && this.libClip?.id !== src) {
      this.deps.library.clip(src).then((clip) => {
        this.libClip = { id: src, clip };
        this.updateGhost();
        this.refresh();
      }, (err) => { this.messages.fill = (err as Error).message; this.refresh(); });
    }
  }

  private updateGhost(): void {
    const on = this.shown && this.panels.fill.open && this.placing;
    const pl = on && this.paste.preview ? this.placement() : null;
    this.deps.viewer.setGhostGeometry(pl ? clipGeometry(pl.clip, pl.x, pl.y, pl.z, this.paste.skipAir) : null);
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
    if (this.input('select', 'e-lib').checked) {
      if (sel.count > MAX_LIBRARY_BLOCKS) throw new Error(`That selection is too big for the library (${sel.count.toLocaleString()} blocks; the limit is ${MAX_LIBRARY_BLOCKS.toLocaleString()}).`);
      const { clip, offset, count } = cropClip(editor.clipboard!);
      const nameInput = this.input('select', 'lib-name');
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
    if (this.selTimer) this.updateSelection(); // just moved or resized
    const dim = this.deps.dim();
    const sel = this.selection;
    switch (act) {
      case 'deselect':
        this.shapes = [];
        this.selectionChanged();
        break;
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
          this.messages.select = `${await this.copySelection(sel, dim)} ${keyName('V')} pastes them.`;
        });
        break;
      case 'cut':
        if (sel) await this.run(panel, 'Cutting', async () => {
          const msg = await this.copySelection(sel, dim);
          await editor.remove(dim, sel, `Cut ${sel.count.toLocaleString()} blocks`);
          this.messages.select = `${msg.replace('Copied', 'Cut')} ${keyName('V')} pastes them.`;
        });
        break;
      case 'remove':
        if (sel) await this.run(panel, 'Clearing', async () => { await editor.remove(dim, sel); });
        break;
      case 'paste': case 'paste-place': {
        // The shortcut always pastes the clipboard, turned and flipped as set in Fill.
        const src = this.source(act === 'paste' ? 'clipboard' : undefined), pl = this.placement(src);
        if (pl && src) await this.run(panel, 'Placing', async () => {
          const done = await editor.paste(dim, pl.clip, pl.x, pl.y, pl.z, this.paste.skipAir, src.name === 'Clipboard' ? 'Paste' : `Place ${src.name}`);
          if (!done) throw new Error('Nothing to place: the source is only air.');
          const { sx, sy, sz } = pl.clip;
          this.setBox({ x: pl.x, y: pl.y, z: pl.z, sx, sy, sz }); // the selection now covers it
          if (act === 'paste') this.messages.select = `Pasted ${src.count.toLocaleString()} blocks at the selection's corner.`;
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
    return `
      <div class="cap sel-hint"></div>
      <div class="cap sel-keys"></div>
      ${xyzInputs('s-', 'Corner')}
      ${xyzInputs('s-', 'Size', ['sx', 'sy', 'sz'])}
      <div class="row">
        <span class="cap sel-summary"></span>
        <span class="spacer"></span>
        <button data-act="deselect" title="Remove the selection box (${MAC ? 'Cmd+D' : 'Ctrl+Shift+D'})">Deselect</button>
      </div>
      <hr class="rule" />
      <div class="row">
        <button class="primary" data-act="copy" title="${keyName('C')}">Copy</button>
        <label class="cbx"><input type="checkbox" name="e-lib" /> Copy to library</label>
      </div>
      <input class="text" name="lib-name" placeholder="Library entry name…" autocomplete="off" disabled />
      <div class="row">
        <button class="primary" data-act="cut" title="Copy the selected blocks, then clear them (${keyName('X')})">Cut</button>
        <button class="danger" data-act="remove" title="Remove the selected blocks (Delete)">Clear</button>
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

  private fillTemplate(): string {
    const opts = (labels: Record<string, string>, first?: string) => {
      const keys = Object.keys(labels);
      if (first) keys.sort((a, b) => (a === first ? -1 : b === first ? 1 : 0));
      return keys.map((k) => `<option value="${k}">${labels[k]}</option>`).join('');
    };
    return `
      <div class="seg" data-group="fill">
        <button data-fill="block">Block</button><button data-fill="land">Land</button><button data-fill="opus">AI</button><button data-fill="clipboard">Clipboard</button><button data-fill="library">Library</button>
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
        <textarea class="text" name="ai-prompt" rows="3" placeholder="What should AI make in the selection?"></textarea>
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
      <div class="fill-pane" data-pane="clipboard" hidden>
        <div class="cap clip-info"></div>
      </div>
      <div class="fill-pane" data-pane="library" hidden>
        <div class="row"><span class="lbl">Item</span><select name="p-lib"></select></div>
        <div class="cap lib-info"></div>
      </div>
      <div class="place-area" hidden>
        <div class="cap place-where"></div>
        <div class="place-ctl">
          <div class="row">
            <span class="lbl">Rotate by</span>
            <select name="p-rot" class="rot">${ROTATIONS}</select>
            <button class="icon-btn" data-flip="px" title="Flip east–west">${ICONS.flipH}</button>
            <button class="icon-btn" data-flip="pz" title="Flip north–south">${ICONS.flipV}</button>
          </div>
          <label class="cbx"><input type="checkbox" name="p-air" checked /> Don’t change empty space</label>
        </div>
      </div>
      <div class="cap need-sel">${NEEDS_SELECTION}</div>
      <div class="row">
        <button data-act="ai-retry">Try another design</button>
        <button data-act="ai-cancel">Cancel</button>
        <button data-act="preview" title="Show or hide the preview of the blocks in the world">Preview</button>
        <span class="spacer"></span>
        <button class="primary" data-act="fill">Fill</button>
        <button class="primary" data-act="paste-place">Place</button>
      </div>
      <div class="pmsg"></div>`;
  }

  private bindPanel(id: PanelId, p: Panel): void {
    const body = p.body;
    body.addEventListener('click', (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('button');
      if (!t) return;
      if (t.dataset.fill) this.setFillKind(t.dataset.fill as FillKind);
      else if (t.dataset.flip) {
        const k = t.dataset.flip as keyof typeof this.flip;
        this.flip[k] = !this.flip[k];
        if (k[0] === 'p') this.updateGhost();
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

  private setFillKind(kind: FillKind): void {
    this.fillKind = kind;
    this.messages.fill = '';
    if (kind === 'clipboard') this.setSource('clipboard');
    else if (kind === 'library') this.setSource(this.libraryChoice());
    this.updateGhost();
    this.refresh();
  }

  private onInput(el: HTMLInputElement): void {
    this.typedIn = el;
    const name = el.name;
    if (name.startsWith('s-')) {
      if (el.value === '') return;
      // Read the value first: starting a new box refreshes the inputs.
      const k = name.slice(2) as 'x' | 'y' | 'z' | 'sx' | 'sy' | 'sz';
      const v = Math.round(Number(el.value));
      if (!this.activeShape()) {
        const c = this.deps.camera();
        this.placeCorner({ x: Math.floor(c.x), y: Math.floor(c.y) - 20, z: Math.floor(c.z) });
      }
      const s = this.activeShape()!;
      if (k === 'x' || k === 'y' || k === 'z') this.setBox({ ...s, [k]: s[k] + v - anchorOf(s, this.facing)[k] });
      else {
        // The anchor stays where it is; the box grows or shrinks on the side away from it.
        const size = { sx: s.sx, sy: s.sy, sz: s.sz, [k]: Math.max(1, Math.min(MAX_SIDE, v)) };
        this.setBox(placeAtAnchor(s, this.facing, size.sx, size.sy, size.sz));
      }
      return;
    } else if (name === 'e-lib') this.input('select', 'lib-name').disabled = !el.checked;
    else if (name.startsWith('p-')) {
      if (name === 'p-lib') { this.paste.libId = el.value; this.setSource(el.value); }
      else if (name === 'p-rot') this.paste.turns = Number(el.value) / 90;
      else if (name === 'p-air') this.paste.skipAir = el.checked;
      this.updateGhost();
    } else return;
    this.refresh();
  }

  private setValue(panel: PanelId, name: string, v: string | number | boolean): void {
    const el = this.input(panel, name);
    if (!el || (this.typedIn === el && document.activeElement === el)) return; // don't change what's being typed
    if (el.type === 'checkbox') el.checked = !!v;
    else if (el.value !== String(v)) el.value = String(v); // setting it would unmark the text
  }

  private refresh(): void {
    const { editor } = this.deps;
    const sel = this.selection;
    const busy = editor.busy;

    // Panel availability and which one gets clicks.
    this.panels.transform.setDisabled(sel ? '' : NEEDS_SELECTION);
    this.panels.fill.setDisabled(sel ? '' : NEEDS_SELECTION);
    this.panels.select.setActive(this.clickMode === 'shape');

    this.refreshSelect(sel);

    // Transform.
    for (const b of this.panels.transform.body.querySelectorAll<HTMLButtonElement>('[data-flip]')) b.classList.toggle('on', this.flip[b.dataset.flip as 'tx']);
    this.q<HTMLButtonElement>('transform', '[data-act="transform"]').disabled = !sel || busy;

    // Copy / Cut / Clear (in Select).
    for (const a of ['copy', 'cut', 'remove']) this.q<HTMLButtonElement>('select', `[data-act="${a}"]`).disabled = !sel || busy;

    // Fill.
    this.panels.fill.body.querySelectorAll<HTMLButtonElement>('[data-fill]').forEach((b) => b.classList.toggle('on', b.dataset.fill === this.fillKind));
    this.panels.fill.body.querySelectorAll<HTMLElement>('.fill-pane').forEach((p) => { p.hidden = p.dataset.pane !== this.fillKind; });
    const opus = this.fillKind === 'opus', placing = this.placing;
    const fillBtn = this.q<HTMLButtonElement>('fill', '[data-act="fill"]');
    fillBtn.hidden = placing;
    fillBtn.disabled = !sel || busy || (opus && this.ai.busy);
    this.q('fill', '.need-sel').hidden = true; // Fill is disabled without a selection
    this.q<HTMLButtonElement>('fill', '[data-act="ai-retry"]').hidden = !opus || this.ai.busy || editor.undoLabel !== this.ai.lastLabel || !this.ai.lastLabel;
    this.q<HTMLButtonElement>('fill', '[data-act="ai-cancel"]').hidden = !opus || !this.ai.busy;

    this.refreshPlace();

    // Undo / redo / save.
    const c = (a: string) => this.changesEl.querySelector<HTMLButtonElement>(`[data-act="${a}"]`)!;
    c('undo').disabled = !editor.canUndo || busy;
    c('redo').disabled = !editor.canRedo || busy;
    c('undo').title = editor.undoLabel ? `Undo: ${editor.undoLabel} (${keyName('Z')})` : 'Nothing to undo';
    c('redo').title = editor.redoLabel ? `Redo: ${editor.redoLabel} (${keyName('Y')})` : 'Nothing to redo';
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
    const s = this.activeShape();
    const shown = s && { ...s, ...anchorOf(s, this.facing) };
    for (const k of ['x', 'y', 'z', 'sx', 'sy', 'sz'] as const) this.setValue('select', `s-${k}`, shown ? shown[k] : '');
    this.q('select', '.sel-hint').textContent = `Click a block to put the ${s ? 'yellow' : 'selection\'s'} corner on it, or right-click to put it in the air. The box grows away from you.`;
    this.q('select', '.sel-keys').textContent = this.keysMove
      ? 'Numpad 7/4, 8/5, 9/6 move the corner (Shift: 5 blocks). Numpad 1 switches to sizing.'
      : 'Numpad 7/4 width, 8/5 height, 9/6 depth (Shift: 5 blocks). Numpad 1 switches to moving the corner.';
    this.q('select', '.sel-summary').textContent = sel
      ? `${sel.count.toLocaleString()} blocks`
      : s ? 'Nothing selected.' : 'Nothing selected yet.';
    this.q<HTMLButtonElement>('select', '[data-act="deselect"]').disabled = !s;
  }

  private refreshPlace(): void {
    const { editor } = this.deps;
    const placing = this.placing;
    this.q('fill', '.place-area').hidden = !placing;
    this.q<HTMLButtonElement>('fill', '[data-act="preview"]').hidden = !placing;
    this.q<HTMLButtonElement>('fill', '[data-act="paste-place"]').hidden = !placing;
    if (!placing) return;

    // Clipboard pane.
    const clipN = editor.clipboard?.blocks.idx.length;
    const clip = editor.clipboard;
    this.q('fill', '.clip-info').textContent = clip
      ? `The clipboard holds ${clipN!.toLocaleString()} blocks, ${clip.sx}×${clip.sy}×${clip.sz}.`
      : 'The clipboard is empty. Select blocks and press Copy (in Select) first.';

    // Library pane.
    const lib = this.deps.library.items;
    const options = lib.length
      ? lib.map((it) => `<option value="${it.id}">${esc(it.name)} · ${it.sx}×${it.sy}×${it.sz}</option>`).join('')
      : '<option value="">Your library is empty</option>';
    const libSel = this.q<HTMLSelectElement>('fill', '[name="p-lib"]');
    if (options !== this.srcOptions) { libSel.innerHTML = options; this.srcOptions = options; }
    libSel.disabled = !lib.length;
    if (this.fillKind === 'library' && libSel.value !== this.paste.src) libSel.value = this.paste.src;

    const src = this.source(), sel = this.selection;
    this.q('fill', '.lib-info').textContent = this.fillKind !== 'library' ? ''
      : !lib.length ? 'Save builds to the library with Select → Copy to library, or make one with AI.'
        : src ? `${src.count.toLocaleString()} blocks, ${src.clip.sx}×${src.clip.sy}×${src.clip.sz}.` : 'Loading the library item…';
    const where = this.q('fill', '.place-where');
    if (src && sel) {
      const pl = this.placement()!;
      const fit = pl.clip.sx === sel.sx && pl.clip.sy === sel.sy && pl.clip.sz === sel.sz;
      const a = anchorOf(sel, this.facing);
      where.textContent = `Starts at the selection's yellow corner (${a.x}, ${a.y}, ${a.z}), filling ${pl.clip.sx}×${pl.clip.sy}×${pl.clip.sz}`
        + (fit ? ', the same size as the selection.' : ` (the selection is ${sel.sx}×${sel.sy}×${sel.sz}). Click a block to change where.`);
    } else where.textContent = '';
    where.hidden = !where.textContent;
    this.q('fill', '.place-ctl').hidden = !(sel && src);
    for (const b of this.panels.fill.body.querySelectorAll<HTMLButtonElement>('[data-flip]')) b.classList.toggle('on', this.flip[b.dataset.flip as 'px']);
    const preview = this.q<HTMLButtonElement>('fill', '[data-act="preview"]');
    preview.classList.toggle('on', this.paste.preview);
    preview.setAttribute('aria-pressed', String(this.paste.preview));
    preview.disabled = !(src && sel);
    this.q<HTMLButtonElement>('fill', '[data-act="paste-place"]').disabled = !(src && sel) || editor.busy;
  }
}
