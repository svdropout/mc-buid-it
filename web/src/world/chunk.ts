// Decodes chunk NBT (Java Edition 1.16+) into compact palette sections.

import { BlockRegistry } from './blocks';
import { type NbtCompound, NbtLongArray, nbt } from './nbt';
import type { Dimension, SpawnerFound, StructureFound } from './types';

export interface Section {
  /** Global block ids for this section's palette. */
  pal: Uint16Array;
  /** 4096 palette indices (y*256 + z*16 + x), or null when the section is one block. */
  idx: Uint8Array | Uint16Array | null;
  /** Block-state properties per palette entry (e.g. "axis=y"), when any exist. */
  props?: string[];
}

export interface Chunk {
  cx: number;
  cz: number;
  minSy: number; // lowest section Y
  sections: (Section | null)[];
  hasTerrain: boolean;
  structures: StructureFound[];
  spawners: SpawnerFound[];
}

const TERRAIN_STATUSES = new Set([
  'full', 'spawn', 'light', 'initialize_light', 'features',
  'postprocessed', 'fullchunk', 'heightmaps', 'decorated', 'lighted', 'mobs_spawned', 'finalized',
]);

// Pre-1.18 structure keys were capitalised words.
const LEGACY_STRUCTURES: Record<string, string> = {
  fortress: 'fortress', stronghold: 'stronghold', monument: 'monument', mansion: 'mansion',
  mineshaft: 'mineshaft', village: 'village', desert_pyramid: 'desert_pyramid',
  jungle_pyramid: 'jungle_pyramid', igloo: 'igloo', swamp_hut: 'swamp_hut',
  ocean_ruin: 'ocean_ruin', shipwreck: 'shipwreck', buried_treasure: 'buried_treasure',
  pillager_outpost: 'pillager_outpost', endcity: 'end_city', bastion_remnant: 'bastion_remnant',
  ruined_portal: 'ruined_portal', nether_fossil: 'nether_fossil',
};

function normalizeStructure(key: string): string {
  if (key.includes(':')) return key.toLowerCase();
  const k = key.toLowerCase();
  return 'minecraft:' + (LEGACY_STRUCTURES[k] ?? k);
}

function stripNs(s: string): string {
  return s.startsWith('minecraft:') ? s.slice(10) : s;
}

export function unpack(data: NbtLongArray, palLen: number): Uint8Array | Uint16Array {
  const out = palLen <= 256 ? new Uint8Array(4096) : new Uint16Array(4096);
  const longs = data.length;
  if (longs === 0) return out;
  const perLong = Math.ceil(4096 / longs);
  const bits = Math.floor(64 / perLong);
  const mask = bits >= 32 ? 0xffffffff : (1 << bits) - 1;
  const w = data.words;
  let li = 0, k = 0;
  for (let i = 0; i < 4096; i++) {
    const off = k * bits;
    const hi = w[li * 2], lo = w[li * 2 + 1];
    let v: number;
    if (off + bits <= 32) v = (lo >>> off) & mask;
    else if (off >= 32) v = (hi >>> (off - 32)) & mask;
    else v = ((lo >>> off) | (hi << (32 - off))) & mask;
    out[i] = v < palLen ? v : 0;
    if (++k === perLong) { k = 0; li++; }
  }
  return out;
}

function decodeSection(sec: NbtCompound, reg: BlockRegistry): Section | null {
  // 1.18+: block_states { palette, data }. 1.16-1.17: Palette + BlockStates.
  const states = nbt.obj(sec.block_states);
  const palette = nbt.list(states ? states.palette : sec.Palette);
  if (palette.length === 0) return null;
  const pal = new Uint16Array(palette.length);
  let props: string[] | undefined;
  for (let i = 0; i < palette.length; i++) {
    const entry = nbt.obj(palette[i]);
    pal[i] = reg.id(nbt.str(entry?.Name, 'minecraft:air'));
    const p = nbt.obj(entry?.Properties);
    if (p) {
      props ??= new Array(palette.length).fill('');
      props[i] = Object.entries(p).map(([k, v]) => `${k}=${String(v)}`).join(',');
    }
  }
  const data = states ? states.data : sec.BlockStates;
  const idx = palette.length > 1 && data instanceof NbtLongArray ? unpack(data, palette.length) : null;
  if (!idx && pal[0] === 0) return null; // all air
  return { pal, idx, props };
}

