/// <reference lib="webworker" />
// Reads region files, scans them for the map/landmarks, and builds chunk meshes.

import { BlockRegistry } from '../world/blocks';
import { zlibSync } from 'fflate';
import { Chunk, blockAt, decodeChunk, propsAt, setBlock } from '../world/chunk';
import { keyX, keyY, keyZ, localKey, patchChunk } from '../world/chunkWrite';
import { readTagged, writeTagged } from '../world/nbt';
import { RawChunk, RegionFile, buildRegion, rawChunk, regionTimestamps } from '../world/region';
import { formatState, parseState, propsString } from '../world/state';
import { type Found, MAX_OUTLINES, Nearest } from '../world/outline';
import { BlockPick, ChunkMesh, Dimension, MeshBuffers, RegionScan } from '../world/types';

type Files = Record<Dimension, Record<string, Blob>>;

export type WorkerRequest =
  | { type: 'init'; files: Files }
  | { type: 'scan'; dim: Dimension; rx: number; rz: number }
  | { type: 'mesh'; dim: Dimension; cx: number; cz: number }
  | { type: 'view'; hidden: string[]; cutY: number | null }
  | { type: 'pick'; dim: Dimension; origin: [number, number, number]; dir: [number, number, number]; max: number }
  /** Apply block changes: positions are [x, y, z, ...]; states[i] = palette[idx[i]]. */
  | { type: 'edit'; dim: Dimension; positions: Int32Array; palette: string[]; idx: Uint16Array }
  | { type: 'read'; dim: Dimension; positions: Int32Array }
  | { type: 'surface'; dim: Dimension; x0: number; z0: number; w: number; d: number; fromY: number }
  /** The nearest blocks of some types to a block, in these chunks ([cx, cz, ...]). */
  | { type: 'find'; dim: Dimension; chunks: Int32Array; names: string[]; center: [number, number, number] }
  | { type: 'export'; dim: Dimension; rx: number; rz: number }
  | { type: 'mapPatch'; dim: Dimension; x0: number; z0: number; x1: number; z1: number };

/** Recomputed map pixels for a rectangle of columns (inclusive bounds). */
export interface MapPatch { dim: Dimension; x0: number; z0: number; w: number; d: number; rgba: Uint8ClampedArray; heights: Int16Array }

/** Block states for a list of positions, stored as a palette plus indices. */
export interface BlockList { palette: string[]; idx: Uint16Array }

const reg = new BlockRegistry();
let files: Files = { overworld: {}, nether: {}, end: {} };
/** Blocks above this Y are left out of meshes (a cross-section view). */
let cutY = Infinity;

// ---- small LRU caches -------------------------------------------------------

class Lru<V> {
  private map = new Map<string, V>();
  constructor(private max: number) {}
  get(k: string): V | undefined {
    const v = this.map.get(k);
    if (v !== undefined) { this.map.delete(k); this.map.set(k, v); }
    return v;
  }
  set(k: string, v: V): void {
    this.map.delete(k);
    this.map.set(k, v);
    while (this.map.size > this.max) this.map.delete(this.map.keys().next().value as string);
  }
  delete(k: string): void { this.map.delete(k); }
  clear(): void { this.map.clear(); }
}

// ---- edits: an overlay of changed blocks on top of the world files -----------------

/** dim -> "cx,cz" -> local key -> block state */
let overlay: Record<Dimension, Map<string, Map<number, string>>> = { overworld: new Map(), nether: new Map(), end: new Map() };
const parsedStates = new Map<string, { id: number; props: string }>();

function stateIds(state: string): { id: number; props: string } {
  let p = parsedStates.get(state);
  if (!p) {
    const st = parseState(state);
    p = { id: reg.id(st.name), props: propsString(st.props) };
    parsedStates.set(state, p);
  }
  return p;
}

function applyOverlay(dim: Dimension, c: Chunk): void {
  const ov = overlay[dim].get(`${c.cx},${c.cz}`);
  if (!ov) return;
  for (const [k, state] of ov) {
    const { id, props } = stateIds(state);
    setBlock(c, keyX(k), keyY(k), keyZ(k), id, props);
  }
}

