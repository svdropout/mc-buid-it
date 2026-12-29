import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
const { viewOf } = await import('../src/build/box.ts');
const { Nearest, isLoot, isOre, outlineColor, ownColor } = await import('../src/world/outline.ts');
const { Spots } = await import('../src/world/spots.ts');

const shared = JSON.parse(readFileSync(new URL('../../shared/tests/places.json', import.meta.url), 'utf8'));

test('shared: flying back to the selection', () => {
  for (const c of shared.flyBack) {
    const [x, y, z, sx, sy, sz] = c.box, v = viewOf({ x, y, z, sx, sy, sz }, c.facing);
    assert.deepEqual([v.x, v.y, v.z], c.feet, JSON.stringify(c));
    assert.ok(Math.abs(v.yaw - c.yaw) < 0.01 && Math.abs(v.pitch - c.pitch) < 0.01, `${JSON.stringify(c)} ${v.yaw} ${v.pitch}`);
  }
});

test('shared: what gets outlined, in what color', () => {
  for (const c of shared.outline) {
    const own = ownColor(c.id);
    assert.deepEqual([isOre(c.id), isLoot(c.id), own === null ? null : own.toString(16).padStart(6, '0')], [c.ore, c.loot, c.color], c.id);
  }
});

test('outline colors are brightened', () => {
  assert.deepEqual(outlineColor('minecraft:mud', [50, 100, 25]), [0.5, 1, 0.25]);
  assert.deepEqual(outlineColor('minecraft:coal_ore', [1, 2, 3]), [1, 1, 1]);
  assert.deepEqual(outlineColor('minecraft:black_wool', [0, 0, 0]), [1, 1, 1]);
});

test('keeps the nearest blocks and counts them all, also over several parts', () => {
  let r = 7;
  const next = () => (r = (r * 48271) % 2147483647);
  const pts = Array.from({ length: 5000 }, (_, i) => [next() % 1e9, i, 0 - i, i * 2, i % 3]);
  const want = [...pts].sort((a, b) => a[0] - b[0]).slice(0, 100);
  const parts = [new Nearest(100), new Nearest(100), new Nearest(100)];
  pts.forEach((p, i) => parts[i % 3].add(...p));
  const all = new Nearest(100);
  for (const p of parts) all.merge(p.result());
  const got = all.result();
  assert.equal(got.total, 5000);
  assert.deepEqual([...got.dist], want.map((p) => p[0]));
  assert.deepEqual([...got.positions], want.flatMap((p) => p.slice(1, 4)));
  assert.deepEqual([...got.which], want.map((p) => p[4]));
  const few = new Nearest(100);
  few.add(4, 1, 2, 3, 0);
  assert.deepEqual([few.result().total, few.result().which.length], [1, 1]);
});

test('saved spots', () => {
  const data = new Map();
  const store = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) };
  const world = { name: 'My World', seed: '42' }, at = { dim: 'nether', x: -1.5, y: 70.9, z: 3.2, yaw: 90, pitch: -0.5 };
  const a = new Spots(world, store);
  const s = a.add('  Fort ', at);
  assert.equal(a.add('', at).name, 'Spot 2');
  const again = new Spots(world, store);
  assert.deepEqual(again.list, a.list);
  const { id, ...rest } = again.get(s.id);
  assert.deepEqual(rest, { name: 'Fort', dim: 'nether', x: -2, y: 70, z: 3, yaw: 90, pitch: -0.5 });
  assert.equal(again.landmarks()[0].cat, 'spot');
  assert.equal(new Spots({ ...world, seed: '43' }, store).list.length, 0); // another world
  again.remove(id);
  assert.deepEqual(new Spots(world, store).list.map((x) => x.name), ['Spot 2']);
  // A full or blocked store: nothing is listed that wasn't saved.
  const full = new Spots(world, { ...store, setItem: () => { throw new Error('full'); } });
  assert.throws(() => full.add('x', at));
  assert.equal(full.list.length, 1);
  assert.equal(new Spots(world, { ...store, getItem: () => '{broken' }).list.length, 0);
});
