// Filling a selection with one block type, or with natural-looking land.

import type { BlockList } from '../worker/pool';
import { isEmptyState, isTree } from '../world/blockList';
import { AIR } from '../world/state';
import type { Dimension } from '../world/types';
import type { Box } from './box';
import { ChangeSet } from './editor';
import type { Edge } from './hills';
import type { Selection } from './shapes';

/** Which existing blocks a fill may overwrite. */
export type Replace = 'all' | 'empty' | 'solid';

export const REPLACE_LABELS: Record<Replace, string> = {
  all: 'everything',
  empty: 'only empty space (air, water, lava, tall grass)',
  solid: 'only solid blocks',
};

function allowed(replace: Replace, existing: string): boolean {
  if (replace === 'all') return true;
  return replace === 'empty' ? isEmptyState(existing) : !isEmptyState(existing);
}

/** Index into a bounding-box read: (y * sz + z) * sx + x, with one extra layer on top. */
export function bboxPositions(sel: Selection, extraTop = 0): Int32Array {
  const h = sel.sy + extraTop;
  const out = new Int32Array(sel.sx * sel.sz * h * 3);
  let n = 0;
  for (let y = 0; y < h; y++) {
    for (let z = 0; z < sel.sz; z++) {
      for (let x = 0; x < sel.sx; x++) {
        out[n++] = sel.x + x; out[n++] = sel.y + y; out[n++] = sel.z + z;
      }
    }
  }
  return out;
}

export function fillBlock(sel: Selection, state: string, replace: Replace, existing: BlockList | null): ChangeSet {
  const cs = new ChangeSet();
  for (let y = 0; y < sel.sy; y++) {
    for (let z = 0; z < sel.sz; z++) {
      for (let x = 0; x < sel.sx; x++) {
        const i = (y * sel.sz + z) * sel.sx + x;
        if (!sel.mask[i]) continue;
        if (existing && !allowed(replace, existing.palette[existing.idx[i]])) continue;
        cs.set(sel.x + x, sel.y + y, sel.z + z, state);
      }
    }
  }
  return cs;
}

// ---- land ----------------------------------------------------------------------------

export type LandKind = 'auto' | 'grass' | 'sand' | 'red_sand' | 'snow' | 'gravel' | 'stone' | 'nether' | 'end';

export const LAND_LABELS: Record<LandKind, string> = {
  auto: 'Match surroundings', grass: 'Grass and dirt', sand: 'Sand', red_sand: 'Red sand', snow: 'Snow',
  gravel: 'Gravel', stone: 'Stone', nether: 'Netherrack', end: 'End stone',
};

/** Top layer, the next three layers, and everything deeper. */
interface Layers { top: string; sub: string; base: string }

const LAYERS: Record<Exclude<LandKind, 'auto'>, Layers> = {
  grass: { top: 'minecraft:grass_block[snowy=false]', sub: 'minecraft:dirt', base: 'minecraft:stone' },
  sand: { top: 'minecraft:sand', sub: 'minecraft:sand', base: 'minecraft:sandstone' },
  red_sand: { top: 'minecraft:red_sand', sub: 'minecraft:red_sand', base: 'minecraft:red_sandstone' },
  snow: { top: 'minecraft:snow_block', sub: 'minecraft:dirt', base: 'minecraft:stone' },
  gravel: { top: 'minecraft:gravel', sub: 'minecraft:gravel', base: 'minecraft:stone' },
  stone: { top: 'minecraft:stone', sub: 'minecraft:stone', base: 'minecraft:stone' },
  nether: { top: 'minecraft:netherrack', sub: 'minecraft:netherrack', base: 'minecraft:netherrack' },
  end: { top: 'minecraft:end_stone', sub: 'minecraft:end_stone', base: 'minecraft:end_stone' },
};