function emptyChunk(cx: number, cz: number): Chunk {
  return { cx, cz, minSy: 0, sections: [], hasTerrain: false, structures: [], spawners: [] };
}

const regions = new Lru<Promise<RegionFile | null>>(8);
const chunks = new Lru<Chunk | null>(1200);

function loadRegion(dim: Dimension, rx: number, rz: number): Promise<RegionFile | null> {
  const key = `${dim}:${rx},${rz}`;
  let p = regions.get(key);
  if (!p) {
    const blob = files[dim][`${rx},${rz}`];
    p = blob ? blob.arrayBuffer().then((b) => new RegionFile(new Uint8Array(b))) : Promise.resolve(null);
    regions.set(key, p);
  }
  return p;
}

async function getChunk(dim: Dimension, cx: number, cz: number): Promise<Chunk | null> {
  const key = `${dim}:${cx},${cz}`;
  const hit = chunks.get(key);
  if (hit !== undefined) return hit;
  const region = await loadRegion(dim, cx >> 5, cz >> 5);
  const nbtRoot = region?.readChunk(cx & 31, cz & 31) ?? null;
  let chunk = nbtRoot ? decodeChunk(nbtRoot, reg, dim) : null;
  if (overlay[dim].has(`${cx},${cz}`)) {
    chunk ??= emptyChunk(cx, cz);
    applyOverlay(dim, chunk);
  }
  chunks.set(key, chunk && chunk.hasTerrain ? chunk : null);
  return chunk && chunk.hasTerrain ? chunk : null;
}

// ---- region scan: map image + landmarks ------------------------------------

const SHAPE_NONE = 0, SHAPE_CROSS = 2, SHAPE_LIQUID = 4;

function topY(c: Chunk): number {
  return (c.minSy + c.sections.length) * 16 - 1;
}

async function scan(dim: Dimension, rx: number, rz: number): Promise<RegionScan> {
  const region = await loadRegion(dim, rx, rz);
  const out: RegionScan = { dim, rx, rz, chunks: [], structures: [], spawners: [], blockNames: [], map: null, heights: null };
  if (!region) return out;
  const names = new Set<number>();
  const map = new Uint8ClampedArray(512 * 512 * 4);
  const heights = new Int16Array(512 * 512).fill(-32768);
  let any = false;

  for (let lz = 0; lz < 32; lz++) {
    for (let lx = 0; lx < 32; lx++) {
      const root = region.readChunk(lx, lz);
      if (!root) continue;
      const c = decodeChunk(root, reg, dim);
      applyOverlay(dim, c);
      out.structures.push(...c.structures);
      out.spawners.push(...c.spawners);
      if (!c.hasTerrain) continue;
      any = true;
      out.chunks.push(c.cx, c.cz);
      for (const s of c.sections) if (s) for (const id of s.pal) names.add(id);
      chunks.set(`${dim}:${c.cx},${c.cz}`, c);
      for (let z = 0; z < 16; z++) {
        for (let x = 0; x < 16; x++) {
          const px = (lz * 16 + z) * 512 + lx * 16 + x;
          columnColor(c, x, z, dim, map, heights, px);
        }
      }
    }
  }
  if (any) {
    // Shade by slope against the block to the north, like an in-game map.
    for (let z = 511; z >= 1; z--) {
      for (let x = 0; x < 512; x++) {
        const i = z * 512 + x, h = heights[i], hn = heights[i - 512];
        if (h === -32768 || hn === -32768) continue;
        const f = h > hn ? 1.12 : h < hn ? 0.82 : 1;
        if (f === 1) continue;
        map[i * 4] *= f; map[i * 4 + 1] *= f; map[i * 4 + 2] *= f;
      }
    }
    out.map = map;
    out.heights = heights;
  }
  out.blockNames = [...names].map((id) => reg.names[id]).filter((n) => !/(^|:)(air|cave_air|void_air)$/.test(n));
  return out;
}

