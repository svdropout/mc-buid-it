// Generates a small synthetic Java Edition world (1.21 format) for testing:
//   npm run test-world   ->  public/test-world.zip
// Then open http://localhost:5178/?world=/test-world.zip

import { deflateSync, gzipSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { zipSync } from 'fflate';

// ---- NBT writer ---------------------------------------------------------------
const T = { byte: 1, short: 2, int: 3, long: 4, float: 5, double: 6, string: 8, list: 9, compound: 10, intArray: 11, longArray: 12 };
const tag = (t, v) => ({ t, v });
const byte = (v) => tag('byte', v), int = (v) => tag('int', v), long = (v) => tag('long', BigInt(v));
const float = (v) => tag('float', v), double = (v) => tag('double', v), str = (v) => tag('string', v);
const list = (itemType, items) => tag('list', { itemType, items });
const comp = (obj) => tag('compound', obj);
const intArray = (arr) => tag('intArray', Int32Array.from(arr));
const longWords = (words) => tag('longArray', words); // Uint32Array of [hi, lo] pairs

class W {
  constructor() { this.buf = Buffer.alloc(1 << 16); this.n = 0; }
  ensure(k) { if (this.n + k > this.buf.length) { const b = Buffer.alloc(Math.max(this.buf.length * 2, this.n + k)); this.buf.copy(b); this.buf = b; } }
  u8(v) { this.ensure(1); this.buf.writeUInt8(v & 255, this.n); this.n += 1; }
  i8(v) { this.ensure(1); this.buf.writeInt8(v, this.n); this.n += 1; }
  i16(v) { this.ensure(2); this.buf.writeInt16BE(v, this.n); this.n += 2; }
  i32(v) { this.ensure(4); this.buf.writeInt32BE(v, this.n); this.n += 4; }
  u32(v) { this.ensure(4); this.buf.writeUInt32BE(v >>> 0, this.n); this.n += 4; }
  i64(v) { this.ensure(8); this.buf.writeBigInt64BE(v, this.n); this.n += 8; }
  f32(v) { this.ensure(4); this.buf.writeFloatBE(v, this.n); this.n += 4; }
  f64(v) { this.ensure(8); this.buf.writeDoubleBE(v, this.n); this.n += 8; }
  s(v) { const b = Buffer.from(v, 'utf8'); this.ensure(2 + b.length); this.buf.writeUInt16BE(b.length, this.n); this.n += 2; b.copy(this.buf, this.n); this.n += b.length; }
  payload({ t, v }) {
    switch (t) {
      case 'byte': return this.i8(v);
      case 'short': return this.i16(v);
      case 'int': return this.i32(v);
      case 'long': return this.i64(v);
      case 'float': return this.f32(v);
      case 'double': return this.f64(v);
      case 'string': return this.s(v);
      case 'list': this.u8(v.items.length ? T[v.itemType] : 0); this.i32(v.items.length); for (const it of v.items) this.payload(it); return;
      case 'compound':
        for (const [k, x] of Object.entries(v)) { this.u8(T[x.t]); this.s(k); this.payload(x); }
        return this.u8(0);
      case 'intArray': this.i32(v.length); for (const x of v) this.i32(x); return;
      case 'longArray': this.i32(v.length / 2); for (const x of v) this.u32(x); return;
    }
  }
  root(c) { this.u8(10); this.s(''); this.payload(c); return this.buf.subarray(0, this.n); }
}
const writeNbt = (c) => Buffer.from(new W().root(c));

// ---- terrain ------------------------------------------------------------------
let seed = 12345;
const rand = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296);
const hashRand = (x, y, z) => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

const SEA = 62;
const height = (x, z) => Math.round(66 + 9 * Math.sin(x / 23) * Math.cos(z / 31) + 6 * Math.sin((x + z) / 17) - (Math.hypot(x + 170, z - 150) < 70 ? 30 : 0));

