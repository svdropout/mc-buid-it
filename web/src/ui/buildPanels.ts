// The editing panels in the Build tab: Select, Transform and Fill, plus the Undo / Redo /
// Save to world buttons in the top bar.
//
// Select is one box, placed and sized the way the mod does it (see build/box.ts): a right-click puts
// its corner, the anchor, in front of that block, and it grows away from you. It also has
// Copy, Cut, Clear and Paste. Transform and Fill need a selection. Fill fills it (Block, Land, AI)
// or places a library item. What's pasted or placed starts at the anchor. While the Build tab is shown, clicks
// in the 3D view place the box and the mod's shortcuts work.

import { designerStatus, requestDesign } from '../build/ai';
import { imageUrl, loadReferenceImage, type ReferenceImage } from '../build/refImage';
import { account } from '../cloud/account';
import { encodeMask, renderPlan, type SavedPlan } from '../library/plan';
import { AI_EFFORTS, type AiEffort, DEFAULT_TOKENS, maxCost, TOKEN_LIMITS, DESIGN_LIMITS, IMAGE_LIMITS, MAX_EXISTING, designChanges, type DesignRequest } from '../build/design';
import { describeExisting } from '../build/existing';
import { LAND_LABELS, LandKind, REPLACE_LABELS, Replace, bboxPositions, edgePositions, fillBlock, fillLand, groundAround, guessLand } from '../build/fill';
import { hillSurface } from '../build/hills';
import { Clip, countBlocks, Editor, Transform, transformBox, transformClip } from '../build/editor';
import { anchorOf, boxFromAnchor, facingFromYaw, ahead, toLeft, placeAtAnchor, relDims, type Box, type Facing, type Point } from '../build/box';
import { clipGeometry } from '../build/ghost';
import { Selection, Shape, selectionFromShapes, selectionPositions } from '../build/shapes';
import { cropClip, type Library, type LibraryMeta } from '../library/library';
import type { CameraState, Viewer } from '../render/viewer';
import type { WorkerPool } from '../worker/pool';
import { displayName } from '../world/blocks';
import { AIR, stateName } from '../world/state';
import { isKnownBlock, labelOf, readFillBlock, shortId, tidyState } from '../world/blockList';
import { DIM_LABEL, type BlockPick, type Dimension } from '../world/types';
import { blockTypeahead } from './blockTypeahead';
import { ICONS } from './icons';
import { Panel } from './panel';

type PanelId = 'select' | 'transform' | 'fill';
type FillKind = 'block' | 'land' | 'opus' | 'library';
/** What a placement comes from: Select → Paste, or Fill → Library. */
type PlaceFrom = 'paste' | 'library';
/** How it's placed. Each keeps its own. */
interface PlaceOptions { turns: number; flipX: boolean; flipZ: boolean; skipAir: boolean; preview: boolean }

/** A box, which way you faced when you placed it, and its dimension. */
export interface PlacedBox { box: Box; facing: Facing; dim: Dimension }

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
  /** The world's seed: hills depend on it. */
  seed: () => string | undefined;
  /** Flies back to the selection (numpad 0). */
  flyBack: () => void;
  /** Shows a short message over the 3D view, for what the shortcuts do. */
  toast: (text: string) => void;
}

/** Largest selection (in blocks) that can be saved to the library. */
const MAX_LIBRARY_BLOCKS = 2_000_000;
/** Largest bounding box (in blocks) a fill reads at once. */
const MAX_FILL_VOLUME = 4_000_000;
/** Bigger than this, a placement is shown as a box instead of block by block. */
const MAX_GHOST_BLOCKS = 100_000;

const PRESETS: Record<string, string> = {
  house: 'A cozy two-room wooden house with a stone foundation, a pitched roof, windows on every side, a porch, and a furnished interior.',
  tower: 'A tall stone watchtower with a spiral staircase inside, arrow-slit windows, a lookout platform with crenellations at the top, and a lantern-lit entrance.',
  cave: 'A natural cave carved into the rock: winding passages opening into a large chamber, dripstone hanging from the ceiling, a small underground pool, glow lichen and moss, and a few exposed ore veins.',
  garden: 'A walled flower garden with winding gravel paths, flower beds, a small pond with lily pads, hedges, benches and lanterns.',
};

const REPLACE_SHORT: Record<Replace, string> = { all: 'Everything', empty: 'Only empty space', solid: 'Only solid blocks' };
const ROTATIONS = '<option value="0">0°</option><option value="90">90° ↻</option><option value="180">180°</option><option value="270">90° ↺</option>';
const NEEDS_SELECTION = 'Select a region first (right-click a block in the world).';
/** Size of a new selection box (width, height, depth) and the longest side allowed. */
const DEFAULT_SIZE: [number, number, number] = [9, 7, 9];
const MAX_SIDE = 512;