function bboxOf(v: unknown): [number, number, number, number, number, number] | undefined {
  if (v instanceof Int32Array && v.length === 6) return [v[0], v[1], v[2], v[3], v[4], v[5]];
  return undefined;
}

function readStructures(starts: NbtCompound | undefined, dim: Dimension): StructureFound[] {
  const out: StructureFound[] = [];
  if (!starts) return out;
  for (const [key, raw] of Object.entries(starts)) {
    const s = nbt.obj(raw);
    if (!s || nbt.str(s.id) === 'INVALID') continue;
    const children = nbt.list(s.Children).map((c) => nbt.obj(c)).filter((c): c is NbtCompound => !!c);
    let box = bboxOf(s.BB);
    const extra: StructureFound['extra'] = [];
    for (const c of children) {
      const b = bboxOf(c.BB);
      if (!b) continue;
      box = box
        ? [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.min(box[2], b[2]),
           Math.max(box[3], b[3]), Math.max(box[4], b[4]), Math.max(box[5], b[5])]
        : b;
      const pid = stripNs(nbt.str(c.id)).toLowerCase();
      if (pid === 'shpr') {
        extra.push({ label: 'End portal room', x: (b[0] + b[3]) >> 1, y: b[1] + 2, z: (b[2] + b[5]) >> 1 });
      }
    }
    if (!box) {
      const cx = nbt.num(s.ChunkX), cz = nbt.num(s.ChunkZ);
      box = [cx * 16, 64, cz * 16, cx * 16 + 15, 64, cz * 16 + 15];
    }
    out.push({
      type: normalizeStructure(nbt.str(s.id) || key),
      dim,
      x: (box[0] + box[3]) >> 1,
      y: (box[1] + box[4]) >> 1,
      z: (box[2] + box[5]) >> 1,
      bbox: box,
      extra: extra.length ? extra : undefined,
    });
  }
  return out;
}

function readSpawners(entities: unknown[], dim: Dimension): SpawnerFound[] {
  const out: SpawnerFound[] = [];
  for (const raw of entities) {
    const e = nbt.obj(raw);
    if (!e) continue;
    const id = stripNs(nbt.str(e.id)).toLowerCase();
    if (id !== 'mob_spawner' && id !== 'trial_spawner') continue;
    const data = nbt.obj(e.SpawnData);
    const mob = nbt.str(nbt.obj(data?.entity)?.id) || nbt.str(data?.id) || nbt.str(e.EntityId) || 'unknown';
    out.push({ dim, x: nbt.num(e.x), y: nbt.num(e.y), z: nbt.num(e.z), mob, trial: id === 'trial_spawner' });
  }
  return out;
}

export function decodeChunk(root: NbtCompound, reg: BlockRegistry, dim: Dimension): Chunk {
  // 1.18+ stores fields at the root; older versions nest them under "Level".
  const level = nbt.obj(root.Level) ?? root;
  const cx = nbt.num(level.xPos), cz = nbt.num(level.zPos);
  const status = stripNs(nbt.str(level.Status, 'full'));
  const rawSections = nbt.list(level.sections ?? level.Sections);

  let minSy = Infinity, maxSy = -Infinity;
  const decoded: [number, Section][] = [];
  if (TERRAIN_STATUSES.has(status)) {
    for (const raw of rawSections) {
      const s = nbt.obj(raw);
      if (!s) continue;
      const sy = nbt.num(s.Y);
      const sec = decodeSection(s, reg);
      if (!sec) continue;
      decoded.push([sy, sec]);
      minSy = Math.min(minSy, sy);
      maxSy = Math.max(maxSy, sy);
    }
  }
  const sections: (Section | null)[] = [];
  if (decoded.length) {
    sections.length = maxSy - minSy + 1;
    sections.fill(null);
    for (const [sy, sec] of decoded) sections[sy - minSy] = sec;
  }

  const structuresTag = nbt.obj(level.structures) ?? nbt.obj(level.Structures);
  const starts = nbt.obj(structuresTag?.starts) ?? nbt.obj(structuresTag?.Starts);

  return {
    cx, cz,
    minSy: decoded.length ? minSy : 0,
    sections,
    hasTerrain: decoded.length > 0,
    structures: readStructures(starts, dim),
    spawners: readSpawners(nbt.list(level.block_entities ?? level.TileEntities), dim),
  };
}