function columnColor(c: Chunk, x: number, z: number, dim: Dimension, map: Uint8ClampedArray, heights: Int16Array, px: number): void {
  let y = topY(c);
  const bottom = c.minSy * 16;
  if (dim === 'nether') {
    // Look under the bedrock roof: start low and find the first open space.
    y = Math.min(y, 100);
    while (y > bottom && reg.shape[blockAt(c, x, y, z)] !== SHAPE_NONE) y--;
  }
  let waterDepth = 0;
  for (; y >= bottom; y--) {
    const id = blockAt(c, x, y, z);
    const shape = reg.shape[id];
    if (shape === SHAPE_NONE || shape === SHAPE_CROSS) continue;
    if (shape === SHAPE_LIQUID) {
      if (waterDepth === 0) heights[px] = y;
      waterDepth++;
      if (waterDepth < 24) continue;
    }
    let r = reg.colorR[id], g = reg.colorG[id], b = reg.colorB[id];
    if (waterDepth > 0) {
      const t = Math.min(0.9, 0.45 + waterDepth * 0.05);
      r = r * (1 - t) + 0x3f * t; g = g * (1 - t) + 0x76 * t; b = b * (1 - t) + 0xe4 * t;
    } else {
      heights[px] = y;
    }
    map[px * 4] = r; map[px * 4 + 1] = g; map[px * 4 + 2] = b; map[px * 4 + 3] = 255;
    return;
  }
}

// ---- meshing ----------------------------------------------------------------

class Builder {
  pos = new Float32Array(4096 * 3);
  col = new Uint8ClampedArray(4096 * 3);
  idx = new Uint32Array(6144);
  vc = 0;
  ic = 0;

  private reserve(verts: number, inds: number): void {
    if ((this.vc + verts) * 3 > this.pos.length) {
      const p = new Float32Array(this.pos.length * 2); p.set(this.pos); this.pos = p;
      const c = new Uint8ClampedArray(this.col.length * 2); c.set(this.col); this.col = c;
    }
    if (this.ic + inds > this.idx.length) {
      const i = new Uint32Array(this.idx.length * 2); i.set(this.idx); this.idx = i;
    }
  }

  /** Quad from 4 corners (12 numbers), counter-clockwise from the front. */
  quad(v: number[], ox: number, oy: number, oz: number, r: number, g: number, b: number, twoSided = false): void {
    this.reserve(4, twoSided ? 12 : 6);
    const base = this.vc;
    for (let k = 0; k < 4; k++) {
      const p = (this.vc + k) * 3;
      this.pos[p] = ox + v[k * 3]; this.pos[p + 1] = oy + v[k * 3 + 1]; this.pos[p + 2] = oz + v[k * 3 + 2];
      this.col[p] = r; this.col[p + 1] = g; this.col[p + 2] = b;
    }
    this.vc += 4;
    const I = this.idx;
    I[this.ic++] = base; I[this.ic++] = base + 1; I[this.ic++] = base + 2;
    I[this.ic++] = base; I[this.ic++] = base + 2; I[this.ic++] = base + 3;
    if (twoSided) {
      I[this.ic++] = base; I[this.ic++] = base + 2; I[this.ic++] = base + 1;
      I[this.ic++] = base; I[this.ic++] = base + 3; I[this.ic++] = base + 2;
    }
  }

  finish(): MeshBuffers | null {
    if (this.ic === 0) return null;
    return {
      positions: this.pos.slice(0, this.vc * 3),
      colors: new Uint8Array(this.col.slice(0, this.vc * 3).buffer),
      indices: this.idx.slice(0, this.ic),
    };
  }
}

// Face corner tables; H marks a "top" corner that gets the block height.
const H = 2;
const FACES: { d: [number, number, number]; v: number[]; shade: number }[] = [
  { d: [1, 0, 0], v: [1, 0, 0, 1, H, 0, 1, H, 1, 1, 0, 1], shade: 0.8 },
  { d: [-1, 0, 0], v: [0, 0, 1, 0, H, 1, 0, H, 0, 0, 0, 0], shade: 0.8 },
  { d: [0, 1, 0], v: [0, H, 0, 0, H, 1, 1, H, 1, 1, H, 0], shade: 1.0 },
  { d: [0, -1, 0], v: [0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1], shade: 0.5 },
  { d: [0, 0, 1], v: [1, 0, 1, 1, H, 1, 0, H, 1, 0, 0, 1], shade: 0.65 },
  { d: [0, 0, -1], v: [0, 0, 0, 0, H, 0, 1, H, 0, 1, 0, 0], shade: 0.65 },
];
const CROSS: number[][] = [
  [0.15, 0, 0.15, 0.15, 0.85, 0.15, 0.85, 0.85, 0.85, 0.85, 0, 0.85],
  [0.85, 0, 0.15, 0.85, 0.85, 0.15, 0.15, 0.85, 0.85, 0.15, 0, 0.85],
];

