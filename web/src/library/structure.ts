// Minecraft's own structure files (.nbt): what structure blocks save, /place template loads, and
// many build sites and mods use. The same rules as the mod (library/StructureFile.java), except:
// - only blocks and their states are kept, not block entity data (chest contents, sign text);
// - files from before Minecraft 1.13 are refused, because the mod has the game's updater for
//   them and we don't. A few blocks renamed since 1.13 are updated here;
// - blocks from mods are kept, as we can't know which mods a world has.
// Positions a file doesn't list, and structure voids, are gaps: placing leaves those blocks alone.

import { gunzipSync, gzipSync } from 'fflate';
import type { Clip } from '../build/editor';
import { nbt, readNbt, T, writeTagged, type NbtCompound, type NbtValue } from '../world/nbt';
import { formatState, isAirState, parseState, STATE_RE } from '../world/state';

const MAX_FILE = 64 * 1024 * 1024, MAX_NBT = 512 * 1024 * 1024;
/** The mod's limits, so a file made here also works there. */
const MAX_SIDE = 512, MAX_VOLUME = 2_000_000;
/** Minecraft 1.13, and 1.21.1 (what the mod runs on, so what we say our files are). */
const V1_13 = 1519, V1_21_1 = 3955;

export interface StructureLoaded {
  clip: Clip;
  /** Blocks that aren't air. */
  count: number;
  /** Mods whose blocks are in it, e.g. "create". */
  mods: string[];
  /** Blocks whose contents or text were left out. */
  contents: number;
  /** Entities (item frames, mobs...) left out. */
  entities: number;
}

/** Reads a structure file. Throws with a readable message if it can't be used. */
export function readStructure(file: Uint8Array): StructureLoaded {
  if (file.length > MAX_FILE) throw new Error('That .nbt file is too big.');
  const root = parse(file);
  const hasPalette = Array.isArray(root.palette) || Array.isArray(root.palettes);
  if (!Array.isArray(root.size) || !Array.isArray(root.blocks) || !hasPalette) {
    throw new Error("That .nbt file isn't a Minecraft structure (it has no block list).");
  }
  // Some of the game's own files have several palettes (random variants): the first is used.
  const rawPalette = nbt.list(Array.isArray(root.palettes) ? root.palettes[0] : root.palette).map((e) => nbt.obj(e) ?? {});
  // Some tools leave the version out: then only the block names can tell.
  const version = typeof root.DataVersion === 'number' ? root.DataVersion : undefined;
  if (version !== undefined ? version < V1_13 : rawPalette.some(isPre113)) {
    throw new Error('That structure is from before Minecraft 1.13, when most blocks were renamed. Import it with the Rusty Build It mod instead, then bring it here with Export all.');
  }

  const [sx, sy, sz] = root.size.map((v) => nbt.num(v));
  if (!(sx >= 1 && sy >= 1 && sz >= 1)) throw new Error('That structure is empty.');
  checkSize(sx, sy, sz);

  const palette: string[] = [], lookup = new Map<string, number>();
  const GAP = -1;
  const toPalette = rawPalette.map((e) => {
    const s = readState(e, version);
    if (s === 'minecraft:structure_void') return GAP;
    let p = lookup.get(s);
    if (p === undefined) { p = palette.length; palette.push(s); lookup.set(s, p); }
    return p;
  });
  if (palette.length > 65536) throw new Error('That structure has too many different blocks.');

  const grid = new Int32Array(sx * sy * sz).fill(GAP);
  let contents = 0;
  for (const el of root.blocks) {
    const b = nbt.obj(el), pos = nbt.list(b?.pos), state = b?.state;
    const [x, y, z] = pos as number[];
    if (pos.length !== 3 || !(x >= 0 && y >= 0 && z >= 0 && x < sx && y < sy && z < sz)
      || typeof state !== 'number' || !(state >= 0 && state < toPalette.length)) damaged();
    grid[(y * sz + z) * sx + x] = toPalette[state as number];
    if (toPalette[state as number] !== GAP && hasContents(nbt.obj(b!.nbt))) contents++;
  }

  let n = 0;
  for (const p of grid) if (p !== GAP) n++;
  const positions = new Int32Array(n * 3), idx = new Uint16Array(n);
  const air = palette.map(isAirState), used = new Set<string>();
  let count = 0, i = 0, at = 0;
  for (let y = 0; y < sy; y++) for (let z = 0; z < sz; z++) for (let x = 0; x < sx; x++, at++) {
    const p = grid[at];
    if (p === GAP) continue;
    positions[i * 3] = x; positions[i * 3 + 1] = y; positions[i * 3 + 2] = z;
    idx[i++] = p;
    if (!air[p]) { count++; used.add(palette[p].slice(0, palette[p].indexOf(':'))); }
  }
  if (!count) throw new Error('That structure has no blocks in it.');
  used.delete('minecraft');
  return {
    clip: { sx, sy, sz, positions, blocks: { palette, idx } },
    count, mods: [...used].sort(), contents, entities: nbt.list(root.entities).length,
  };
}

