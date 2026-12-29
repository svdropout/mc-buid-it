// Block edits with undo/redo, a clipboard, and move/rotate/flip.
// Edits live in the workers' overlay until they are saved to the world.

import type { BlockList, WorkerPool } from '../worker/pool';
import { fullState } from '../world/blockList';
import { AIR, isAirState, transformState } from '../world/state';
import type { Dimension } from '../world/types';
import type { Box } from './box';
import { type Selection, selectionPositions } from './shapes';

export interface Batch {
  label: string;
  dim: Dimension;
  positions: Int32Array;
  before: BlockList;
  after: BlockList;
}

/** Copied blocks, positioned relative to their minimum corner. */
export interface Clip {
  sx: number; sy: number; sz: number;
  positions: Int32Array; // relative [x, y, z, ...]
  blocks: BlockList;
}

export function listFromStates(states: string[]): BlockList {
  const palette: string[] = [];
  const lookup = new Map<string, number>();
  const idx = new Uint16Array(states.length);
  states.forEach((s, i) => {
    let p = lookup.get(s);
    if (p === undefined) { p = palette.length; palette.push(s); lookup.set(s, p); }
    idx[i] = p;
  });
  return { palette, idx };
}

/** Blocks that aren't air. */
export function countBlocks(blocks: BlockList): number {
  const air = blocks.palette.map(isAirState);
  let n = 0;
  for (const i of blocks.idx) if (!air[i]) n++;
  return n;
}

/** The writes that change something: rewriting a chest as it is would lose what's in it. */
export function onlyChanges(positions: Int32Array, before: BlockList, after: BlockList): { positions: Int32Array; before: BlockList; after: BlockList } {
  const was = before.palette.map(fullState), will = after.palette.map(fullState);
  const keep: number[] = [];
  for (let i = 0; i < after.idx.length; i++) if (was[before.idx[i]] !== will[after.idx[i]]) keep.push(i);
  if (keep.length === after.idx.length) return { positions, before, after };
  const p = new Int32Array(keep.length * 3);
  keep.forEach((i, n) => p.set(positions.subarray(i * 3, i * 3 + 3), n * 3));
  const pick = (l: BlockList): BlockList => ({ palette: l.palette, idx: Uint16Array.from(keep, (i) => l.idx[i]) });
  return { positions: p, before: pick(before), after: pick(after) };
}

/** Collects position -> state writes; later writes to the same block win. */
export class ChangeSet {
  private map = new Map<string, [number, number, number, string]>();
  set(x: number, y: number, z: number, state: string): void {
    this.map.set(`${x},${y},${z}`, [x, y, z, state]);
  }
  get size(): number { return this.map.size; }
  build(): { positions: Int32Array; after: BlockList } {
    const positions = new Int32Array(this.map.size * 3);
    const states: string[] = [];
    let i = 0;
    for (const [x, y, z, s] of this.map.values()) {
      positions[i++] = x; positions[i++] = y; positions[i++] = z;
      states.push(s);
    }
    return { positions, after: listFromStates(states) };
  }
}

export class Editor {
  private undoStack: Batch[] = [];
  private redoStack: Batch[] = [];
  private savedTop: Batch | undefined = undefined;
  private dirtyRegions = new Set<string>();
  clipboard: Clip | null = null;
  busy = false;

  onChange?: () => void;
  /** Called with the dimension and the [x, y, z] positions that changed. */
  onTouched?: (dim: Dimension, positions: Int32Array) => void;

  constructor(private pool: WorkerPool) {}

  get canUndo(): boolean { return this.undoStack.length > 0; }
  get canRedo(): boolean { return this.redoStack.length > 0; }
  get undoLabel(): string | undefined { return this.undoStack.at(-1)?.label; }
  get redoLabel(): string | undefined { return this.redoStack.at(-1)?.label; }
  get hasUnsaved(): boolean { return this.undoStack.at(-1) !== this.savedTop || (this.dirtyRegions.size > 0 && !this.undoStack.length && !!this.savedTop); }
  get changedRegions(): string[] { return [...this.dirtyRegions]; }