const sideColorCache = new Map<number, [number, number, number] | null>();
const DIRT_SIDES = new Set(['minecraft:grass_block', 'minecraft:mycelium', 'minecraft:podzol', 'minecraft:dirt_path']);
function sideColor(id: number): [number, number, number] | null {
  let c = sideColorCache.get(id);
  if (c === undefined) {
    c = DIRT_SIDES.has(reg.names[id]) ? [0x8b, 0x5e, 0x3c] : null;
    sideColorCache.set(id, c);
  }
  return c;
}

function noise(x: number, y: number, z: number): number {
  let h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return 0.94 + ((h >>> 0) % 1000) / 1000 * 0.12;
}

async function mesh(dim: Dimension, cx: number, cz: number): Promise<ChunkMesh> {
  const result: ChunkMesh = { dim, cx, cz, opaque: null, water: null, counts: {} };
  const c = await getChunk(dim, cx, cz);
  if (!c) return result;
  const [w, e, n, s] = await Promise.all([
    getChunk(dim, cx - 1, cz), getChunk(dim, cx + 1, cz),
    getChunk(dim, cx, cz - 1), getChunk(dim, cx, cz + 1),
  ]);

  const top = cutY;
  const get = (x: number, y: number, z: number): number => {
    if (y > top) return 0;
    if (x < 0) return w ? blockAt(w, x + 16, y, z) : 0;
    if (x > 15) return e ? blockAt(e, x - 16, y, z) : 0;
    if (z < 0) return n ? blockAt(n, x, y, z + 16) : 0;
    if (z > 15) return s ? blockAt(s, x, y, z - 16) : 0;
    return blockAt(c, x, y, z);
  };

  const solid = new Builder();
  const water = new Builder();
  const counts = new Uint32Array(reg.names.length + 64);
  const { shape, occludes, hidden, colorR, colorG, colorB } = reg;
  const v = new Array<number>(12);

  for (let si = 0; si < c.sections.length; si++) {
    const sec = c.sections[si];
    if (!sec) continue;
    const y0 = (c.minSy + si) * 16;
    for (let i = 0; i < 4096; i++) {
      const id = sec.idx ? sec.pal[sec.idx[i]] : sec.pal[0];
      const sh = shape[id];
      if (sh === SHAPE_NONE) continue;
      if (id < counts.length) counts[id]++;
      if (hidden[id]) continue;
      const x = i & 15, z = (i >> 4) & 15, y = y0 + (i >> 8);
      if (y > top) continue;
      const nz = noise(cx * 16 + x, y, cz * 16 + z);
      const r = colorR[id], g = colorG[id], b = colorB[id];

      if (sh === SHAPE_CROSS) {
        for (const q of CROSS) solid.quad(q, x, y, z, r * nz, g * nz, b * nz, true);
        continue;
      }
      if (sh === 3) { // flat
        const h = 0.0625;
        solid.quad([0, h, 0, 0, h, 1, 1, h, 1, 1, h, 0], x, y, z, r * nz, g * nz, b * nz, true);
        continue;
      }

      const isWater = sh === SHAPE_LIQUID;
      let height = 1;
      if (isWater) {
        const above = get(x, y + 1, z);
        if (shape[above] !== SHAPE_LIQUID || hidden[above]) height = 0.875;
      }
      const side = isWater ? null : sideColor(id);
      for (const f of FACES) {
        const nid = get(x + f.d[0], y + f.d[1], z + f.d[2]);
        const nHidden = hidden[nid] === 1;
        if (!nHidden) {
          if (occludes[nid]) continue;
          if (nid === id) continue; // same see-through block (glass, leaves, water)
          if (isWater && f.d[1] !== 1 && shape[nid] !== SHAPE_NONE && shape[nid] !== SHAPE_CROSS && shape[nid] !== 3) continue;
        }
        for (let k = 0; k < 12; k++) v[k] = f.v[k] === H ? height : f.v[k];
        const shadeF = f.shade * nz;
        const useSide = side && f.d[1] !== 1;
        const cr = useSide ? side[0] : r, cg = useSide ? side[1] : g, cb = useSide ? side[2] : b;
        (isWater ? water : solid).quad(v, x, y, z, cr * shadeF, cg * shadeF, cb * shadeF);
      }
    }
  }

  for (let id = 0; id < counts.length; id++) if (counts[id]) result.counts[reg.names[id]] = counts[id];
  result.opaque = solid.finish();
  result.water = water.finish();
  return result;
}

