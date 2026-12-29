import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { gunzipSync } from 'fflate';
import { nameFromFile, readStructure, structureId, structureName, writeStructure } from '../src/library/structure.ts';
import { readNbt, T, writeTagged } from '../src/world/nbt.ts';

const shared = (f) => new URL('../../shared/tests/' + f, import.meta.url);

/** { "x,y,z": state } */
const cells = ({ positions: p, blocks }) =>
  Object.fromEntries([...blocks.idx].map((b, i) => [p.slice(i * 3, i * 3 + 3).join(), blocks.palette[b]]));

function clip(sx, sy, sz, byPos) {
  const palette = [...new Set(Object.values(byPos))];
  return {
    sx, sy, sz,
    positions: Int32Array.from(Object.keys(byPos).flatMap((k) => k.split(',').map(Number))),
    blocks: { palette, idx: Uint16Array.from(Object.values(byPos), (s) => palette.indexOf(s)) },
  };
}

/** Plain values to typed tags: whole numbers are ints. */
function tag(v) {
  if (typeof v === 'number') return T.int(v);
  if (typeof v === 'string') return T.str(v);
  if (Array.isArray(v)) { const items = v.map(tag); return T.list(items[0]?.t ?? 0, items); }
  return T.compound(Object.entries(v).map(([k, x]) => [k, tag(x)]));
}
/** A structure one block high and deep, holding these palette entries in a row. */
const row = (palette, extra = {}, nbts = []) => writeTagged('', tag({
  size: [palette.length, 1, 1], entities: [], palette,
  blocks: palette.map((_, i) => ({ pos: [i, 0, 0], state: i, ...(nbts[i] && { nbt: nbts[i] }) })), ...extra,
}));
const states = (file) => Object.values(cells(readStructure(file).clip));

const BUILD = clip(3, 2, 2, {
  '0,0,0': 'minecraft:stone', '2,0,0': 'minecraft:oak_log[axis=x]', // 1,0,0 is a gap
  '0,1,0': 'minecraft:air',
  '2,1,1': 'minecraft:oak_stairs[facing=east,half=bottom,shape=straight,waterlogged=false]',
});

test('writes the file the mod\'s tests load', () => {
  const file = writeStructure(BUILD);
  if (process.env.UPDATE_SHARED) writeFileSync(shared('website-build.nbt'), file);
  assert.deepEqual(readNbt(gunzipSync(file)), readNbt(gunzipSync(readFileSync(shared('website-build.nbt')))));
});

test('reads back what it wrote', () => {
  const r = readStructure(writeStructure(BUILD));
  assert.deepEqual(cells(r.clip), cells(BUILD));
  assert.deepEqual([r.clip.sx, r.clip.sy, r.clip.sz, r.count, r.mods, r.contents, r.entities], [3, 2, 2, 3, [], 0, 0]);
});

