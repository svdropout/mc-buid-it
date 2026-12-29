// Block states as strings, e.g. "minecraft:oak_stairs[facing=east,half=bottom]".
// Properties are kept sorted so equal states always produce equal strings.

export interface BlockState {
  name: string;
  props: Record<string, string>;
}

export const AIR = 'minecraft:air';
/** A whole, normalised state: what may come in from files. */
export const STATE_RE = /^[a-z0-9_.-]+:[a-z0-9_/.-]+(\[[a-z0-9_]+=[a-z0-9_]+(,[a-z0-9_]+=[a-z0-9_]+)*\])?$/;

export function parseState(s: string): BlockState {
  const i = s.indexOf('[');
  const rawName = i < 0 ? s : s.slice(0, i);
  const name = rawName.includes(':') ? rawName : 'minecraft:' + rawName;
  const props: Record<string, string> = {};
  if (i >= 0) {
    for (const kv of s.slice(i + 1, s.lastIndexOf(']')).split(',')) {
      const [k, v] = kv.split('=').map((x) => x.trim());
      if (k && v !== undefined) props[k] = v;
    }
  }
  return { name, props };
}

/** "k=v,k=v" (sorted) from a property map. */
export function propsString(props: Record<string, string>): string {
  return Object.keys(props).sort().map((k) => `${k}=${props[k]}`).join(',');
}

export function formatState(name: string, props: string | Record<string, string>): string {
  const p = typeof props === 'string' ? props : propsString(props);
  return p ? `${name}[${p}]` : name;
}

/** Normalises any state string (adds namespace, sorts properties). */
export function normalizeState(s: string): string {
  const st = parseState(s);
  return formatState(st.name, st.props);
}

export function stateName(s: string): string {
  const i = s.indexOf('[');
  return i < 0 ? s : s.slice(0, i);
}

export function isAirState(s: string): boolean {
  const n = stateName(s);
  return n === AIR || n === 'minecraft:cave_air' || n === 'minecraft:void_air';
}

// ---- rotating and mirroring block states ----------------------------------------

const H_DIRS = ['north', 'east', 'south', 'west'];

/**
 * Rotates a block state clockwise (seen from above) by `turns` quarter turns,
 * after optionally mirroring along X (east<->west) and/or Z (north<->south).
 */
export function transformState(s: string, turns: number, flipX: boolean, flipZ: boolean): string {
  if (!s.includes('[')) return s;
  const st = parseState(s);
  const p = st.props;
  const flipDir = (d: string) => {
    if (flipX && (d === 'east' || d === 'west')) return d === 'east' ? 'west' : 'east';
    if (flipZ && (d === 'north' || d === 'south')) return d === 'north' ? 'south' : 'north';
    return d;
  };
  const rot = (d: string) => {
    const i = H_DIRS.indexOf(d);
    return i < 0 ? d : H_DIRS[(i + turns) % 4];
  };
  const mirrored = (flipX ? 1 : 0) ^ (flipZ ? 1 : 0);

  if (p.facing) p.facing = rot(flipDir(p.facing));
  if (p.axis && turns % 2 === 1) p.axis = p.axis === 'x' ? 'z' : p.axis === 'z' ? 'x' : p.axis;
  if (p.rotation !== undefined) {
    // Signs/banners/heads: 16 steps, 0 = south, clockwise.
    let r = Number(p.rotation);
    if (flipX) r = (16 - r) % 16;
    if (flipZ) r = (8 - r + 16) % 16;
    p.rotation = String((r + turns * 4) % 16);
  }
  // Stairs corner shapes and door hinges swap handedness when mirrored.
  if (mirrored && p.shape) {
    p.shape = p.shape.replace(/left|right/, (m) => (m === 'left' ? 'right' : 'left'));
  }
  if (mirrored && p.hinge) p.hinge = p.hinge === 'left' ? 'right' : 'left';
  // Fences, walls, panes and redstone store a value per side.
  const sides: Record<string, string> = {};
  for (const d of H_DIRS) if (d in p) { sides[d] = p[d]; delete p[d]; }
  for (const [d, v] of Object.entries(sides)) p[rot(flipDir(d))] = v;
  return formatState(st.name, p);
}