// ---- picking ------------------------------------------------------------------

/**
 * Steps through voxels along a ray (Amanatides & Woo) and returns the first
 * block you can actually see: not air, not hidden, not above the cut, and
 * entered from a non-solid voxel (so starting inside rock doesn't count).
 */
async function pick(dim: Dimension, o: [number, number, number], d: [number, number, number], max: number): Promise<BlockPick | null> {
  let x = Math.floor(o[0]), y = Math.floor(o[1]), z = Math.floor(o[2]);
  const sx = Math.sign(d[0]), sy = Math.sign(d[1]), sz = Math.sign(d[2]);
  const ax = Math.abs(d[0]), ay = Math.abs(d[1]), az = Math.abs(d[2]);
  const next = (p: number, v: number, s: number, a: number) =>
    a === 0 ? Infinity : (s > 0 ? v + 1 - p : p - v) / a;
  let tx = next(o[0], x, sx, ax), ty = next(o[1], y, sy, ay), tz = next(o[2], z, sz, az);
  const dx = ax ? 1 / ax : Infinity, dy = ay ? 1 / ay : Infinity, dz = az ? 1 / az : Infinity;
  let face: [number, number, number] = [0, 0, 0];
  let t = 0;
  let prevOpen = false;
  let chunk: Chunk | null = null, ccx = NaN, ccz = NaN;

  for (let steps = 0; t <= max && steps < 4096; steps++) {
    const cx = x >> 4, cz = z >> 4;
    if (cx !== ccx || cz !== ccz) { ccx = cx; ccz = cz; chunk = await getChunk(dim, cx, cz); }
    const id = chunk && y <= cutY ? blockAt(chunk, x & 15, y, z & 15) : 0;
    const visible = id !== 0 && reg.shape[id] !== SHAPE_NONE && !reg.hidden[id];
    if (visible && prevOpen) {
      return { name: reg.names[id], props: propsAt(chunk!, x & 15, y, z & 15), x, y, z, face, distance: t };
    }
    prevOpen = !visible || !reg.occludes[id];
    if (tx < ty && tx < tz) { x += sx; t = tx; tx += dx; face = [-sx, 0, 0]; }
    else if (ty < tz) { y += sy; t = ty; ty += dy; face = [0, -sy, 0]; }
    else { z += sz; t = tz; tz += dz; face = [0, 0, -sz]; }
  }
  return null;
}

/**
 * Map pixels for columns x0..x1, z0..z1 after edits. The row south of the box is
 * included too, because its slope shading depends on the heights just north of it.
 */
async function mapPatch(dim: Dimension, x0: number, z0: number, x1: number, z1: number): Promise<MapPatch> {
  const w = x1 - x0 + 1, d = z1 - z0 + 2; // rows z0 .. z1 + 1
  // One extra row to the north (z0 - 1) supplies heights for shading the first row.
  const rows = d + 1;
  const rgba = new Uint8ClampedArray(w * rows * 4);
  const heights = new Int16Array(w * rows).fill(-32768);
  for (let r = 0; r < rows; r++) {
    const z = z0 - 1 + r;
    for (let i = 0; i < w; i++) {
      const x = x0 + i;
      const c = await getChunk(dim, x >> 4, z >> 4);
      if (c) columnColor(c, x & 15, z & 15, dim, rgba, heights, r * w + i);
    }
  }
  for (let r = rows - 1; r >= 1; r--) {
    for (let i = 0; i < w; i++) {
      const k = r * w + i, h = heights[k], hn = heights[k - w];
      if (h === -32768 || hn === -32768) continue;
      const f = h > hn ? 1.12 : h < hn ? 0.82 : 1;
      if (f !== 1) { rgba[k * 4] *= f; rgba[k * 4 + 1] *= f; rgba[k * 4 + 2] *= f; }
    }
  }
  // Drop the helper row.
  return { dim, x0, z0, w, d, rgba: rgba.slice(w * 4), heights: heights.slice(w) };
}

