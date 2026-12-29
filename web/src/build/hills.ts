// The shape of Fill → Land → Hills: the same hills as the mod's (edit/Fills.java, hillSurface) for
// the same world and place. shared/tests/build-tools.json checks both.

import type { Box } from './box';

/** Height of the ground at a column just outside the box, in layers above its floor; null if unknown. */
export type Edge = (x: number, z: number) => number | null;

const long = (n: bigint) => BigInt.asUintN(64, n);

/** A random number from 0 to 1 for a grid point (the mod's 64-bit hash). */
function hash(seed: bigint, x: number, z: number): number {
  let h = long(seed + BigInt(x) * 0x9e3779b97f4a7c15n + BigInt(z) * 0xc2b2ae3d27d4eb4fn);
  h = long((h ^ (h >> 30n)) * 0xbf58476d1ce4e5b9n);
  h = long((h ^ (h >> 27n)) * 0x94d049bb133111ebn);
  h ^= h >> 31n;
  return Number(h >> 11n) * 2 ** -53;
}

/** Smooth noise from 0 to 1. Grid points are kept, as each is used by many columns. */
function valueNoise(seed: bigint): (x: number, z: number) => number {
  const seen = new Map<string, number>();
  const at = (x: number, z: number) => {
    const k = `${x},${z}`;
    let v = seen.get(k);
    if (v === undefined) seen.set(k, (v = hash(seed, x, z)));
    return v;
  };
  return (x, z) => {
    const x0 = Math.floor(x), z0 = Math.floor(z);
    let fx = x - x0, fz = z - z0;
    fx = fx * fx * (3 - 2 * fx);
    fz = fz * fz * (3 - 2 * fz);
    const a = at(x0, z0), c = at(x0 + 1, z0), d = at(x0, z0 + 1), e = at(x0 + 1, z0 + 1);
    return (a + (c - a) * fx) * (1 - fz) + (d + (e - d) * fx) * fz;
  };
}

/** Layers of ground per column (z * sx + x), from 1 to sy, meeting the ground around the box at its edges. */
export function hillSurface(worldSeed: string, b: Box, edge: Edge): Int32Array {
  const { sx, sy, sz } = b;
  const seed = long(BigInt(worldSeed) ^ (BigInt(b.x) * 341873128712n) ^ (BigInt(b.z) * 132897987541n) ^ BigInt(b.y));
  const wide = valueNoise(seed), fine = valueNoise(long(seed + 7n));
  const lo = sy * 0.3, hi = sy * 0.85, blend = 5;
  const out = new Int32Array(sx * sz);
  for (let z = 0; z < sz; z++) {
    for (let x = 0; x < sx; x++) {
      let v = lo + (hi - lo) * (0.65 * wide((b.x + x) / 11, (b.z + z) / 11) + 0.35 * fine((b.x + x) / 5, (b.z + z) / 5));
      const west = x, east = sx - 1 - x, north = z, south = sz - 1 - z;
      const d = Math.min(west, east, north, south);
      if (d < blend) {
        // Pulled toward the nearest column just outside.
        const [ox, oz] = d === west ? [-1, z] : d === east ? [sx, z] : d === north ? [x, -1] : [x, sz];
        const ground = edge(b.x + ox, b.z + oz) ?? v;
        let t = (d + 1) / (blend + 1);
        t = t * t * (3 - 2 * t);
        v = ground + (v - ground) * t;
      }
      out[z * sx + x] = Math.max(1, Math.min(sy, Math.round(v)));
    }
  }
  return out;
}
