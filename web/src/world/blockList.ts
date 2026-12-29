// Every block in Minecraft 1.21.1, the mod's version, from shared/blocks.json (the mod's tests
// write and check that file). Worlds can also hold blocks from mods and other versions.

import list from '../../../shared/blocks.json' with { type: 'json' };
import { displayName } from './blocks';
import { formatState, isAirState, parseState, STATE_RE, stateName } from './state';

interface KnownBlock {
  label: string;
  /** Every property, at its default value. */
  props: Record<string, string>;
  /** A fill of empty space replaces it (water, lava, tall grass…). */
  replaceable: boolean;
  /** Leaves and logs: not the ground. */
  tree: boolean;
}

const BLOCKS = new Map<string, KnownBlock>(Object.entries(list as Record<string, string[]>).map(([id, [label, props = '', flags = '']]) => [
  'minecraft:' + id,
  { label, props: parseState(`x[${props}]`).props, replaceable: flags.includes('r'), tree: flags.includes('t') },
]));

/** Replaceable blocks that only other versions have. */
const OTHER_REPLACEABLE = new Set(['minecraft:grass', 'minecraft:bush', 'minecraft:short_dry_grass', 'minecraft:tall_dry_grass', 'minecraft:leaf_litter']);

/** Is it in Minecraft 1.21.1? */
export const isKnownBlock = (name: string): boolean => BLOCKS.has(name) || isAirState(name);

/** Air, water, lava, tall grass…: what a fill of empty space replaces. Torches, rails and flowers stay. */
export function isEmptyState(state: string): boolean {
  const name = stateName(state);
  return isAirState(name) || (BLOCKS.get(name)?.replaceable ?? OTHER_REPLACEABLE.has(name));
}

export function isTree(state: string): boolean {
  const name = stateName(state);
  return BLOCKS.get(name)?.tree ?? /(_leaves|_log|_wood)$/.test(name);
}

/** The state with every property written out, so equal blocks have equal text. */
export function fullState(state: string): string {
  const { name, props } = parseState(state);
  return formatState(name, { ...BLOCKS.get(name)?.props, ...props });
}

/** The state without properties at their default value. */
export function shortState(state: string): string {
  const { name, props } = parseState(state);
  const def = BLOCKS.get(name)?.props;
  // How far leaves are from a log: the game works it out, and it would split up every tree.
  for (const k of Object.keys(props)) if (k === 'distance' || props[k] === def?.[k]) delete props[k];
  return formatState(name, props);
}

/** The state without properties the block doesn't have. */
export function tidyState(state: string): string {
  const { name, props } = parseState(state);
  const def = BLOCKS.get(name)?.props;
  if (def) for (const k of Object.keys(props)) if (!(k in def)) delete props[k];
  return formatState(name, props);
}

/**
 * Reads what someone typed for a fill ("Oak Planks", "stone", "oak_stairs[facing=north]"). The
 * warning is set when neither Minecraft 1.21.1 nor the open world has it.
 */
export function readFillBlock(input: string, worldBlocks: Iterable<string>): { state: string; warning: string } {
  const t = input.trim().toLowerCase().replace(/\s*([[\],=])\s*/g, '$1').replace(/\s+/g, '_');
  if (!t) throw new Error('Type a block to fill with, e.g. stone or oak_planks.');
  const { name, props } = parseState(t);
  const state = formatState(name, props);
  if (!STATE_RE.test(state) || (t.includes('[') && !Object.keys(props).length)) throw new Error(`"${input}" isn't a valid block name.`);
  const def = BLOCKS.get(name)?.props;
  let warning = '';
  if (!isKnownBlock(name)) {
    if (![...worldBlocks].includes(name)) warning = `"${shortId(name)}" isn't in Minecraft 1.21.1 or in this world. If your game doesn't have it, it turns into air.`;
  } else {
    const bad = Object.keys(props).filter((k) => !def || !(k in def));
    if (bad.length) warning = `${labelOf(name)} has no "${bad.join('" or "')}" setting, so Minecraft will ignore it.`;
  }
  return { state, warning };
}

/** A block's id without "minecraft:" (mods keep their prefix), as Fill takes it. */
export const shortId = (name: string): string => name.replace(/^minecraft:/, '');

export function labelOf(name: string): string {
  const known = BLOCKS.get(name);
  if (known) return known.label;
  return displayName(name.slice(name.indexOf(':') + 1)).replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

/**
 * The best matches for what's typed, from every 1.21.1 block and the world's own: names that
 * start with it, then ones with a word that does, then any that contain it; shorter first. The
 * same order as the mod's (client/BlockTypeahead.java).
 */
export function suggestBlocks(query: string, worldBlocks: Iterable<string>, max = 6): string[] {
  let q = query.trim().toLowerCase();
  if (q.startsWith('minecraft:')) q = q.slice(10);
  // Settings ("oak_stairs[facing=east]") are typed by hand.
  if (!q || q.includes('[')) return [];
  const qid = q.replace(/ /g, '_');
  const hits: { name: string; label: string; score: number }[] = [];
  for (const name of new Set([...BLOCKS.keys(), ...worldBlocks])) {
    if (isAirState(name)) continue;
    const label = labelOf(name), lower = label.toLowerCase(), path = name.slice(name.indexOf(':') + 1);
    const score = lower.startsWith(q) || path.startsWith(qid) || name.startsWith(qid) ? 1
      : lower.includes(' ' + q) || path.includes('_' + qid) ? 2
        : lower.includes(q) || name.includes(qid) ? 3 : 0;
    if (score) hits.push({ name, label, score });
  }
  hits.sort((a, b) => a.score - b.score || a.label.length - b.label.length || (a.label < b.label ? -1 : a.label > b.label ? 1 : 0));
  const out = hits.slice(0, max).map((h) => h.name);
  // Nothing to suggest once it's exactly the one match.
  if (out.length === 1 && (labelOf(out[0]).toLowerCase() === q || shortId(out[0]) === qid)) return [];
  return out;
}