  reset(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.savedTop = undefined;
    this.dirtyRegions.clear();
    this.clipboard = null;
    this.onChange?.();
  }

  markSaved(): void {
    this.savedTop = this.undoStack.at(-1);
    this.dirtyRegions.clear();
    this.onChange?.();
  }

  private async write(dim: Dimension, positions: Int32Array, list: BlockList): Promise<void> {
    await this.pool.edit(dim, positions, list.palette, list.idx);
    for (let i = 0; i < positions.length; i += 3) {
      this.dirtyRegions.add(`${dim}:${positions[i] >> 9},${positions[i + 2] >> 9}`);
    }
    this.onTouched?.(dim, positions);
  }

  private async guard<T>(fn: () => Promise<T>): Promise<T> {
    if (this.busy) throw new Error('Another edit is still running.');
    this.busy = true;
    this.onChange?.();
    try { return await fn(); } finally { this.busy = false; this.onChange?.(); }
  }

  /** Applies a set of block writes as one undoable step. Null if nothing would change. */
  apply(dim: Dimension, label: string, changes: ChangeSet): Promise<Batch | null> {
    return this.guard(async () => {
      if (!changes.size) return null;
      const all = changes.build();
      const { positions, before, after } = onlyChanges(all.positions, await this.pool.read(dim, all.positions), all.after);
      if (!positions.length) return null;
      await this.write(dim, positions, after);
      const batch: Batch = { label, dim, positions, before, after };
      this.undoStack.push(batch);
      this.redoStack = [];
      return batch;
    });
  }

  undo(): Promise<void> {
    return this.guard(async () => {
      const b = this.undoStack.pop();
      if (!b) return;
      await this.write(b.dim, b.positions, b.before);
      this.redoStack.push(b);
    });
  }

  redo(): Promise<void> {
    return this.guard(async () => {
      const b = this.redoStack.pop();
      if (!b) return;
      await this.write(b.dim, b.positions, b.after);
      this.undoStack.push(b);
    });
  }

  // ---- selection operations -------------------------------------------------------

  async readClip(dim: Dimension, sel: Selection): Promise<Clip> {
    const abs = selectionPositions(sel);
    const blocks = await this.pool.read(dim, abs);
    const rel = new Int32Array(abs.length);
    for (let i = 0; i < abs.length; i += 3) {
      rel[i] = abs[i] - sel.x; rel[i + 1] = abs[i + 1] - sel.y; rel[i + 2] = abs[i + 2] - sel.z;
    }
    return { sx: sel.sx, sy: sel.sy, sz: sel.sz, positions: rel, blocks };
  }

  async copy(dim: Dimension, sel: Selection): Promise<Clip> {
    this.clipboard = await this.readClip(dim, sel);
    this.onChange?.();
    return this.clipboard;
  }

  remove(dim: Dimension, sel: Selection, label = `Clear ${sel.count.toLocaleString()} blocks`): Promise<Batch | null> {
    const cs = new ChangeSet();
    const p = selectionPositions(sel);
    for (let i = 0; i < p.length; i += 3) cs.set(p[i], p[i + 1], p[i + 2], AIR);
    return this.apply(dim, label, cs);
  }

  paste(dim: Dimension, clip: Clip, ox: number, oy: number, oz: number, skipAir: boolean, label = 'Paste'): Promise<Batch | null> {
    const cs = new ChangeSet();
    addClip(cs, clip, ox, oy, oz, skipAir);
    return this.apply(dim, label, cs);
  }