function overworldBlock(x, y, z, h, trees) {
  if (y === -64) return 'bedrock';
  // Dungeon room around (40, 15, -40).
  if (Math.abs(x - 40) <= 4 && Math.abs(z + 40) <= 4 && y >= 12 && y <= 18) {
    const wall = Math.abs(x - 40) === 4 || Math.abs(z + 40) === 4 || y === 12 || y === 18;
    if (wall) return hashRand(x, y, z) < 0.4 ? 'mossy_cobblestone' : 'cobblestone';
    if (x === 40 && z === -40 && y === 13) return 'spawner';
    if ((x === 37 && z === -40 || x === 43 && z === -40) && y === 13) return 'chest';
    return 'cave_air';
  }
  // A winding cave tunnel.
  const cy = 22 + 6 * Math.sin(x / 13), cz = 30 * Math.sin(x / 40);
  if (Math.hypot(y - cy, z - cz) < 3.2 && y < h - 4) return y < 14 ? 'lava' : 'cave_air';
  // Ancient city floor (deep dark).
  if (x >= 60 && x <= 140 && z >= -240 && z <= -160 && y >= -51 && y <= -40) {
    if (y === -51) return hashRand(x, y, z) < 0.6 ? 'deepslate_tiles' : 'sculk';
    if (y === -50 && (x % 12 === 0 || z % 12 === 0)) return 'deepslate_bricks';
    if (y === -50 && hashRand(x, y, z) < 0.01) return 'sculk_shrieker';
    if (y < -44 && (x % 12 === 0 && z % 12 === 0)) return 'reinforced_deepslate';
    return 'cave_air';
  }
  if (y <= 0) {
    const r = hashRand(x, y, z);
    if (r < 0.002 && y < -50) return 'deepslate_diamond_ore';
    if (r < 0.006) return 'deepslate_redstone_ore';
    if (r < 0.009) return 'deepslate_gold_ore';
    return 'deepslate';
  }
  if (y > h) {
    if (y <= SEA) return 'water';
    const t = trees.get(`${x},${z}`);
    if (t && y <= h + 7) return t(y - h);
    if (y === h + 1 && h > SEA) {
      const r = hashRand(x, 0, z);
      if (r < 0.12) return 'short_grass';
      if (r < 0.14) return 'poppy';
      if (r < 0.16) return 'dandelion';
    }
    return 'air';
  }
  if (y === h) return h <= SEA + 1 ? 'sand' : 'grass_block';
  if (y >= h - 3) return h <= SEA + 1 ? 'sand' : 'dirt';
  const r = hashRand(x, y, z);
  if (r < 0.0015 && y < 16) return 'diamond_ore';
  if (r < 0.01) return 'coal_ore';
  if (r < 0.017) return 'iron_ore';
  if (r < 0.02) return 'copper_ore';
  if (r < 0.03) return 'granite';
  if (r < 0.04) return 'andesite';
  return 'stone';
}

function treesFor(cx, cz) {
  const trees = new Map();
  for (let i = 0; i < 2; i++) {
    const x = cx * 16 + 2 + Math.floor(hashRand(cx, i, cz) * 12), z = cz * 16 + 2 + Math.floor(hashRand(cz, i, cx) * 12);
    if (hashRand(cx, cz, i) > 0.35) continue;
    const h = height(x, z);
    if (h <= SEA + 1) continue;
    for (let dx = -2; dx <= 2; dx++) for (let dz = -2; dz <= 2; dz++) {
      const key = `${x + dx},${z + dz}`;
      const isTrunk = dx === 0 && dz === 0;
      const prev = trees.get(key);
      trees.set(key, (dy) => {
        if (isTrunk && dy >= 1 && dy <= 5) return 'oak_log';
        if (dy >= 4 && dy <= 6 && Math.abs(dx) + Math.abs(dz) <= (dy === 6 ? 1 : 3)) return 'oak_leaves';
        return prev ? prev(dy) : (dy === 1 && height(x + dx, z + dz) > SEA ? 'air' : 'air');
      });
    }
  }
  return trees;
}

function netherBlock(x, y, z) {
  if (y === 0 || y === 127) return 'bedrock';
  // Fortress bridge.
  if (x >= 40 && x <= 110 && z >= 92 && z <= 96 && y === 64) return 'nether_bricks';
  if (x >= 40 && x <= 110 && (z === 92 || z === 96) && y === 65) return 'nether_brick_fence';
  if (x % 16 === 0 && x >= 40 && x <= 110 && z >= 92 && z <= 96 && y < 64 && y > 31) return 'nether_bricks';
  const floor = 34 + Math.round(6 * Math.sin(x / 11) * Math.cos(z / 15));
  const ceil = 96 + Math.round(8 * Math.sin(z / 9));
  if (y > floor && y < ceil) return y <= 31 ? 'lava' : 'air';
  if (y <= 31 && y > floor - 3) return 'lava';
  const r = hashRand(x, y, z);
  if (r < 0.01) return 'nether_quartz_ore';
  if (r < 0.013) return 'nether_gold_ore';
  if (y === floor && hashRand(x, 1, z) < 0.3) return 'soul_sand';
  if (y >= ceil && y < ceil + 3 && hashRand(x, 2, z) < 0.05) return 'glowstone';
  return 'netherrack';
}

// ---- chunk encoding -------------------------------------------------------------
function packSection(ids, paletteLen) {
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

function buildChunk(cx, cz, dim, extra = {}) {
  const sections = [];
  const [minSy, maxSy] = dim === 'nether' ? [0, 7] : [-4, 19];
  const trees = dim === 'overworld' ? treesFor(cx, cz) : null;
  const heights = [];
  if (dim === 'overworld') for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) heights.push(height(cx * 16 + x, cz * 16 + z));
  for (let sy = minSy; sy <= maxSy; sy++) {
    const palette = [], index = new Map(), ids = new Uint16Array(4096);
    for (let i = 0; i < 4096; i++) {
      const x = i & 15, z = (i >> 4) & 15, y = sy * 16 + (i >> 8);
      const wx = cx * 16 + x, wz = cz * 16 + z;
      const b = dim === 'nether' ? netherBlock(wx, y, wz) : overworldBlock(wx, y, wz, heights[z * 16 + x], trees);
      let id = index.get(b);
      if (id === undefined) { id = palette.length; palette.push(b); index.set(b, id); }
      ids[i] = id;
    }
    if (palette.length === 1 && palette[0] === 'air') continue;
    const states = { palette: list('compound', palette.map((n) => comp({ Name: str('minecraft:' + n) }))) };
    if (palette.length > 1) states.data = longWords(packSection(ids, palette.length));
    sections.push(comp({ Y: byte(sy), block_states: comp(states) }));
  }
  return comp({
    DataVersion: int(3953), xPos: int(cx), zPos: int(cz), yPos: int(minSy),
    Status: str('minecraft:full'),
    sections: list('compound', sections),
    block_entities: list('compound', extra.blockEntities ?? []),
    structures: comp({ starts: comp(extra.starts ?? {}), References: comp({}) }),
  });
}

