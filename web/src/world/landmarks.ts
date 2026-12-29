// Groups raw structure/spawner/player finds into named landmark categories.

import { Dimension, SpawnerFound, StructureFound, WorldInfo } from './types';

export interface Category {
  id: string;
  label: string;
  glyph: string; // short text drawn on map markers
  color: string;
  on: boolean; // shown by default
}

/** The build selection, pinned at the top of the list instead of being filtered. */
const SELECTION: Category = { id: 'selection', label: 'Your selection', glyph: '#', color: '#f0f0f0', on: true };

export const CATEGORIES: Category[] = [
  { id: 'spot', label: 'Saved spots', glyph: '+', color: '#55ff55', on: true },
  { id: 'player', label: 'Players', glyph: 'P', color: '#ffffff', on: true },
  { id: 'spawn', label: 'World spawn', glyph: '★', color: '#ffd84a', on: true },
  { id: 'fortress', label: 'Nether fortresses', glyph: 'F', color: '#e0413a', on: true },
  { id: 'stronghold', label: 'Strongholds', glyph: 'S', color: '#b77cff', on: true },
  { id: 'monument', label: 'Ocean monuments', glyph: 'M', color: '#3fd0c0', on: true },
  { id: 'ancient_city', label: 'Ancient cities', glyph: 'A', color: '#2fa6b8', on: true },
  { id: 'dungeon', label: 'Dungeons', glyph: 'D', color: '#9cc46a', on: true },
  { id: 'village', label: 'Villages', glyph: 'V', color: '#d9a066', on: false },
  { id: 'trial_chambers', label: 'Trial chambers', glyph: 'T', color: '#e08a3c', on: false },
  { id: 'mansion', label: 'Woodland mansions', glyph: 'W', color: '#8a5a3a', on: false },
  { id: 'temple', label: 'Temples & huts', glyph: 't', color: '#e6d38a', on: false },
  { id: 'outpost', label: 'Pillager outposts', glyph: 'O', color: '#a0a0a0', on: false },
  { id: 'bastion', label: 'Bastion remnants', glyph: 'B', color: '#6a5a6a', on: false },
  { id: 'end_city', label: 'End cities', glyph: 'E', color: '#d8b0e0', on: false },
  { id: 'ruined_portal', label: 'Ruined portals', glyph: 'r', color: '#7a4ad0', on: false },
  { id: 'ocean', label: 'Shipwrecks & ruins', glyph: 'w', color: '#5a8ad0', on: false },
  { id: 'mineshaft', label: 'Mineshafts', glyph: 'm', color: '#a08050', on: false },
  { id: 'other', label: 'Other structures', glyph: '•', color: '#cccccc', on: false },
];

export const CATEGORY = Object.fromEntries([SELECTION, ...CATEGORIES].map((c) => [c.id, c])) as Record<string, Category>;

export interface Landmark {
  id: string;
  cat: string;
  title: string;
  detail?: string;
  dim: Dimension;
  x: number;
  y: number;
  z: number;
}

function structureCategory(type: string): string {
  const t = type.replace(/^minecraft:/, '');
  if (t === 'fortress') return 'fortress';
  if (t === 'stronghold') return 'stronghold';
  if (t === 'monument') return 'monument';
  if (t === 'ancient_city') return 'ancient_city';
  if (t.startsWith('village')) return 'village';
  if (t === 'trial_chambers') return 'trial_chambers';
  if (t === 'mansion') return 'mansion';
  if (/(pyramid|igloo|swamp_hut)/.test(t)) return 'temple';
  if (t === 'pillager_outpost') return 'outpost';
  if (t.startsWith('bastion')) return 'bastion';
  if (t === 'end_city') return 'end_city';
  if (t.startsWith('ruined_portal')) return 'ruined_portal';
  if (/(shipwreck|ocean_ruin|buried_treasure|trail_ruins)/.test(t)) return 'ocean';
  if (t.startsWith('mineshaft')) return 'mineshaft';
  return 'other';
}

export function prettyType(type: string): string {
  const t = type.replace(/^minecraft:/, '').replace(/_/g, ' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
}

const DUNGEON_MOBS = new Set(['minecraft:zombie', 'minecraft:skeleton', 'minecraft:spider', 'zombie', 'skeleton', 'spider']);

export function landmarksFromWorld(info: WorldInfo): Landmark[] {
  const out: Landmark[] = [
    { id: 'spawn', cat: 'spawn', title: 'World spawn', dim: info.spawn.dim, x: info.spawn.x, y: info.spawn.y, z: info.spawn.z },
  ];
  info.players.forEach((p, i) =>
    out.push({ id: `player-${i}`, cat: 'player', title: p.name, detail: 'Last saved position', dim: p.dim, x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) }),
  );
  return out;
}

export function landmarksFromScan(structures: StructureFound[], spawners: SpawnerFound[]): Landmark[] {
  const out: Landmark[] = [];
  for (const s of structures) {
    const cat = structureCategory(s.type);
    const id = `${s.dim}:${s.type}:${s.x},${s.z}`;
    const portal = s.extra?.find((e) => e.label === 'End portal room');
    if (portal) {
      out.push({ id, cat, title: prettyType(s.type), detail: 'End portal room', dim: s.dim, x: portal.x, y: portal.y, z: portal.z });
    } else {
      out.push({ id, cat, title: prettyType(s.type), dim: s.dim, x: s.x, y: s.y, z: s.z });
    }
  }
  for (const sp of spawners) {
    if (sp.trial || !DUNGEON_MOBS.has(sp.mob)) continue;
    out.push({
      id: `${sp.dim}:spawner:${sp.x},${sp.y},${sp.z}`,
      cat: 'dungeon',
      title: 'Dungeon',
      detail: `${prettyType(sp.mob)} spawner`,
      dim: sp.dim, x: sp.x, y: sp.y, z: sp.z,
    });
  }
  return out;
}
