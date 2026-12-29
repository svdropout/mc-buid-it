import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { describe } from '../server/designHandler.ts';

const req = { prompt: 'add glass', w: 2, d: 2, h: 3, terrain: [-1, 0, 1, 2], ground: ['dirt'], contents: ['air 50%'], shape: '', facing: 'south', dimension: 'overworld' };

test('a request to change what\'s there says so and lists it', () => {
  const existing = 'minecraft:oak_planks: 0,0,0..1,0,0', text = describe({ ...req, existing });
  const rules = readFileSync(new URL('../../shared/prompts/modify-existing.md', import.meta.url), 'utf8').replace(/<!--.*-->\n/, '').trim();
  assert.ok(text.includes(`\n\n${rules}\n${existing}\n\nIn this grid, what's already built counts as ground`));
  assert.doesNotMatch(text, /<!--|\{\{/);
  assert.doesNotMatch(describe(req), /MODIFY|In this grid/);
});