const MAC = /Mac|iP(hone|ad|od)/.test(navigator.platform);
/** A shortcut's name, e.g. Cmd+C or Ctrl+C. */
const keyName = (key: string) => `${MAC ? 'Cmd' : 'Ctrl'}+${key}`;
/** Numpad sizing: which size (0 width, 1 height, 2 depth) and which way. */
const SIZE_KEYS: Record<string, [0 | 1 | 2, 1 | -1]> = {
  Numpad7: [0, 1], Numpad4: [0, -1], Numpad8: [1, 1], Numpad5: [1, -1], Numpad9: [2, 1], Numpad6: [2, -1],
};

const plainBox = ({ x, y, z, sx, sy, sz }: Box): Box => ({ x, y, z, sx, sy, sz });
const sameBox = (a: Box, b: Box) => (['x', 'y', 'z', 'sx', 'sy', 'sz'] as const).every((k) => a[k] === b[k]);
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const xyzInputs = (prefix: string, label: string, keys = ['x', 'y', 'z'], value = '') => `
  <div class="xyzrow"><span class="lbl">${label}</span>
    ${keys.map((k) => `<label>${k.at(-1)!.toUpperCase()}<input type="number" name="${prefix}${k}" value="${value}" /></label>`).join('')}
  </div>`;

