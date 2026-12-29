// Which blocks the Ores and Chests buttons outline, in what color, and keeping the nearest ones:
// the same rules as the mod (places/BlockKinds.java, client/BlockOutlines.java).
// shared/tests/places.json checks both.

/** Chunks searched around the camera's (9 × 9), and the most blocks outlined. */
export const OUTLINE_RADIUS = 4;
export const MAX_OUTLINES = 2000;

export type Rgb = [number, number, number];

export const isOre = (id: string): boolean => id.endsWith('_ore') || id === 'minecraft:ancient_debris';
export const isLoot = (id: string): boolean => /(chest|barrel|shulker_box|spawner|:vault)$/.test(id);

/** Ores all look like stone from afar, so the common ones get their own color. First match wins. */
const COLORS: [RegExp, number][] = [
  [/diamond/, 0x4aedd9], [/emerald/, 0x17dd62], [/gold/, 0xfcee4b], [/redstone/, 0xff2020], [/lapis/, 0x3060ff],
  [/copper/, 0xe77c56], [/iron/, 0xd8af93], [/coal/, 0x808080], [/quartz/, 0xffffff], [/ancient_debris/, 0xa0705a],
  [/spawner/, 0xff55ff], [/chest|barrel/, 0xffaa00],
];

/** A block's own outline color, or null for the ones that use the block's map color. */
export function ownColor(id: string): number | null {
  const path = id.slice(id.indexOf(':') + 1);
  return COLORS.find(([re]) => re.test(path))?.[1] ?? null;
}

/** The outline color (0 to 1), brightened so it shows up in the dark. */
export function outlineColor(id: string, block: Rgb): Rgb {
  const own = ownColor(id);
  const [r, g, b] = own === null ? block : [own >> 16 & 255, own >> 8 & 255, own & 255];
  const max = Math.max(r, g, b);
  return max < 3 ? [1, 1, 1] : [r / max, g / max, b / max];
}

/** Blocks found: [x, y, z] each, and which of the names asked for it is. */
export interface Found { positions: Int32Array; which: Uint16Array; dist: Float64Array; total: number }

/** Keeps the nearest `max` of any number of blocks, and counts them all. */
export class Nearest {
  total = 0;
  private hits: [number, number, number, number, number][] = [];
  private cutoff = Infinity;

  constructor(private max: number) {}

  /** `d` is the distance squared. */
  add(d: number, x: number, y: number, z: number, which: number): void {
    this.total++;
    if (d >= this.cutoff) return;
    this.hits.push([d, x, y, z, which]);
    if (this.hits.length >= this.max * 4) this.trim();
  }

  merge(f: Found): void {
    for (let i = 0; i < f.which.length; i++) this.add(f.dist[i], f.positions[i * 3], f.positions[i * 3 + 1], f.positions[i * 3 + 2], f.which[i]);
    this.total += f.total - f.which.length;
  }

  private trim(): void {
    this.hits.sort((a, b) => a[0] - b[0]);
    if (this.hits.length < this.max) return;
    this.hits.length = this.max;
    this.cutoff = this.hits[this.max - 1][0];
  }

  result(): Found {
    this.trim();
    const n = this.hits.length;
    const out: Found = { positions: new Int32Array(n * 3), which: new Uint16Array(n), dist: new Float64Array(n), total: this.total };
    this.hits.forEach(([d, x, y, z, w], i) => {
      out.positions.set([x, y, z], i * 3);
      out.which[i] = w;
      out.dist[i] = d;
    });
    return out;
  }
}