test('reads a file from the mod, without the chest\'s contents', () => {
  const r = readStructure(readFileSync(shared('mod-build.nbt')));
  const c = cells(r.clip);
  assert.deepEqual(Object.keys(c), ['0,0,0', '0,1,0', '1,1,0']); // 1,0,0 is a gap
  assert.equal(c['0,0,0'], 'minecraft:stone');
  assert.match(c['0,1,0'], /^minecraft:oak_stairs\[facing=north,/);
  assert.match(c['1,1,0'], /^minecraft:chest\[/);
  assert.equal(r.contents, 1);
});

test('keeps modded blocks; voids are gaps; counts entities', () => {
  const r = readStructure(row([{ Name: 'create:shaft', Properties: { axis: 'x' } }, { Name: 'minecraft:structure_void' }, { Name: 'stone' }],
    { DataVersion: 3955, entities: [{ nbt: { id: 'minecraft:pig' } }] }));
  assert.deepEqual(cells(r.clip), { '0,0,0': 'create:shaft[axis=x]', '2,0,0': 'minecraft:stone' });
  assert.deepEqual([r.mods, r.entities, r.count], [['create'], 1, 2]);
});

test('updates blocks renamed since 1.13', () => {
  const p = [{ Name: 'minecraft:grass_path' }, { Name: 'minecraft:grass' }, { Name: 'minecraft:stone_slab', Properties: { type: 'top' } },
    { Name: 'minecraft:cauldron', Properties: { level: '2' } }, { Name: 'minecraft:cauldron', Properties: { level: '0' } },
    { Name: 'minecraft:cobblestone_wall', Properties: { north: 'true', up: 'true', south: 'false' } }];
  const same = ['minecraft:dirt_path', 'minecraft:short_grass'], rest = ['minecraft:water_cauldron[level=2]', 'minecraft:cauldron',
    'minecraft:cobblestone_wall[north=low,south=none,up=true]'];
  assert.deepEqual(states(row(p, { DataVersion: 1631 })), [...same, 'minecraft:smooth_stone_slab[type=top]', ...rest]);
  assert.deepEqual(states(row(p, { DataVersion: 3955 })), [...same, 'minecraft:stone_slab[type=top]', ...rest]);
});

test('only counts contents you\'d miss', () => {
  const chest = { Name: 'minecraft:chest' }, sign = { Name: 'minecraft:oak_sign' };
  const blank = { messages: ['""', '""', '""', '""'], color: 'black' };
  const count = (e, t) => readStructure(row([e], { DataVersion: 3955 }, [t])).contents;
  assert.equal(count(chest, { id: 'minecraft:chest', Items: [] }), 0);
  assert.equal(count(chest, { id: 'minecraft:chest', Items: [{ id: 'minecraft:diamond' }] }), 1);
  assert.equal(count(sign, { id: 'minecraft:sign', front_text: blank, back_text: blank }), 0);
  assert.equal(count(sign, { id: 'minecraft:sign', front_text: { messages: ['"Hi"', '""', '""', '""'] }, back_text: blank }), 1);
});

test('refuses files it can\'t use', () => {
  const stone = [{ Name: 'minecraft:stone' }], v = { DataVersion: 3955 };
  const bad = [
    [new TextEncoder().encode('hello'), /readable/],
    [new Uint8Array(0), /readable/],
    [writeStructure(BUILD).slice(0, 60), /readable/],
    [writeTagged('', tag({ Health: 20 })), /isn't a Minecraft structure/],
    [row(stone, { DataVersion: 1343 }), /before Minecraft 1\.13/],
    [row([{ Name: 'minecraft:planks', Properties: { variant: 'oak' } }]), /before Minecraft 1\.13/],
    [row(stone, { ...v, size: [500, 500, 500] }), /too big/],
    [row(stone, { ...v, size: [0, 1, 1] }), /empty/],
    [row(stone, { ...v, blocks: [{ pos: [5, 0, 0], state: 0 }] }), /damaged/],
    [row(stone, { ...v, blocks: [{ pos: [0, 0, 0], state: 9 }] }), /damaged/],
    [row([{ Name: 'minecraft:<b>' }], v), /damaged/],
    [row([{ Name: 'minecraft:air' }], v), /no blocks/],
  ];
  for (const [file, why] of bad) assert.throws(() => readStructure(file), why);
  assert.throws(() => writeStructure({ ...BUILD, sx: 600 }), /too big/);
});

test('names and ids', async () => {
  assert.deepEqual(['My Hut #1!', '  ', 'é'].map(structureName), ['my_hut_1.nbt', 'item.nbt', 'item.nbt']);
  assert.deepEqual(['oak_hut.NBT', '.nbt'].map(nameFromFile), ['oak hut', 'Imported build']);
  const a = new Uint8Array([1]), id = await structureId(a);
  assert.match(id, /^nbt-[0-9a-f]{32}$/);
  assert.equal(await structureId(new Uint8Array([1])), id);
});