function structure(id, cx, cz, bb, children = []) {
  return comp({
    id: str(id), ChunkX: int(cx), ChunkZ: int(cz), references: int(0),
    Children: list('compound', [comp({ id: str('minecraft:generic'), BB: intArray(bb) }), ...children.map((c) => comp({ id: str(c.id), BB: intArray(c.bb) }))]),
  });
}

// ---- region files -----------------------------------------------------------------
function writeRegion(chunks) {
  const header = Buffer.alloc(8192);
  const bodies = [];
  let sector = 2;
  for (const { lx, lz, nbt } of chunks) {
    const data = deflateSync(writeNbt(nbt));
    const len = data.length + 1;
    const sectors = Math.ceil((len + 4) / 4096);
    const body = Buffer.alloc(sectors * 4096);
    body.writeUInt32BE(len, 0); body.writeUInt8(2, 4); data.copy(body, 5);
    header.writeUInt32BE((sector << 8) | sectors, 4 * (lx + lz * 32));
    bodies.push(body);
    sector += sectors;
  }
  return Buffer.concat([header, ...bodies]);
}

function buildDimension(dim, range, special) {
  const regions = new Map();
  for (let cz = range[0]; cz <= range[1]; cz++) {
    for (let cx = range[0]; cx <= range[1]; cx++) {
      const key = `${cx >> 5},${cz >> 5}`;
      if (!regions.has(key)) regions.set(key, []);
      regions.get(key).push({ lx: cx & 31, lz: cz & 31, nbt: buildChunk(cx, cz, dim, special[`${cx},${cz}`]) });
    }
  }
  return regions;
}

const overworldSpecial = {
  '2,-3': { blockEntities: [comp({ id: str('minecraft:mob_spawner'), x: int(40), y: int(13), z: int(-40), SpawnData: comp({ entity: comp({ id: str('minecraft:zombie') }) }) })] },
  '10,12': { starts: { 'minecraft:stronghold': structure('minecraft:stronghold', 10, 12, [160, 10, 190, 200, 40, 230], [{ id: 'minecraft:shpr', bb: [170, 20, 200, 180, 28, 210] }]) } },
  '-12,8': { starts: { 'minecraft:monument': structure('minecraft:monument', -12, 8, [-200, 39, 120, -142, 62, 178]) } },
  '5,-14': { starts: { 'minecraft:ancient_city': structure('minecraft:ancient_city', 5, -14, [60, -51, -240, 140, -20, -160]) } },
  '-6,-6': { starts: { 'minecraft:village_plains': structure('minecraft:village_plains', -6, -6, [-110, 60, -110, -60, 75, -60]) } },
};
const netherSpecial = {
  '3,4': { starts: { 'minecraft:fortress': structure('minecraft:fortress', 3, 4, [40, 48, 60, 110, 80, 130]) } },
};

console.log('Generating overworld…');
const overworld = buildDimension('overworld', [-16, 15], overworldSpecial);
console.log('Generating nether…');
const nether = buildDimension('nether', [-8, 9], netherSpecial);

const level = comp({
  Data: comp({
    LevelName: str('Buildit Test World'),
    DataVersion: int(3953),
    Version: comp({ Name: str('1.21.1'), Id: int(3953) }),
    SpawnX: int(0), SpawnY: int(70), SpawnZ: int(0),
    WorldGenSettings: comp({ seed: long(1234567890123) }),
    Player: comp({
      Pos: list('double', [double(-20.5), double(72), double(30.5)]),
      Rotation: list('float', [float(150), float(20)]),
      Dimension: str('minecraft:overworld'),
    }),
  }),
});

const files = { 'Buildit Test World/level.dat': new Uint8Array(gzipSync(writeNbt(level))) };
for (const [key, chunks] of overworld) files[`Buildit Test World/region/r.${key.replace(',', '.')}.mca`] = new Uint8Array(writeRegion(chunks));
for (const [key, chunks] of nether) files[`Buildit Test World/DIM-1/region/r.${key.replace(',', '.')}.mca`] = new Uint8Array(writeRegion(chunks));

mkdirSync('public', { recursive: true });
const zip = zipSync(files, { level: 6 });
writeFileSync('public/test-world.zip', zip);
console.log(`Wrote public/test-world.zip (${(zip.length / 1e6).toFixed(1)} MB, ${Object.keys(files).length} files)`);