/** Rotate, flip and "don't change empty space" for something being placed. */
const placeControls = (from: PlaceFrom) => `
  <div class="place-ctl" data-place="${from}">
    <div class="row">
      <span class="lbl">Rotate by</span>
      <select name="turns" class="rot" aria-label="Rotate by">${ROTATIONS}</select>
      <button class="icon-btn" data-place-flip="flipX" title="Flip east–west">${ICONS.flipH}</button>
      <button class="icon-btn" data-place-flip="flipZ" title="Flip north–south">${ICONS.flipV}</button>
    </div>
    <label class="cbx"><input type="checkbox" name="skipAir" checked /> Don’t change empty space</label>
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
  /** The dimension the box is in, and the box itself while you're in another one. */
  private boxDim: Dimension = 'overworld';
  private away: PlacedBox | null = null;
  /** Numpad keys move the box (true) or change its size (false); numpad 1 switches. */
  private keysMove = false;

  // Transform
  private flip = { tx: false, tz: false };

  /** The field being typed in, until a shortcut is used. */
  private typedIn: HTMLInputElement | null = null;

  // Placing, at the selection's corner: Select → Paste, and Fill → Library (`libId` is the item
  // chosen there).
  private place: Record<PlaceFrom, PlaceOptions> = {
    paste: { turns: 0, flipX: false, flipZ: false, skipAir: true, preview: true },
    library: { turns: 0, flipX: false, flipZ: false, skipAir: true, preview: true },
  };
  private libId = '';
  /** The preview's blocks, kept while only its place changes. */
  private ghost: { clip: Clip; options: string; geometry: ReturnType<typeof clipGeometry> } | null = null;
  private libClip: { id: string; clip: Clip } | null = null;
  private srcOptions = '';
  /** The clipboard's block count, counted once per copy. */
  private counted: { clip: Clip; n: number } | null = null;

  // Fill
  private fillKind: FillKind = 'block';
  private ai = { busy: false, abort: null as AbortController | null, lastLabel: '', lastModify: false, modify: false, model: '', images: [] as ReferenceImage[] };

  /** The AI settings, remembered in this browser. */
  private aiEffort: AiEffort = AI_EFFORTS.find((e) => e === localStorage.getItem('mcb-ai-thinking')) ?? 'medium';
  private aiTokens = TOKEN_LIMITS.find((n) => String(n) === localStorage.getItem('mcb-ai-tokens')) ?? DEFAULT_TOKENS;

  private messages: Partial<Record<PanelId, string>> = {};
  /** False while the Build tab is hidden or the sidebar is collapsed: clicks then show block info. */
  private shown = true;
  /** Called when the selection, the clipboard or what's possible may have changed. */
  onState?: () => void;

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
      if (this.libId && !deps.library.get(this.libId)) this.libId = '';
      if (this.fillKind === 'library') this.loadLibraryClip();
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

  /** Handles a right-click on a block in the 3D view; false if no panel wants it. */
  handleClick(p: BlockPick | null): boolean {
    if (!this.clickMode) return false;
    if (p) this.placeCorner({ x: p.x + p.face[0], y: p.y + p.face[1], z: p.z + p.face[2] });
    return true;
  }

  /** Handles Alt+right-click in the 3D view: the corner goes on that block of air. */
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
    this.libId = id;
    this.loadLibraryClip();
    this.messages.fill = '';
    // Fill opens once there's a selection; without one, Select asks for it first.
    this.panels.fill.setOpen(true);
    if (!this.selection) {
      const name = this.deps.library.get(id)?.name ?? 'the item';
      this.messages.select = `Right-click a block in the world where "${name}" should go: it starts at the selection's yellow corner, from Fill → Library.`;
      this.panels.select.setOpen(true);
    }
    (this.selection ? this.panels.fill : this.panels.select).el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    this.refresh();
  }

  /** Makes this the block for Fill → Block, and opens it (from the Blocks tab). */
  useForFill(name: string): void {
    this.input('fill', 'f-block').value = shortId(name);
    this.setFillKind('block');
    const text = `Fill → Block will use ${labelOf(name)}.`;
    this.messages.fill = text;
    this.panels.fill.setOpen(true);
    if (!this.selection) { // Fill opens once there's a selection
      this.messages.select = `${text} Right-click a block in the world to select where.`;
      this.panels.select.setOpen(true);
    }
    (this.selection ? this.panels.fill : this.panels.select).el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    this.refresh();
  }

  /** The selection box, also when it's in another dimension. */
  get placed(): PlacedBox | null {
    const s = this.activeShape();
    return s ? { box: plainBox(s), facing: this.facing, dim: this.boxDim } : this.away;
  }

  /**
   * Call after switching dimension. The selection stays in its own: it's out of the way, and
   * can't be edited, until you're back or select something else.
   */
  dimensionChanged(): void {
    const kept = this.placed;
    this.reset();
    if (kept?.dim === this.deps.dim()) {
      this.facing = kept.facing;
      this.setBox(kept.box);
    } else {
      this.away = kept;
      this.refresh();
    }
  }

  /** What can be saved to the library now: sizes to show, or empty for nothing. */
  get savable(): { selection: string; clipboard: string } {
    const s = this.activeShape(), c = this.deps.editor.clipboard;
    const size = (b: { sx: number; sy: number; sz: number }) => `${b.sx} × ${b.sy} × ${b.sz}`;
    return { selection: s ? size(s) : '', clipboard: c ? size(c) : '' };
  }

  /** Saves the selection or the clipboard (as it was copied) to the library, without the air around it. */
  async saveToLibrary(from: 'selection' | 'clipboard', name: string): Promise<LibraryMeta> {
    const { editor, library } = this.deps;
    if (editor.busy) throw new Error('Still working on the last edit. Try again in a moment.');
    if (this.selTimer) this.updateSelection();
    const sel = this.selection, dim = this.deps.dim();
    const size = from === 'selection' ? sel?.count : editor.clipboard?.blocks.idx.length;
    if (!size) throw new Error(from === 'selection' ? 'Select a region first.' : 'The clipboard is empty: Copy or Cut in Select first.');
    if (size > MAX_LIBRARY_BLOCKS) throw new Error(`That ${from} is too big for the library (${size.toLocaleString()} blocks; the limit is ${MAX_LIBRARY_BLOCKS.toLocaleString()}).`);
    const { clip, offset: o, count } = cropClip(from === 'selection' ? await editor.readClip(dim, sel!) : editor.clipboard!, from);
    return library.add(name, clip, count, from === 'selection'
      ? { world: this.deps.worldName(), dim, x: sel!.x + o.x, y: sel!.y + o.y, z: sel!.z + o.z } : undefined);
  }

  /** Clears the selection and previews (the world changed). */
  reset(): void {
    clearTimeout(this.selTimer);
    this.selTimer = 0;
    this.shapes = [];
    this.away = null;
    this.selection = null;
    this.ai.abort?.abort();
    this.messages = {};
    this.deps.viewer.setSelectionBox(null, this.facing);
    this.updateGhost();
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
    if (plain && e.code === 'Numpad0') { // on every tab, to get back after wandering off
      if (!e.repeat) this.deps.flyBack();
      return true;
    }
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
      if (!this.placed) return;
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

  /** Makes a box the selection. (`dim`: where an edit that took a while was made.) */
  private setBox(b: Box, dim = this.deps.dim()): void {
    if (dim !== this.deps.dim()) { // you've left since
      if (this.away?.dim === dim) this.away.box = plainBox(b);
      return;
    }
    this.away = null;
    this.boxDim = dim;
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

  // ---- placing (Select → Paste, Fill → Library) -------------------------------------------

  /** The library item the Library pane uses: the one chosen, else the first. */
  private libraryChoice(): string {
    return this.libId || this.deps.library.items[0]?.id || '';
  }

  /** What would be placed, untransformed (null with an empty clipboard, or while a library item loads). */
  private source(from: PlaceFrom): { clip: Clip; name: string } | null {
    if (from === 'paste') {
      const clip = this.deps.editor.clipboard;
      return clip && { clip, name: 'Clipboard' };
    }
    const item = this.deps.library.get(this.libraryChoice());
    return item && this.libClip?.id === item.id ? { clip: this.libClip.clip, name: item.name } : null;
  }

  /** Where it goes: from the selection's anchor, growing the same way. */
  private placement(from: PlaceFrom): Box | null {
    const src = this.source(from), sel = this.selection;
    if (!src || !sel) return null;
    const { sx, sy, sz } = src.clip, turned = this.place[from].turns % 2 === 1;
    return placeAtAnchor(sel, this.facing, turned ? sz : sx, sy, turned ? sx : sz);
  }

  /** The clip rotated and flipped as set. */
  private placedClip(from: PlaceFrom): Clip {
    const o = this.place[from];
    return transformClip(this.source(from)!.clip, o.turns, o.flipX, o.flipZ);
  }

  private loadLibraryClip(): void {
    const id = this.libraryChoice();
    this.updateGhost();
    if (!id || this.libClip?.id === id) return;
    this.deps.library.clip(id).then((clip) => {
      if (id !== this.libraryChoice()) return;
      this.libClip = { id, clip };
      this.updateGhost();
      this.refresh();
    }, (err) => { this.messages.fill = (err as Error).message; this.refresh(); });
  }

  /** Shows what Paste, Library and Transform would do, in the world. */
  private updateGhost(): void {
    const { viewer } = this.deps;
    const from: PlaceFrom | null = !this.shown ? null
      : this.panels.fill.open && this.fillKind === 'library' ? 'library' : this.panels.select.open ? 'paste' : null;
    let at = from && this.place[from].preview ? this.placement(from) : null;
    // Just copied: it would only cover the blocks it came from.
    if (at && from === 'paste' && sameBox(at, this.selection!)) at = null;
    viewer.setPlanBox('place', at);
    let geometry = null;
    if (at && from) {
      const { clip } = this.source(from)!, o = this.place[from];
      if (clip.blocks.idx.length <= MAX_GHOST_BLOCKS) {
        const options = `${o.turns} ${o.flipX} ${o.flipZ} ${o.skipAir}`;
        if (this.ghost?.clip !== clip || this.ghost.options !== options) {
          this.ghost = { clip, options, geometry: clipGeometry(this.placedClip(from), 0, 0, 0, o.skipAir) };
        }
        geometry = this.ghost.geometry;
      }
    }
    viewer.setGhostGeometry(geometry, at ?? undefined);
    const sel = this.selection;
    const to = this.shown && this.panels.transform.open && sel ? transformBox(sel, this.readTransform()) : null;
    viewer.setPlanBox('transform', to && !sameBox(to, sel!) ? to : null);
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

  /** Copies the selection; says what it copied. */
  private async copySelection(sel: Selection, dim: Dimension): Promise<string> {
    const clip = await this.deps.editor.copy(dim, sel);
    return `Copied ${countBlocks(clip.blocks).toLocaleString()} blocks.`;
  }

  private async act(panel: PanelId, act: string): Promise<void> {
    const { editor } = this.deps;
    if (this.selTimer) this.updateSelection(); // just moved or resized
    const dim = this.deps.dim();
    const sel = this.selection;
    switch (act) {
      case 'deselect':
        this.shapes = [];
        this.away = null;
        this.selectionChanged();
        break;
      case 'transform':
        if (sel) await this.run(panel, 'Transforming', async () => {
          const t = this.readTransform();
          const dup = this.input('transform', 't-dup').checked;
          if (!t.dx && !t.dy && !t.dz && !t.turns && !t.flipX && !t.flipZ) throw new Error('Set a move, rotation or flip first.');
          await editor.transform(dim, sel, t, this.input('transform', 't-air').checked, dup);
          // The selection follows the blocks (for a duplicate, it moves to the copy).
          this.setBox(transformBox(sel, t), dim);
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
          await editor.remove(dim, sel, 'Cut');
          this.messages.select = `${msg.replace('Copied', 'Cut')} ${keyName('V')} pastes them.`;
        });
        break;
      case 'remove':
        if (sel) await this.run(panel, 'Clearing', async () => { await editor.remove(dim, sel); });
        break;
      case 'paste': await this.placeBlocks('paste', 'select'); break;
      case 'paste-place': await this.placeBlocks('library', 'fill'); break;
      case 'preview-paste': case 'preview-library': {
        const o = this.place[act.slice(8) as PlaceFrom];
        o.preview = !o.preview;
        this.updateGhost();
        break;
      }
      case 'preset-house': case 'preset-tower': case 'preset-cave': case 'preset-garden':
        this.input('fill', 'ai-prompt').value = PRESETS[act.slice(7)];
        break;
      case 'fill':
        if (this.fillKind === 'opus') { await this.designAndBuild(false); break; }
        if (sel) await this.run(panel, 'Filling', async () => {
          this.checkFillSize(sel);
          let done, what;
          if (this.fillKind === 'block') {
            const { state, warning } = readFillBlock(this.input('fill', 'f-block').value, this.deps.blockNames());
            const replace = this.input('fill', 'f-replace').value as Replace;
            const existing = replace === 'all' ? null : await this.deps.pool.read(dim, bboxPositions(sel));
            what = labelOf(stateName(state));
            done = await editor.apply(dim, `Fill with ${what}`, fillBlock(sel, state, replace, existing));
            this.messages.fill = warning;
          } else {
            const hills = this.input('fill', 'f-land-shape').value === 'hills';
            // The ground from 4 blocks around the selection.
            const w = sel.sx + 8, d = sel.sz + 8, fromY = sel.y + sel.sy + 48;
            const around = await this.deps.pool.surface(dim, sel.x - 4, sel.z - 4, w, d, fromY);
            let kind = this.input('fill', 'f-land').value as LandKind;
            if (kind === 'auto') {
              kind = guessLand(around.names.filter((_, i) => {
                const x = (i % w) - 4, z = Math.floor(i / w) - 4;
                return x < 0 || z < 0 || x >= sel.sx || z >= sel.sz;
              }), dim);
            }
            let heights;
            if (hills) {
              // Nothing found right at the start: that part of the world isn't there.
              const loaded = (x: number, z: number) => {
                const i = (z - sel.z + 4) * w + (x - sel.x + 4);
                return around.heights[i] !== fromY || around.names[i] !== AIR;
              };
              heights = hillSurface(this.deps.seed() ?? '0', sel, groundAround(sel, await this.deps.pool.read(dim, edgePositions(sel)), loaded));
            }
            const existing = await this.deps.pool.read(dim, bboxPositions(sel, 1));
            const cs = fillLand(sel, kind, this.input('fill', 'f-land-replace').value as Replace, existing, dim, heights);
            what = `${hills ? 'hills' : 'land'} (${LAND_LABELS[kind].toLowerCase()})`;
            done = await editor.apply(dim, `Fill with ${what}`, cs);
            this.messages.fill = '';
          }
          const n = done ? done.after.idx.length : 0;
          this.messages.fill = [n ? `Filled ${n.toLocaleString()} block${n === 1 ? '' : 's'} with ${what}.` : 'Nothing changed: no blocks in the selection needed filling.',
            this.messages.fill].filter(Boolean).join(' ');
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

  /** Places the clipboard or the library item at the selection's corner; the selection then covers it. */
  private async placeBlocks(from: PlaceFrom, panel: PanelId): Promise<void> {
    if (!this.placement(from)) return;
    await this.run(panel, 'Placing', async () => {
      const src = this.source(from)!, to = this.placement(from)!, n = countBlocks(src.clip.blocks);
      const { skipAir } = this.place[from], dim = this.deps.dim();
      if (!n && skipAir) throw new Error('Nothing to place: it\'s only air.');
      await this.deps.editor.paste(dim, this.placedClip(from), to.x, to.y, to.z, skipAir, from === 'paste' ? 'Paste' : `Place ${src.name}`);
      this.setBox(to, dim);
      this.messages[panel] = `${from === 'paste' ? 'Pasted' : `Placed "${src.name}":`} ${n.toLocaleString()} blocks at the selection's corner. The selection now covers them.`;
    });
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
    const modify = retry ? this.ai.lastModify : this.ai.modify;
    const dim = this.deps.dim();
    this.messages.fill = '';
    this.ai.busy = true;
    this.ai.abort = new AbortController();
    this.refresh();
    try {
      if (retry && editor.undoLabel === this.ai.lastLabel) await editor.undo();
      status.textContent = 'Looking at the selection…';
      let existing: string | null = null;
      if (modify) {
        existing = describeExisting(w, h, d, await pool.read(dim, bboxPositions(sel)), MAX_EXISTING);
        if (!existing) throw new Error('There\'s nothing in the selection to update. Turn off "Update existing blocks" to build something new.');
      }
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
        effort: this.aiEffort, maxTokens: this.aiTokens,
        ...(this.ai.images.length ? { images: this.ai.images.map((i) => i.send) } : {}),
        ...(existing ? { existing } : {}),
      };
      const { design: made, usage, quota } = await requestDesign(req, (e) => {
        status.textContent = e.phase === 'thinking'
          ? `Opus is designing… ${e.seconds}s`
          : `Writing the build plan… ${e.chars.toLocaleString()} characters, ${e.seconds}s`;
      }, this.ai.abort.signal);
      status.textContent = 'Placing blocks…';
      // Leave out blocks Minecraft doesn't have: it would turn them into air.
      const world = new Set(this.deps.blockNames()), unknown = new Set<string>();
      const operations = made.operations.flatMap((op) => {
        const name = stateName(op.block);
        if (op.kind !== 'clear' && !isKnownBlock(name) && !world.has(name)) { unknown.add(shortId(name)); return []; }
        return [{ ...op, block: tidyState(op.block) }];
      });
      if (!operations.length) throw new Error('AI returned an empty design. Try again or reword the request.');
      const design = { ...made, operations };
      const keep = (x: number, y: number, z: number) =>
        x >= 0 && y >= 0 && z >= 0 && x < sel.sx && y < sel.sy && z < sel.sz && sel.mask[(y * sel.sz + z) * sel.sx + x] === 1;
      const cs = designChanges(design, sel.x, sel.y, sel.z, keep);
      const label = `AI: ${design.title}`;
      const done = await editor.apply(dim, label, cs);
      if (!done) throw new Error('AI didn\'t change anything. Try rewording the request.');
      this.ai.lastLabel = label;
      this.ai.lastModify = modify;
      // Every design is kept in the library: a new one with what was asked for and the plan Opus
      // wrote. A change is only part of the build, so for that the whole selection is kept.
      let saved = '';
      try {
        const source = { world: this.deps.worldName(), dim, x: sel.x, y: sel.y, z: sel.z };
        const keepPlan = async () => {
          const plan: SavedPlan = {
            version: 1, prompt, model: this.ai.model, created: Date.now(),
            w, d, h, mask: encodeMask(sel.mask), design,
            ...(this.ai.images.length ? { images: this.ai.images.map((i) => i.keep) } : {}),
          };
          const { clip, count } = renderPlan(plan);
          return this.deps.library.add(design.title, clip, count, source, plan);
        };
        const keepBuild = async () => {
          const { clip, offset: o, count } = cropClip(await editor.readClip(dim, sel));
          return this.deps.library.add(design.title, clip, count, { ...source, x: sel.x + o.x, y: sel.y + o.y, z: sel.z + o.z });
        };
        const item = await (modify ? keepBuild() : keepPlan());
        saved = ` · saved to the library as "${esc(item.name)}"`;
      } catch (err) {
        console.error('Could not save the design to the library', err);
        saved = ` · <span class="bad">couldn't save it to the library: ${esc((err as Error).message)}</span>`;
      }
      status.innerHTML = `<b>${esc(design.title)}</b> — ${esc(design.description)}<br><span class="muted">${design.operations.length} operations, ${done.after.idx.length.toLocaleString()} blocks · ${usage.input.toLocaleString()} in / ${usage.output.toLocaleString()} out tokens${quota ? ` · ${quota.limit - quota.used} of ${quota.limit} designs left today` : ''}${saved}${unknown.size ? ` · skipped ${unknown.size} block type${unknown.size === 1 ? '' : 's'} Minecraft 1.21.1 doesn't have (${esc([...unknown][0])}${unknown.size > 1 ? '…' : ''})` : ''}</span>`;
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
        <button class="primary" data-act="cut" title="Copy the selected blocks, then clear them (${keyName('X')})">Cut</button>
        <button class="danger" data-act="remove" title="Remove the selected blocks (Delete)">Clear</button>
      </div>
      <hr class="rule" />
      <div class="cap clip-info"></div>
      ${placeControls('paste')}
      <div class="row">
        <button class="primary" data-act="paste" title="Place the clipboard at the selection's yellow corner (${keyName('V')})">Paste</button>
        <span class="spacer"></span>
        <button data-act="preview-paste" title="Show or hide the preview of the blocks in the world">Preview</button>
      </div>
      <div class="pmsg"></div>`;
  }

  private transformTemplate(): string {
    return `
      <label class="cbx"><input type="checkbox" name="t-dup" /> Duplicate</label>
      <label class="cbx"><input type="checkbox" name="t-air" /> Don’t change empty space</label>
      ${xyzInputs('t-', 'Move by', ['dx', 'dy', 'dz'], '0')}
      <div class="row">
        <span class="lbl">Rotate by</span>
        <select name="t-rot" class="rot">${ROTATIONS}</select>
        <button class="icon-btn" data-flip="tx" title="Flip east–west">${ICONS.flipH}</button>
        <button class="icon-btn" data-flip="tz" title="Flip north–south">${ICONS.flipV}</button>
      </div>
      <div class="cap">Turns around the selection's center. The blue box shows where the blocks go.</div>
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
        <button data-fill="block">Block</button><button data-fill="land">Land</button><button data-fill="opus">AI</button><button data-fill="library">Library</button>
      </div>
      <div class="fill-pane" data-pane="block">
        <div class="block-pick"><input class="text" name="f-block" aria-label="Block" placeholder="Block, e.g. stone, oak_planks, glass" autocomplete="off" spellcheck="false" /></div>
        <div class="row"><span class="lbl">Replace</span><select name="f-replace" title="${esc(REPLACE_LABELS.empty)}">${opts(REPLACE_SHORT)}</select></div>
      </div>
      <div class="fill-pane" data-pane="land" hidden>
        <div class="row"><span class="lbl">Land</span><select name="f-land">${opts(LAND_LABELS)}</select></div>
        <div class="row"><span class="lbl">Shape</span><select name="f-land-shape"><option value="hills">Hills</option><option value="flat">Flat</option></select></div>
        <div class="row"><span class="lbl">Replace</span><select name="f-land-replace">${opts(REPLACE_SHORT, 'empty')}</select></div>
        <div class="cap land-info"></div>
      </div>
      <div class="fill-pane" data-pane="opus" hidden>
        <div class="ai-key note" hidden></div>
        <textarea class="text" name="ai-prompt" rows="3" placeholder="What should AI make in the selection?"></textarea>
        <label class="cbx" title="On: AI sees the blocks in the selection and changes only what you ask for. Off: AI designs something new there."><input type="checkbox" name="ai-modify" /> Update existing blocks</label>
        <div class="ai-ref" title="Optional: up to ${IMAGE_LIMITS.maxImages} photos, sketches or screenshots for Opus to take inspiration from. You can also drop pictures here. Refer to them by number in your request, e.g. &quot;the roof from 2&quot;.">
          <div class="ai-ref-list"></div>
          <label class="file-btn ai-ref-pick">Add reference images…<input type="file" name="ai-image" accept=".jpg,.jpeg,.png,image/jpeg,image/png" multiple hidden /></label>
          <span class="ai-ref-hint muted">JPG or PNG, up to ${IMAGE_LIMITS.maxImages}</span>
        </div>
        <div class="row ai-presets">
          <button data-act="preset-house">House</button>
          <button data-act="preset-tower">Tower</button>
          <button data-act="preset-cave">Cave</button>
          <button data-act="preset-garden">Garden</button>
        </div>
        <div class="row" title="How much AI thinks before it writes a design. High can give better designs, but takes longer, costs more, and is likelier to reach the token or 14-minute limit.">
          <span class="lbl">Thinking</span><select name="ai-effort"><option value="medium">Medium</option><option value="high">High</option></select>
        </div>
        <div class="row" title="The most AI may think and write for one design. A design that reaches the limit fails and still counts. Big, detailed areas need 128,000.">
          <span class="lbl">Token limit</span><select name="ai-tokens">${TOKEN_LIMITS.map((n) => `<option value="${n}">${n.toLocaleString('en-US')} (up to ${maxCost(n)})</option>`).join('')}</select>
        </div>
        <div class="ai-status cap"></div>
      </div>
      <div class="fill-pane" data-pane="library" hidden>
        <div class="row"><span class="lbl">Item</span><select name="p-lib"></select></div>
        <div class="cap lib-info"></div>
      </div>
      <div class="place-area" hidden>
        <div class="cap place-where"></div>
        ${placeControls('library')}
      </div>
      <div class="cap need-sel">${NEEDS_SELECTION}</div>
      <div class="row">
        <button data-act="ai-retry">Try another design</button>
        <button data-act="ai-cancel">Cancel</button>
        <button data-act="preview-library" title="Show or hide the preview of the blocks in the world">Preview</button>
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
        this.refresh();
      } else if (t.dataset.placeFlip) {
        const o = this.placeOptions(t)!, k = t.dataset.placeFlip as 'flipX' | 'flipZ';
        o[k] = !o[k];
        this.updateGhost();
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
      blockTypeahead(this.input('fill', 'f-block'), this.deps.blockNames);
    }
  }

  /** The placing options a control inside placeControls() belongs to. */
  private placeOptions(el: HTMLElement): PlaceOptions | undefined {
    const from = el.closest<HTMLElement>('[data-place]')?.dataset.place as PlaceFrom | undefined;
    return from && this.place[from];
  }

  private setFillKind(kind: FillKind): void {
    this.fillKind = kind;
    this.messages.fill = '';
    if (kind === 'library') this.loadLibraryClip();
    else this.updateGhost();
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
    } else if (name === 'ai-modify') this.ai.modify = el.checked;
    else if (name === 'ai-effort') { this.aiEffort = el.value as AiEffort; localStorage.setItem('mcb-ai-thinking', el.value); }
    else if (name === 'ai-tokens') { this.aiTokens = Number(el.value); localStorage.setItem('mcb-ai-tokens', el.value); }
    else if (name === 'f-land-shape') { /* refresh() describes it */ }
    else if (name.startsWith('t-')) this.updateGhost();
    else if (name === 'p-lib') { this.libId = el.value; this.loadLibraryClip(); }
    else if (this.placeOptions(el)) {
      const o = this.placeOptions(el)!;
      if (name === 'turns') o.turns = Number(el.value) / 90;
      else o.skipAir = el.checked;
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
    const opus = this.fillKind === 'opus', placing = this.fillKind === 'library';
    const fillBtn = this.q<HTMLButtonElement>('fill', '[data-act="fill"]');
    fillBtn.hidden = placing;
    fillBtn.disabled = !sel || busy || (opus && this.ai.busy);
    this.q('fill', '.need-sel').hidden = true; // Fill is disabled without a selection
    this.q<HTMLButtonElement>('fill', '[data-act="ai-retry"]').hidden = !opus || this.ai.busy || editor.undoLabel !== this.ai.lastLabel || !this.ai.lastLabel;
    this.q<HTMLButtonElement>('fill', '[data-act="ai-cancel"]').hidden = !opus || !this.ai.busy;

    this.q('fill', '.land-info').textContent = this.input('fill', 'f-land-shape').value === 'hills'
      ? 'Makes rolling hills that join the ground around the selection: grass (or sand, snow…) on top, dirt, then stone.'
      : 'Fills the whole selection with ground: grass (or sand, snow…) where it meets open air, dirt, then stone.';
    this.input('fill', 'ai-effort').value = this.aiEffort;
    this.input('fill', 'ai-tokens').value = String(this.aiTokens);
    this.q('fill', '.ai-presets').hidden = this.ai.modify; // they're for something new
    this.input('fill', 'ai-prompt').placeholder = this.ai.modify ? 'What should AI change? E.g. add a second floor with a balcony' : 'What should AI make in the selection?';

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
    this.onState?.();
  }

  private refreshSelect(sel: Selection | null): void {
    const s = this.activeShape();
    const shown = s && { ...s, ...anchorOf(s, this.facing) };
    for (const k of ['x', 'y', 'z', 'sx', 'sy', 'sz'] as const) this.setValue('select', `s-${k}`, shown ? shown[k] : '');
    this.q('select', '.sel-hint').textContent = this.away
      ? `Your selection is in ${DIM_LABEL[this.away.dim] === 'The End' ? 'The End' : `the ${DIM_LABEL[this.away.dim]}`}. Numpad 0, or Places → Your selection, flies back to it. Right-click a block to select here instead.`
      : `Right-click a block to put the ${s ? 'yellow' : 'selection\'s'} corner on it, or Alt+right-click to put it in the air. Drag to look around. The box grows away from you.`;
    this.q('select', '.sel-keys').textContent = this.keysMove
      ? 'Numpad 7/4, 8/5, 9/6 move the corner (Shift: 5 blocks). Numpad 1 switches to sizing.'
      : 'Numpad 7/4 width, 8/5 height, 9/6 depth (Shift: 5 blocks). Numpad 1 switches to moving the corner.';
    this.q('select', '.sel-summary').textContent = sel
      ? `${sel.count.toLocaleString()} blocks`
      : s ? 'Nothing selected.' : 'Nothing selected yet.';
    this.q<HTMLButtonElement>('select', '[data-act="deselect"]').disabled = !this.placed;
  }

  private refreshPlace(): void {
    const { editor } = this.deps;
    const sel = this.selection;
    for (const [from, panel] of [['paste', 'select'], ['library', 'fill']] as const) {
      const o = this.place[from], ready = !!(sel && this.source(from));
      const ctl = this.q(panel, `[data-place="${from}"]`);
      for (const b of ctl.querySelectorAll<HTMLButtonElement>('[data-place-flip]')) b.classList.toggle('on', o[b.dataset.placeFlip as 'flipX']);
      const preview = this.q<HTMLButtonElement>(panel, `[data-act="preview-${from}"]`);
      preview.classList.toggle('on', o.preview);
      preview.setAttribute('aria-pressed', String(o.preview));
      preview.disabled = !ready;
      this.q<HTMLButtonElement>(panel, `[data-act="${from === 'paste' ? 'paste' : 'paste-place'}"]`).disabled = !ready || editor.busy;
    }

    // Paste.
    const clip = editor.clipboard;
    if (clip !== this.counted?.clip) this.counted = clip && { clip, n: countBlocks(clip.blocks) };
    this.q('select', '.clip-info').textContent = clip
      ? `Clipboard: ${clip.sx} × ${clip.sy} × ${clip.sz} · ${this.counted!.n.toLocaleString()} blocks. Paste puts it at the yellow corner.`
      : 'The clipboard is empty: Copy or Cut first.';

    // Library.
    const placing = this.fillKind === 'library';
    this.q('fill', '.place-area').hidden = !placing;
    this.q('fill', '[data-act="preview-library"]').hidden = !placing;
    this.q('fill', '[data-act="paste-place"]').hidden = !placing;
    if (!placing) return;
    const lib = this.deps.library.items;
    const options = lib.length
      ? lib.map((it) => `<option value="${it.id}">${esc(it.name)} · ${it.sx}×${it.sy}×${it.sz}</option>`).join('')
      : '<option value="">Your library is empty</option>';
    const libSel = this.q<HTMLSelectElement>('fill', '[name="p-lib"]');
    if (options !== this.srcOptions) { libSel.innerHTML = options; this.srcOptions = options; }
    libSel.disabled = !lib.length;
    if (libSel.value !== this.libraryChoice()) libSel.value = this.libraryChoice();
    const item = this.deps.library.get(this.libraryChoice());
    this.q('fill', '.lib-info').textContent = !item ? 'Save builds in the Library tab, or make one with AI.'
      : this.source('library') ? `${item.count.toLocaleString()} blocks, ${item.sx}×${item.sy}×${item.sz}.` : 'Loading the library item…';
    const where = this.q('fill', '.place-where'), to = this.placement('library');
    if (to && sel) {
      const fit = to.sx === sel.sx && to.sy === sel.sy && to.sz === sel.sz;
      const a = anchorOf(sel, this.facing);
      where.textContent = `Starts at the selection's yellow corner (${a.x}, ${a.y}, ${a.z}), filling ${to.sx}×${to.sy}×${to.sz}`
        + (fit ? ', the same size as the selection.' : ` (the selection is ${sel.sx}×${sel.sy}×${sel.sz}). Right-click a block to change where.`);
    } else where.textContent = '';
    where.hidden = !where.textContent;
    this.q('fill', '.place-ctl').hidden = !to;
  }
}
