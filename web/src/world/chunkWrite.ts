// Writes block edits into a chunk's full (type-preserving) NBT so it can be saved
// back to the world. Everything not related to the edited blocks is kept as-is.

import { NbtLongArray, T, type Tag } from './nbt';
import { packIndices, unpack } from './chunk';
import { formatState, parseState } from './state';

type Compound = Tag & { t: 10 };

/** Edit keys inside a chunk: ((y + 2048) << 8) | (z << 4) | x. */
export const localKey = (x: number, y: number, z: number) => ((y + 2048) << 8) | ((z & 15) << 4) | (x & 15);
export const keyX = (k: number) => k & 15;
export const keyZ = (k: number) => (k >> 4) & 15;
export const keyY = (k: number) => (k >> 8) - 2048;

function compound(tag: Tag | undefined): Compound | undefined {
  return tag?.t === 10 ? tag : undefined;
}

function listItems(tag: Tag | undefined): Tag[] | undefined {
  return tag?.t === 9 ? tag.v.items : undefined;
}

function entryState(entry: Tag): string {
  const c = compound(entry);
  const name = c?.v.get('Name');
  const props: Record<string, string> = {};
  const p = compound(c?.v.get('Properties'));
  if (p) for (const [k, v] of p.v) if (v.t === 8) props[k] = v.v;
  return formatState(name?.t === 8 ? name.v : 'minecraft:air', props);
}

function stateEntry(state: string): Compound {
  const { name, props } = parseState(state);
  const entry = T.compound([['Name', T.str(name)]]);
  const keys = Object.keys(props).sort();
  if (keys.length) entry.v.set('Properties', T.compound(keys.map((k) => [k, T.str(props[k])])));
  return entry;
}

function newSection(sy: number, modern: boolean): Compound {
  const sec = T.compound([['Y', T.byte(sy)]]);
  if (modern) {
    sec.v.set('block_states', T.compound([['palette', T.list(10, [stateEntry('minecraft:air')])]]));
    sec.v.set('biomes', T.compound([['palette', T.list(8, [T.str('minecraft:plains')])]]));
  } else {
    sec.v.set('Palette', T.list(10, [stateEntry('minecraft:air')]));
  }
  return sec;
}

/** Applies edits (local key -> block state) to a chunk root in place. */
export function patchChunk(root: Compound, edits: Map<number, string>): void {
  const level = compound(root.v.get('Level')) ?? root;
  const modern = !level.v.has('Sections') || level.v.has('sections');
  const secKey = modern ? 'sections' : 'Sections';
  let secList = level.v.get(secKey);
  if (secList?.t !== 9) {
    secList = T.list(10, []);
    level.v.set(secKey, secList);
  }
  const sections = (secList as Tag & { t: 9 }).v;
  sections.type = 10;

  /** Edits that leave a different block than the world file has (not ones undone since). */
  const changed = new Set<number>();
  const bySection = new Map<number, [number, string][]>();
  for (const [k, state] of edits) {
    const sy = keyY(k) >> 4;
    const i = ((keyY(k) & 15) << 8) | (keyZ(k) << 4) | keyX(k);
    let arr = bySection.get(sy);
    if (!arr) bySection.set(sy, (arr = []));
    arr.push([i, state]);
  }

  for (const [sy, changes] of bySection) {
    const sec: Compound =
      sections.items.map(compound).find((c) => c && T.num(c.v.get('Y')) === sy) ?? newSection(sy, modern);
    if (!sections.items.includes(sec)) sections.items.push(sec);
    const holder: Compound = modern ? compound(sec.v.get('block_states')) ?? T.compound() : sec;
    if (modern) sec.v.set('block_states', holder);
    const palKey = modern ? 'palette' : 'Palette', dataKey = modern ? 'data' : 'BlockStates';
    const oldEntries = listItems(holder.v.get(palKey)) ?? [stateEntry('minecraft:air')];
    const oldData = holder.v.get(dataKey);

    // Current indices, then apply edits with a growing palette.
    const states = oldEntries.map(entryState);
    const entries: Tag[] = [...oldEntries];
    const lookup = new Map(states.map((s, i) => [s, i]));
    const idx = new Uint16Array(4096);
    if (oldData?.t === 12 && states.length > 1) idx.set(unpack(oldData.v as NbtLongArray, states.length));
    for (const [i, state] of changes) {
      if (states[idx[i]] === state) continue;
      changed.add((((sy << 4) + 2048 + (i >> 8)) << 8) | (i & 255));
      let p = lookup.get(state);
      if (p === undefined) {
        p = states.length;
        states.push(state);
        entries.push(stateEntry(state));
        lookup.set(state, p);
      }
      idx[i] = p;
    }

    // Drop unused palette entries.
    const used = new Int32Array(states.length).fill(-1);
    const newEntries: Tag[] = [];
    for (let i = 0; i < 4096; i++) {
      const p = idx[i];
      if (used[p] < 0) { used[p] = newEntries.length; newEntries.push(entries[p]); }
      idx[i] = used[p];
    }
    holder.v.set(palKey, T.list(10, newEntries));
    if (modern && newEntries.length === 1) holder.v.delete(dataKey);
    else holder.v.set(dataKey, T.longs(packIndices(idx, newEntries.length)));

    // Light is stale now; the game recomputes it.
    sec.v.delete('SkyLight');
    sec.v.delete('BlockLight');
  }

  // Let Minecraft recompute heightmaps and lighting for this chunk.
  level.v.set('Heightmaps', T.compound());
  level.v.set('isLightOn', T.byte(0));

  // Block entities (chests, spawners...) at changed positions no longer match their block.
  const beKey = level.v.has('block_entities') || modern ? 'block_entities' : 'TileEntities';
  const beList = level.v.get(beKey);
  if (beList?.t === 9) {
    beList.v.items = beList.v.items.filter((e) => {
      const c = compound(e);
      if (!c) return true;
      const x = T.num(c.v.get('x')), y = T.num(c.v.get('y')), z = T.num(c.v.get('z'));
      return !changed.has(localKey(x, y, z));
    });
  }
}