// ---- edits, reads, ground heights, saving ---------------------------------------------

function applyEdit(dim: Dimension, positions: Int32Array, palette: string[], idx: Uint16Array): void {
  const touched = new Set<string>();
  for (let i = 0; i < idx.length; i++) {
    const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
    const ck = `${x >> 4},${z >> 4}`;
    let m = overlay[dim].get(ck);
    if (!m) overlay[dim].set(ck, (m = new Map()));
    m.set(localKey(x, y, z), palette[idx[i]]);
    touched.add(ck);
  }
  for (const ck of touched) chunks.delete(`${dim}:${ck}`);
}

async function readBlocks(dim: Dimension, positions: Int32Array): Promise<BlockList> {
  const palette: string[] = [];
  const lookup = new Map<string, number>();
  const n = positions.length / 3;
  const idx = new Uint16Array(n);
  let chunk: Chunk | null = null, ccx = NaN, ccz = NaN;
  for (let i = 0; i < n; i++) {
    const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
    if (x >> 4 !== ccx || z >> 4 !== ccz) { ccx = x >> 4; ccz = z >> 4; chunk = await getChunk(dim, ccx, ccz); }
    const state = chunk ? formatState(reg.names[blockAt(chunk, x & 15, y, z & 15)], propsAt(chunk, x & 15, y, z & 15)) : 'minecraft:air';
    let p = lookup.get(state);
    if (p === undefined) { p = palette.length; palette.push(state); lookup.set(state, p); }
    idx[i] = p;
  }
  return { palette, idx };
}

async function find(dim: Dimension, list: Int32Array, names: string[], [ox, oy, oz]: [number, number, number]): Promise<Found> {
  const near = new Nearest(MAX_OUTLINES);
  const wanted = new Map(names.map((n, i) => [reg.id(n), i]));
  for (let i = 0; i < list.length; i += 2) {
    const c = await getChunk(dim, list[i], list[i + 1]);
    if (!c) continue;
    c.sections.forEach((s, si) => {
      if (!s) return;
      const which = Array.from(s.pal, (id) => wanted.get(id) ?? -1);
      if (which.every((w) => w < 0)) return;
      const x0 = c.cx * 16, y0 = (c.minSy + si) * 16, z0 = c.cz * 16;
      for (let k = 0; k < 4096; k++) {
        const w = which[s.idx ? s.idx[k] : 0];
        if (w < 0) continue;
        const x = x0 + (k & 15), y = y0 + (k >> 8), z = z0 + (k >> 4 & 15);
        near.add((x - ox) ** 2 + (y - oy) ** 2 + (z - oz) ** 2, x, y, z, w);
      }
    });
  }
  return near.result();
}

const NOT_GROUND = /(leaves|_log$|_wood$|vine|mushroom_block|bamboo)/;

/** Top ground block per column (ignores plants, trees and water surface), scanning down from fromY. */
async function surface(dim: Dimension, x0: number, z0: number, w: number, d: number, fromY: number) {
  const heights = new Int16Array(w * d);
  const names: string[] = new Array(w * d);
  for (let dz = 0; dz < d; dz++) {
    for (let dx = 0; dx < w; dx++) {
      const x = x0 + dx, z = z0 + dz;
      const c = await getChunk(dim, x >> 4, z >> 4);
      let y = fromY, found = 'minecraft:air';
      if (c) {
        for (; y > fromY - 160; y--) {
          const id = blockAt(c, x & 15, y, z & 15);
          const sh = reg.shape[id];
          if (sh === SHAPE_NONE || sh === SHAPE_CROSS || sh === 3) continue;
          if (NOT_GROUND.test(reg.names[id])) continue;
          found = reg.names[id];
          break;
        }
      }
      heights[dz * w + dx] = y;
      names[dz * w + dx] = found;
    }
  }
  return { heights, names };
}