/** Picks a land kind from the most common ground blocks nearby. */
export function guessLand(groundNames: string[], dim: Dimension): Exclude<LandKind, 'auto'> {
  if (dim === 'nether') return 'nether';
  if (dim === 'end') return 'end';
  const counts = new Map<Exclude<LandKind, 'auto'>, number>();
  for (const n of groundNames) {
    const id = n.replace('minecraft:', '');
    const k = /^(grass_block|dirt|podzol|mycelium|coarse_dirt|rooted_dirt|moss_block|mud)$/.test(id) ? 'grass'
      : id === 'sand' || id === 'sandstone' ? 'sand'
      : id === 'red_sand' || id === 'red_sandstone' || id.includes('terracotta') ? 'red_sand'
      : /snow|ice/.test(id) ? 'snow'
      : id === 'gravel' ? 'gravel'
      : /stone|deepslate|granite|diorite|andesite|tuff|calcite/.test(id) ? 'stone'
      : null;
    if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  let best: Exclude<LandKind, 'auto'> = 'grass', bestN = 0;
  for (const [k, n] of counts) if (n > bestN) { best = k; bestN = n; }
  return best;
}

/** The columns just outside a box (not its corners), as positions from its floor to its top. */
export function edgePositions(b: Box): Int32Array {
  const out: number[] = [];
  for (const [x, z] of edgeColumns(b)) for (let y = 0; y < b.sy; y++) out.push(x, b.y + y, z);
  return Int32Array.from(out);
}

function edgeColumns(b: Box): [number, number][] {
  const out: [number, number][] = [];
  for (let z = b.z; z < b.z + b.sz; z++) out.push([b.x - 1, z], [b.x + b.sx, z]);
  for (let x = b.x; x < b.x + b.sx; x++) out.push([x, b.z - 1], [x, b.z + b.sz]);
  return out;
}

/** The height of the ground around a box, from the blocks at edgePositions(). */
export function groundAround(b: Box, blocks: BlockList, loaded: (x: number, z: number) => boolean): Edge {
  const ground = blocks.palette.map((s) => !isEmptyState(s) && !isTree(s));
  const heights = new Map<string, number>();
  edgeColumns(b).forEach(([x, z], c) => {
    if (!loaded(x, z)) return;
    let y = b.sy;
    while (y > 0 && !ground[blocks.idx[c * b.sy + y - 1]]) y--;
    heights.set(`${x},${z}`, y);
  });
  return (x, z) => heights.get(`${x},${z}`) ?? null;
}

/**
 * Fills the selection like natural ground: a top layer where it meets open air, a few layers of
 * subsoil below that, then rock. `existing` covers the selection's bounding box plus one layer
 * above it. With `hills` (see hills.ts) each column has that many layers of ground, and what's
 * above them is cleared.
 */
export function fillLand(sel: Selection, kind: Exclude<LandKind, 'auto'>, replace: Replace, existing: BlockList, dim: Dimension, hills?: Int32Array): ChangeSet {
  const L = LAYERS[kind];
  const cs = new ChangeSet();
  const empty = existing.palette.map(isEmptyState);
  const may = empty.map((e) => replace === 'all' || e === (replace === 'empty'));
  const at = (x: number, y: number, z: number) => existing.idx[(y * sel.sz + z) * sel.sx + x];
  for (let z = 0; z < sel.sz; z++) {
    for (let x = 0; x < sel.sx; x++) {
      const top = hills ? hills[z * sel.sx + x] : sel.sy;
      // Walk down the column counting how deep below open air each block will be. Covered by
      // something solid just above: no grass or sand on top.
      let depth = top === sel.sy && !empty[at(x, sel.sy, z)] ? 99 : 0;
      for (let y = sel.sy - 1; y >= 0; y--) {
        const old = at(x, y, z);
        const fill = sel.mask[(y * sel.sz + z) * sel.sx + x] === 1 && may[old];
        const wy = sel.y + y;
        if (y >= top) {
          // Above the hills: open air.
          depth = fill || empty[old] ? 0 : depth + 1;
          if (fill && !empty[old]) cs.set(sel.x + x, wy, sel.z + z, AIR);
          continue;
        }
        depth = fill || !empty[old] ? depth + 1 : 0;
        if (!fill) continue;
        let state = depth <= 1 ? L.top : depth <= 4 ? L.sub : L.base;
        if (state === 'minecraft:stone' && dim === 'overworld' && wy < 0) state = 'minecraft:deepslate';
        cs.set(sel.x + x, wy, sel.z + z, state);
      }
    }
  }
  return cs;
}
