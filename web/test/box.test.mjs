import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { anchorOf, boxFromAnchor, cornersOf, facingFromYaw, placeAtAnchor, relDims, targetFaces } from '../src/build/box.ts';

const { cases } = JSON.parse(readFileSync(new URL('../../shared/tests/selection-box.json', import.meta.url), 'utf8'));
const xyz = ([x, y, z]) => ({ x, y, z });
const flat = (b) => [b.x, b.y, b.z, b.sx, b.sy, b.sz];

for (const c of cases) {
  test(`shared: ${c.size.join('×')} facing ${c.facing}`, () => {
    const box = boxFromAnchor(xyz(c.anchor), c.facing, ...c.size);
    assert.deepEqual(flat(box), c.box);
    assert.deepEqual(anchorOf(box, c.facing), xyz(c.anchor));
    assert.deepEqual(relDims(box, c.facing), c.size);
    assert.equal(cornersOf(box).length, c.corners);
    assert.deepEqual(flat(placeAtAnchor(box, c.facing, ...c.place.size)), c.place.box);
  });
}

test('facing from yaw', () => {
  assert.deepEqual([0, 44, 46, 90, 180, 270, 316, 359, -90].map(facingFromYaw),
    ['north', 'north', 'east', 'east', 'south', 'west', 'north', 'north', 'west']);
});

test('the target is only outlined within 2 blocks', () => {
  const at = (z) => targetFaces({ x: 0.5, y: 0.5, z }, { x: 0, y: 0, z: 0 });
  assert.deepEqual([at(0.5), at(2.5), at(2.99), at(3), at(10)], [false, false, false, true, true]);
});