function damaged(): never {
  throw new Error('That structure file is damaged.');
}

function parse(file: Uint8Array): NbtCompound {
  try {
    // Minecraft compresses these files; some tools don't.
    let raw = file;
    if (file[0] === 0x1f && file[1] === 0x8b) {
      const size = new DataView(file.buffer, file.byteOffset + file.length - 4, 4).getUint32(0, true);
      if (size > MAX_NBT) throw new Error('too big');
      raw = gunzipSync(file);
    }
    return readNbt(raw);
  } catch {
    throw new Error("That file isn't a readable .nbt file.");
  }
}

function checkSize(sx: number, sy: number, sz: number): void {
  if (sx > MAX_SIDE || sy > MAX_SIDE || sz > MAX_SIDE || sx * sy * sz > MAX_VOLUME) {
    throw new Error(`That build is too big for a .nbt file (${sx} × ${sy} × ${sz}; the limit is ${MAX_SIDE} per side and ${MAX_VOLUME.toLocaleString()} blocks).`);
  }
}

const PRE_1_13 = new Set(['planks', 'log', 'log2', 'leaves', 'leaves2', 'wool', 'stained_glass', 'stained_glass_pane',
  'stained_hardened_clay', 'wooden_slab', 'double_stone_slab', 'stonebrick', 'fence', 'wooden_door', 'tallgrass', 'double_plant']);

function isPre113(e: NbtCompound): boolean {
  return PRE_1_13.has(nbt.str(e.Name).replace('minecraft:', '')) || 'variant' in (nbt.obj(e.Properties) ?? {});
}

function readState(e: NbtCompound, version: number | undefined): string {
  const props: Record<string, string> = {};
  for (const [k, v] of Object.entries(nbt.obj(e.Properties) ?? {})) if (typeof v === 'string') props[k] = v;
  const { name } = parseState(nbt.str(e.Name)); // adds "minecraft:" if it's missing
  const s = update(name, props, version);
  if (!STATE_RE.test(s)) damaged();
  return s;
}

/** Blocks renamed or changed between 1.13 and 1.21.1. */
function update(name: string, props: Record<string, string>, version: number | undefined): string {
  const id = name.startsWith('minecraft:') ? name.slice(10) : '';
  const to = (n: string) => formatState('minecraft:' + n, props);
  switch (id) {
    case 'sign': return to('oak_sign'); // 1.14
    case 'wall_sign': return to('oak_wall_sign');
    case 'grass_path': return to('dirt_path'); // 1.17
    case 'grass': return to('short_grass'); // 1.20.3
    // In 1.14 the smooth slab took a new name, and the old name went to a new slab.
    case 'stone_slab': return to(version !== undefined && version < 1952 ? 'smooth_stone_slab' : id);
    case 'cauldron': { // 1.17
      const { level } = props;
      if (level === undefined) return name;
      if (level !== '0') return to('water_cauldron');
      delete props.level;
      return to(id);
    }
  }
  if (id.endsWith('_wall')) { // 1.16
    for (const side of ['north', 'east', 'south', 'west']) {
      if (props[side] === 'true') props[side] = 'low';
      else if (props[side] === 'false') props[side] = 'none';
    }
  }
  return formatState(name, props);
}

