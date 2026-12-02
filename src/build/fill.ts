// Filling a selection with one block type, or with natural-looking land.

import type { BlockList } from '../worker/pool';
import { blockInfo } from '../world/blocks';
import { stateName } from '../world/state';
import type { Dimension } from '../world/types';
import { ChangeSet } from './editor';
import type { Selection } from './shapes';

/** Which existing blocks a fill may overwrite. */
export type Replace = 'all' | 'empty' | 'solid';

export const REPLACE_LABELS: Record<Replace, string> = {
  all: 'everything',
  empty: 'only empty space (air, water, plants)',
  solid: 'only solid blocks',
};

/** Air, liquids and small plants count as empty; everything else is solid. */
export function isEmptyState(state: string): boolean {
  const s = blockInfo(stateName(state)).shape;
  return s === 'none' || s === 'liquid' || s === 'cross' || s === 'flat';
}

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

/**
 * Fills the selection like natural ground: a top layer where the fill is exposed to the
 * sky, a few layers of subsoil below that, then rock. `existing` covers the selection's
 * bounding box plus one layer above it.
 */
export function fillLand(sel: Selection, kind: Exclude<LandKind, 'auto'>, replace: Replace, existing: BlockList, dim: Dimension): ChangeSet {
  const L = LAYERS[kind];
  const cs = new ChangeSet();
  const at = (x: number, y: number, z: number) => existing.palette[existing.idx[(y * sel.sz + z) * sel.sx + x]];
  for (let z = 0; z < sel.sz; z++) {
    for (let x = 0; x < sel.sx; x++) {
      // Walk down the column counting how deep below open air each block will be.
      let depth = isEmptyState(at(x, sel.sy, z)) ? 0 : 99;
      for (let y = sel.sy - 1; y >= 0; y--) {
        const i = (y * sel.sz + z) * sel.sx + x;
        const old = at(x, y, z);
        const fill = sel.mask[i] === 1 && allowed(replace, old);
        const solid = fill || !isEmptyState(old);
        depth = solid ? depth + 1 : 0;
        if (!fill) continue;
        const wy = sel.y + y;
        let state = depth <= 1 ? L.top : depth <= 4 ? L.sub : L.base;
        if (state === 'minecraft:stone' && dim === 'overworld' && wy < 0) state = 'minecraft:deepslate';
        cs.set(sel.x + x, wy, sel.z + z, state);
      }
    }
  }
  return cs;
}
