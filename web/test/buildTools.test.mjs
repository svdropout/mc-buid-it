import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ChangeSet, Editor, transformBox } from '../src/build/editor.ts';
import { describeExisting } from '../src/build/existing.ts';
import { bboxPositions, edgePositions, fillBlock, fillLand, groundAround } from '../src/build/fill.ts';
import { hillSurface } from '../src/build/hills.ts';
import { fullState, readFillBlock, shortState, suggestBlocks, tidyState } from '../src/world/blockList.ts';
import { localKey, patchChunk } from '../src/world/chunkWrite.ts';
import { T } from '../src/world/nbt.ts';
import { stateName } from '../src/world/state.ts';

const shared = JSON.parse(readFileSync(new URL('../../shared/tests/build-tools.json', import.meta.url), 'utf8'));
const list = (states) => { const palette = [...new Set(states)]; return { palette, idx: Uint16Array.from(states, (s) => palette.indexOf(s)) }; };
const box = ([x, y, z, sx, sy, sz]) => ({ x, y, z, sx, sy, sz });
const selection = (b) => ({ ...b, mask: new Uint8Array(b.sx * b.sy * b.sz).fill(1), count: b.sx * b.sy * b.sz });

/** A world of blocks for the editor: a map from "x,y,z" to a state. */
function world(blocks = {}) {
  const at = new Map(Object.entries(blocks));
  const pool = {
    writes: 0,
    read: async (_, p) => list(Array.from({ length: p.length / 3 }, (_, i) => at.get(`${p[i * 3]},${p[i * 3 + 1]},${p[i * 3 + 2]}`) ?? 'minecraft:air')),
    edit: async (_, p, palette, idx) => { idx.forEach((s, i) => { pool.writes++; at.set(`${p[i * 3]},${p[i * 3 + 1]},${p[i * 3 + 2]}`, palette[s]); }); },
  };
  return { at, pool, editor: new Editor(pool) };
}

test('hills are the mod\'s', () => {
  for (const c of shared.hills) assert.deepEqual([...hillSurface(c.seed, box(c.box), () => c.edge)], c.heights);
});

test('turning goes where the mod\'s does, and four turns come back', () => {
  for (const c of shared.transform) {
    const t = { turns: c.turns, dx: c.move[0], dy: c.move[1], dz: c.move[2], flipX: false, flipZ: false };
    assert.deepEqual(transformBox(box([0, 0, 0, ...c.size]), t), box(c.to));
  }
  let b = box([10, 5, -3, 4, 2, 7]);
  for (let i = 0; i < 4; i++) b = transformBox(b, { turns: 1, dx: 0, dy: 0, dz: 0, flipX: false, flipZ: false });
  assert.deepEqual(b, box([10, 5, -3, 4, 2, 7]));
});

test('fills replace what the mod\'s do', () => {
  for (const c of shared.columns) {
    const before = c.before.map((b) => 'minecraft:' + b), sel = selection(box([0, 64, 0, 1, before.length, 1]));
    const existing = list([...before, 'minecraft:' + c.above]);
    const cs = c.land ? fillLand(sel, c.land, c.replace, existing, 'overworld') : fillBlock(sel, 'minecraft:' + c.block, c.replace, existing);
    const { positions, after } = cs.build(), got = [...before];
    after.idx.forEach((s, i) => { got[positions[i * 3 + 1] - 64] = stateName(after.palette[s]); });
    assert.deepEqual(got, c.after.map((b) => 'minecraft:' + b), JSON.stringify(c));
  }
});

test('existing blocks are written out as the mod does', () => {
  for (const c of shared.existing) assert.equal(describeExisting(...c.size, list(c.blocks), 1e6), c.text);
  // Leaves that only differ in how far they are from a log are one block to AI.
  assert.equal(describeExisting(3, 1, 1, list([1, 2, 3].map((d) => `minecraft:oak_leaves[distance=${d},persistent=false,waterlogged=false]`)), 1e6), 'minecraft:oak_leaves: 0,0,0..2,0,0');
  assert.throws(() => describeExisting(20, 20, 20, list(Array.from({ length: 8000 }, (_, i) => (i + Math.floor(i / 20) + Math.floor(i / 400)) % 2 ? 'minecraft:stone' : 'minecraft:dirt')), 10_000), /smaller part/);
});