/** Text that shows nothing: '', '""' or '{"text":""}'. */
const blank = (v: NbtValue): boolean => (typeof v === 'string' ? /^(""|\{"text":""\})?$/.test(v) : nbt.obj(v)?.text === '');
const SIMPLE = new Set(['id', 'x', 'y', 'z', 'keepPacked', 'components']);
/** What a chest, sign, lectern, spawner, banner, head... holds. */
const CONTENTS = ['Items', 'LootTable', 'Book', 'RecordItem', 'item', 'Command', 'patterns', 'Patterns', 'SpawnData', 'SpawnPotentials',
  'spawn_data', 'SkullOwner', 'profile', 'sherds', 'CustomName', 'bees', 'Bees'];

/** Whether block entity data has something you'd miss (an empty chest or blank sign doesn't). */
function hasContents(t: NbtCompound | undefined): boolean {
  if (!t) return false;
  const id = nbt.str(t.id);
  if (id && id.includes(':') && !id.startsWith('minecraft:')) return Object.keys(t).some((k) => !SIMPLE.has(k));
  for (const k of CONTENTS) {
    const v = t[k];
    if (v === undefined || v === '') continue;
    if (Array.isArray(v) ? v.length : typeof v !== 'object' || Object.keys(v).length) return true;
  }
  for (const k of ['Text1', 'Text2', 'Text3', 'Text4']) if (k in t && !blank(t[k])) return true;
  return ['front_text', 'back_text'].some((k) => nbt.list(nbt.obj(t[k])?.messages).some((m) => !blank(m)));
}

/** Writes a clip as a structure file for Minecraft 1.21.1 or later. */
export function writeStructure(clip: Clip): Uint8Array {
  const { sx, sy, sz, positions, blocks } = clip;
  checkSize(sx, sy, sz);
  // Only the states in use, in the order they come.
  const slot = new Int32Array(blocks.palette.length).fill(-1), order: number[] = [];
  for (const p of blocks.idx) if (slot[p] < 0) { slot[p] = order.length; order.push(p); }
  const head = writeTagged('', T.compound([
    ['DataVersion', T.int(V1_21_1)],
    ['size', T.list(3, [sx, sy, sz].map(T.int))],
    ['entities', T.list(10, [])],
    ['palette', T.list(10, order.map((p) => {
      const { name, props } = parseState(blocks.palette[p]);
      const e = T.compound([['Name', T.str(name)]]);
      const keys = Object.keys(props);
      if (keys.length) e.v.set('Properties', T.compound(keys.map((k) => [k, T.str(props[k])])));
      return e;
    }))],
  ]));

  // The block list goes in byte by byte: up to 2 million tags would need far too much memory.
  // Each is { pos: [int x, int y, int z], state: int }, 36 bytes.
  const n = blocks.idx.length;
  const start = new TextEncoder().encode('\x09\0\x06blocks\x0a');
  const block = new TextEncoder().encode('\x09\0\x03pos\x03\0\0\0\x03' + '\0'.repeat(12) + '\x03\0\x05state' + '\0'.repeat(4) + '\0');
  const out = new Uint8Array(head.length - 1 + start.length + 4 + n * block.length + 1); // the last 0 ends the file
  const view = new DataView(out.buffer);
  out.set(head.subarray(0, -1));
  let at = head.length - 1;
  out.set(start, at); at += start.length;
  view.setInt32(at, n); at += 4;
  for (let i = 0; i < n; i++, at += block.length) {
    out.set(block, at);
    for (let a = 0; a < 3; a++) view.setInt32(at + 11 + a * 4, positions[i * 3 + a]);
    view.setInt32(at + 31, slot[blocks.idx[i]]);
  }
  return gzipSync(out, { mtime: 0 }); // no date inside: the same build always gives the same file
}

/** A file name that also works as a structure name in the game: lowercase letters, digits and _. */
export function structureName(label: string): string {
  return (label.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 40).replace(/^_|_$/g, '') || 'item') + '.nbt';
}

/** The item name for an imported file. */
export function nameFromFile(file: string): string {
  return file.replace(/\.nbt$/i, '').replaceAll('_', ' ').trim().slice(0, 120) || 'Imported build';
}

/** The same file always gets the same id, so importing it twice adds it once. */
export async function structureId(file: Uint8Array): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', file as BufferSource));
  return 'nbt-' + [...hash.subarray(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