/** Block id at chunk-local x/z (0-15) and world y. Returns 0 (air) outside data. */
export function blockAt(c: Chunk, x: number, y: number, z: number): number {
  const si = (y >> 4) - c.minSy;
  if (si < 0 || si >= c.sections.length) return 0;
  const s = c.sections[si];
  if (!s) return 0;
  return s.idx ? s.pal[s.idx[((y & 15) << 8) | (z << 4) | x]] : s.pal[0];
}

/** Block-state properties at chunk-local x/z and world y, or "" if none. */
export function propsAt(c: Chunk, x: number, y: number, z: number): string {
  const si = (y >> 4) - c.minSy;
  const s = si >= 0 && si < c.sections.length ? c.sections[si] : null;
  if (!s?.props) return '';
  return s.props[s.idx ? s.idx[((y & 15) << 8) | (z << 4) | x] : 0] ?? '';
}

/** Sets a block in a decoded chunk, growing palettes and sections as needed. */
export function setBlock(c: Chunk, x: number, y: number, z: number, id: number, props: string): void {
  const sy = y >> 4;
  if (!c.sections.length) c.minSy = sy;
  if (sy < c.minSy) {
    c.sections.unshift(...new Array<Section | null>(c.minSy - sy).fill(null));
    c.minSy = sy;
  }
  const si = sy - c.minSy;
  while (c.sections.length <= si) c.sections.push(null);
  let s = c.sections[si];
  if (!s) {
    if (id === 0) return; // air into an empty section: nothing to do
    s = { pal: Uint16Array.of(0), idx: null };
    c.sections[si] = s;
  }
  let p = -1;
  for (let i = 0; i < s.pal.length; i++) {
    if (s.pal[i] === id && (s.props?.[i] ?? '') === props) { p = i; break; }
  }
  if (p < 0) {
    p = s.pal.length;
    const pal = new Uint16Array(p + 1);
    pal.set(s.pal);
    pal[p] = id;
    s.pal = pal;
    if (props || s.props) {
      s.props ??= new Array(p).fill('');
      s.props.push(props);
    }
  }
  const i = ((y & 15) << 8) | (z << 4) | x;
  if (!s.idx) {
    if (p === 0) return;
    s.idx = s.pal.length > 256 ? new Uint16Array(4096) : new Uint8Array(4096);
  } else if (p > 255 && s.idx instanceof Uint8Array) {
    s.idx = Uint16Array.from(s.idx);
  }
  s.idx[i] = p;
  c.hasTerrain = true;
}

/** Packs 4096 palette indices into long words the way 1.16+ stores them (no spanning). */
export function packIndices(ids: ArrayLike<number>, paletteLen: number): Uint32Array {
  const bits = Math.max(4, Math.ceil(Math.log2(paletteLen)));
  const perLong = Math.floor(64 / bits);
  const longs = Math.ceil(4096 / perLong);
  const words = new Uint32Array(longs * 2);
  for (let i = 0; i < 4096; i++) {
    const li = Math.floor(i / perLong), off = (i % perLong) * bits, v = ids[i];
    if (off + bits <= 32) words[li * 2 + 1] |= v << off;
    else if (off >= 32) words[li * 2] |= v << (off - 32);
    else { words[li * 2 + 1] |= v << off; words[li * 2] |= v >>> (32 - off); }
  }
  return words;
}