test('hills join the ground around them and clear what\'s above', async () => {
  const b = box([0, 0, 0, 12, 8, 12]), sel = selection(b), blocks = {};
  for (let x = -1; x <= 12; x++) for (let z = -1; z <= 12; z++) for (let y = 0; y < 5; y++) if (x < 0 || z < 0 || x > 11 || z > 11) blocks[`${x},${y},${z}`] = y < 3 ? 'minecraft:dirt' : 'minecraft:oak_log[axis=y]';
  blocks['5,7,5'] = 'minecraft:gold_block';
  const { pool, at, editor } = world(blocks);
  const edge = groundAround(b, await pool.read('overworld', edgePositions(b)), (x) => x !== 12);
  assert.equal(edge(-1, 4), 3); // trees aren't ground
  assert.equal(edge(12, 4), null); // not loaded
  const heights = hillSurface('99', b, edge);
  await editor.apply('overworld', 'hills', fillLand(sel, 'grass', 'all', await pool.read('overworld', bboxPositions(sel, 1)), 'overworld', heights));
  for (let x = 0; x < 12; x++) for (let z = 0; z < 12; z++) for (let y = 0; y < 8; y++) {
    const h = heights[z * 12 + x], want = y >= h ? 'air' : y === h - 1 ? 'grass_block' : y >= h - 4 ? 'dirt' : 'stone';
    assert.equal(stateName(at.get(`${x},${y},${z}`) ?? 'minecraft:air'), 'minecraft:' + want);
  }
  await editor.undo();
  assert.equal(at.get('5,7,5'), 'minecraft:gold_block');
});

test('blocks written as they already are aren\'t touched', async () => {
  const chest = 'minecraft:chest[facing=north,type=single,waterlogged=false]';
  const { pool, editor } = world({ '0,0,0': chest, '1,0,0': 'minecraft:stone' });
  const cs = new ChangeSet();
  cs.set(0, 0, 0, 'minecraft:chest[facing=north]');
  assert.equal(await editor.apply('overworld', 'same', cs), null);
  assert.equal(editor.canUndo, false);
  cs.set(1, 0, 0, 'minecraft:glass');
  const done = await editor.apply('overworld', 'one', cs);
  assert.deepEqual([...done.positions], [1, 0, 0]);
  assert.equal(pool.writes, 1);
});

test('saving keeps a chest\'s contents unless the chest changed', () => {
  const chest = (x) => T.compound([['id', T.str('minecraft:chest')], ['x', T.int(x)], ['y', T.int(-3)], ['z', T.int(2)]]);
  const root = () => {
    const pal = T.list(10, [T.compound([['Name', T.str('minecraft:chest')], ['Properties', T.compound([['facing', T.str('north')]])]])]);
    const sec = T.compound([['Y', T.byte(-1)], ['block_states', T.compound([['palette', pal]])]]);
    return T.compound([['sections', T.list(10, [sec])], ['block_entities', T.list(10, [chest(1), chest(2), chest(3)])]]);
  };
  const r = root();
  // 1 was cleared and the edit undone; 2 was replaced; 3 wasn't touched.
  patchChunk(r, new Map([[localKey(1, -3, 2), 'minecraft:chest[facing=north]'], [localKey(2, -3, 2), 'minecraft:stone']]));
  assert.deepEqual(r.v.get('block_entities').v.items.map((e) => e.v.get('x').v), [1, 3]);
});

test('block names', () => {
  assert.deepEqual(suggestBlocks('oak pl', []), ['minecraft:oak_planks', 'minecraft:dark_oak_planks']);
  assert.deepEqual(suggestBlocks('minecraft:glass', [])[0], 'minecraft:glass');
  assert.deepEqual(suggestBlocks('andesite cas', ['create:andesite_casing']), ['create:andesite_casing']);
  for (const q of ['', 'bedrock', 'oak_stairs[facing=east]', 'zzz']) assert.deepEqual(suggestBlocks(q, []), []);
  assert.equal(suggestBlocks('stone', []).length, 6);
  const read = (s) => readFillBlock(s, ['create:andesite_casing']);
  assert.deepEqual(read(' Oak Planks '), { state: 'minecraft:oak_planks', warning: '' });
  assert.deepEqual(read('oak_stairs[half=top, facing=east]'), { state: 'minecraft:oak_stairs[facing=east,half=top]', warning: '' });
  assert.equal(read('air').warning, '');
  assert.equal(read('create:andesite_casing').warning, '');
  assert.match(read('oak_plonks').warning, /isn't in Minecraft 1\.21\.1/);
  assert.match(read('stone[facing=east]').warning, /no "facing" setting/);
  for (const s of ['', 'sto!ne', 'stone[', 'stone[x]']) assert.throws(() => read(s));
  assert.equal(shortState('minecraft:oak_stairs[facing=north,half=top,shape=straight,waterlogged=false]'), 'minecraft:oak_stairs[half=top]');
  assert.equal(fullState('oak_stairs[half=top]'), 'minecraft:oak_stairs[facing=north,half=top,shape=straight,waterlogged=false]');
  assert.equal(tidyState('minecraft:stone[facing=east]'), 'minecraft:stone');
});
