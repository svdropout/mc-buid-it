// The blocks already in the selection, written out for AI ("Update existing blocks"), the way the
// mod does it (ai/ExistingBlocks.java): one line per block with the boxes it fills, in the
// coordinates a design uses, so a wall is one box instead of dozens of positions. Air isn't
// listed, and neither are chest contents or sign text. shared/tests/build-tools.json checks both.

import type { BlockList } from '../worker/pool';
import { shortState } from '../world/blockList';
import { isAirState } from '../world/state';

/** `blocks` covers the whole box, as (y * sz + z) * sx + x. Null if it's all air; throws if there's more text than `max`. */
export function describeExisting(sx: number, sy: number, sz: number, blocks: BlockList, max: number): string | null {
  // Same block, same number: states that only differ in what isn't sent count as one.
  const names: string[] = [], ids = new Map<string, number>();
  const kinds = blocks.palette.map((s) => {
    if (isAirState(s)) return -1;
    const name = shortState(s);
    let id = ids.get(name);
    if (id === undefined) { ids.set(name, (id = names.length)); names.push(name); }
    return id;
  });
  const left = Int32Array.from(blocks.idx, (i) => kinds[i]); // -1: air, or already listed
  const same = (kind: number, x1: number, x2: number, y: number, z1: number, z2: number) => {
    for (let z = z1; z <= z2; z++) for (let x = x1; x <= x2; x++) if (left[(y * sz + z) * sx + x] !== kind) return false;
    return true;
  };
  const lines = new Map<number, string[]>();
  let chars = 0;
  for (let y = 0, i = 0; y < sy; y++) for (let z = 0; z < sz; z++) for (let x = 0; x < sx; x++, i++) {
    const kind = left[i];
    if (kind < 0) continue;
    // Grow a box of this block: east, then south, then up.
    let x2 = x, y2 = y, z2 = z;
    while (x2 + 1 < sx && same(kind, x2 + 1, x2 + 1, y, z, z)) x2++;
    while (z2 + 1 < sz && same(kind, x, x2, y, z2 + 1, z2 + 1)) z2++;
    while (y2 + 1 < sy && same(kind, x, x2, y2 + 1, z, z2)) y2++;
    for (let b = y; b <= y2; b++) for (let d = z; d <= z2; d++) left.fill(-1, (b * sz + d) * sx + x, (b * sz + d) * sx + x2 + 1);
    const one = x2 === x && y2 === y && z2 === z;
    const text = one ? `${x},${y},${z}` : `${x},${y},${z}..${x2},${y2},${z2}`;
    let line = lines.get(kind);
    if (!line) { lines.set(kind, (line = [names[kind] + ':'])); chars += names[kind].length + 2; }
    line.push(text);
    chars += text.length + 1;
    if (chars > max) throw new Error('There\'s too much detail in the selection to send to AI. Select a smaller part of the build.');
  }
  return lines.size ? [...lines.values()].map((l) => l.join(' ')).join('\n') : null;
}