  /**
   * Moves the selected blocks by an offset, rotating (clockwise quarter turns, seen
   * from above) and mirroring them around the selection's center. With `duplicate`, the
   * original blocks stay where they are and a transformed copy is placed.
   */
  async transform(dim: Dimension, sel: Selection, t: Transform, skipAir: boolean, duplicate = false): Promise<Batch | null> {
    const clip = await this.readClip(dim, sel);
    const moved = transformClip(clip, t.turns, t.flipX, t.flipZ);
    const { x: ox, y: oy, z: oz } = transformBox(sel, t);
    const cs = new ChangeSet();
    if (!duplicate) {
      const src = selectionPositions(sel);
      for (let i = 0; i < src.length; i += 3) cs.set(src[i], src[i + 1], src[i + 2], AIR);
    }
    addClip(cs, moved, ox, oy, oz, skipAir);
    const parts = duplicate ? ['Duplicate'] : [];
    if (t.dx || t.dy || t.dz) parts.push('Move');
    if (t.turns) parts.push(`Rotate ${t.turns * 90}°`);
    if (t.flipX || t.flipZ) parts.push('Flip');
    return this.apply(dim, parts.join(' + ') || 'Transform', cs);
  }
}

export interface Transform {
  dx: number; dy: number; dz: number;
  turns: number; // 0-3 clockwise quarter turns
  flipX: boolean; // mirror east <-> west
  flipZ: boolean; // mirror north <-> south
}

/**
 * Where a transform puts a box: turned around its center, which stays put. Halves are cut toward
 * zero (not down), so four quarter turns come back to the start, as in the mod.
 */
export function transformBox(b: Box, t: Transform): Box {
  const turned = ((t.turns % 4) + 4) % 4 % 2 === 1;
  const sx = turned ? b.sz : b.sx, sz = turned ? b.sx : b.sz;
  return { x: b.x + Math.trunc((b.sx - sx) / 2) + t.dx, y: b.y + t.dy, z: b.z + Math.trunc((b.sz - sz) / 2) + t.dz, sx, sy: b.sy, sz };
}

function addClip(cs: ChangeSet, clip: Clip, ox: number, oy: number, oz: number, skipAir: boolean): void {
  const { positions: p, blocks } = clip;
  for (let i = 0; i < blocks.idx.length; i++) {
    const state = blocks.palette[blocks.idx[i]];
    if (skipAir && isAirState(state)) continue;
    cs.set(ox + p[i * 3], oy + p[i * 3 + 1], oz + p[i * 3 + 2], state);
  }
}

/** Rotates/mirrors a clip's positions and block states. */
export function transformClip(clip: Clip, turns: number, flipX: boolean, flipZ: boolean): Clip {
  turns = ((turns % 4) + 4) % 4;
  if (!turns && !flipX && !flipZ) return clip;
  const out = new Int32Array(clip.positions.length);
  let sx = clip.sx, sz = clip.sz;
  for (let i = 0; i < clip.positions.length; i += 3) {
    let x = clip.positions[i], z = clip.positions[i + 2];
    if (flipX) x = clip.sx - 1 - x;
    if (flipZ) z = clip.sz - 1 - z;
    let w = clip.sx, d = clip.sz;
    for (let k = 0; k < turns; k++) {
      // Clockwise seen from above (north = -Z up): (x, z) -> (d - 1 - z, x)
      [x, z] = [d - 1 - z, x];
      [w, d] = [d, w];
    }
    out[i] = x; out[i + 1] = clip.positions[i + 1]; out[i + 2] = z;
  }
  if (turns % 2) [sx, sz] = [sz, sx];
  const palette = clip.blocks.palette.map((s) => transformState(s, turns, flipX, flipZ));
  return { sx, sy: clip.sy, sz, positions: out, blocks: { palette, idx: clip.blocks.idx } };
}

/** Where one block of a clip ends up after transformClip with the same arguments. */
export function transformPoint(p: { x: number; y: number; z: number }, sx: number, sz: number, turns: number, flipX: boolean, flipZ: boolean): { x: number; y: number; z: number } {
  turns = ((turns % 4) + 4) % 4;
  let x = p.x, z = p.z, d = sz, w = sx;
  if (flipX) x = sx - 1 - x;
  if (flipZ) z = sz - 1 - z;
  for (let k = 0; k < turns; k++) {
    [x, z] = [d - 1 - z, x];
    [w, d] = [d, w];
  }
  return { x, y: p.y, z };
}