/** Rebuilds one region file with every edit in it. Chunks never generated in-game are skipped. */
async function exportRegion(dim: Dimension, rx: number, rz: number): Promise<{ bytes: Uint8Array | null; skipped: number }> {
  const region = await loadRegion(dim, rx, rz);
  const out: (RawChunk | null)[] = new Array(1024).fill(null);
  const times = region ? regionTimestamps(region) : new Uint32Array(1024);
  let changed = 0, skipped = 0;
  const now = Math.floor(Date.now() / 1000);
  for (let lz = 0; lz < 32; lz++) {
    for (let lx = 0; lx < 32; lx++) {
      const i = lx + lz * 32;
      const cx = rx * 32 + lx, cz = rz * 32 + lz;
      const raw = region ? rawChunk(region, lx, lz) : null;
      const edits = overlay[dim].get(`${cx},${cz}`);
      if (!edits?.size) { out[i] = raw; continue; }
      if (!raw || !region) { skipped += edits.size; continue; }
      const root = region.readChunkBytes(lx, lz);
      if (!root) { out[i] = raw; skipped += edits.size; continue; }
      const { name, root: tree } = readTagged(root);
      patchChunk(tree, edits);
      out[i] = { compression: 2, data: zlibSync(writeTagged(name, tree)) };
      times[i] = now;
      changed++;
    }
  }
  return { bytes: changed ? buildRegion(out, times) : null, skipped };
}

// ---- messaging --------------------------------------------------------------

function transferables(m: MeshBuffers | null): Transferable[] {
  return m ? [m.positions.buffer, m.colors.buffer, m.indices.buffer] : [];
}

self.onmessage = async (ev: MessageEvent<{ id: number; req: WorkerRequest }>) => {
  const { id, req } = ev.data;
  try {
    switch (req.type) {
      case 'init':
        files = req.files;
        regions.clear();
        chunks.clear();
        overlay = { overworld: new Map(), nether: new Map(), end: new Map() };
        self.postMessage({ id, ok: true });
        break;
      case 'view':
        reg.setHidden(req.hidden);
        cutY = req.cutY ?? Infinity;
        self.postMessage({ id, ok: true });
        break;
      case 'scan': {
        const r = await scan(req.dim, req.rx, req.rz);
        const t: Transferable[] = [];
        if (r.map) t.push(r.map.buffer);
        if (r.heights) t.push(r.heights.buffer);
        self.postMessage({ id, ok: true, result: r }, t);
        break;
      }
      case 'edit':
        applyEdit(req.dim, req.positions, req.palette, req.idx);
        self.postMessage({ id, ok: true });
        break;
      case 'read': {
        const r = await readBlocks(req.dim, req.positions);
        self.postMessage({ id, ok: true, result: r }, [r.idx.buffer]);
        break;
      }
      case 'surface': {
        const r = await surface(req.dim, req.x0, req.z0, req.w, req.d, req.fromY);
        self.postMessage({ id, ok: true, result: r }, [r.heights.buffer]);
        break;
      }
      case 'find': {
        const r = await find(req.dim, req.chunks, req.names, req.center);
        self.postMessage({ id, ok: true, result: r }, [r.positions.buffer, r.which.buffer, r.dist.buffer]);
        break;
      }
      case 'mapPatch': {
        const r = await mapPatch(req.dim, req.x0, req.z0, req.x1, req.z1);
        self.postMessage({ id, ok: true, result: r }, [r.rgba.buffer, r.heights.buffer]);
        break;
      }
      case 'export': {
        const r = await exportRegion(req.dim, req.rx, req.rz);
        self.postMessage({ id, ok: true, result: r }, r.bytes ? [r.bytes.buffer] : []);
        break;
      }
      case 'pick':
        self.postMessage({ id, ok: true, result: await pick(req.dim, req.origin, req.dir, req.max) });
        break;
      case 'mesh': {
        const m = await mesh(req.dim, req.cx, req.cz);
        self.postMessage({ id, ok: true, result: m }, [...transferables(m.opaque), ...transferables(m.water)]);
        break;
      }
    }
  } catch (err) {
    self.postMessage({ id, ok: false, error: String((err as Error)?.stack ?? err) });
  }
};
