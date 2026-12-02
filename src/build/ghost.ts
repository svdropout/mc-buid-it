// Geometry for build previews: the selection volume and blocks about to be placed.

import * as THREE from 'three';
import { blockInfo } from '../world/blocks';
import { isAirState, stateName } from '../world/state';
import type { Clip } from './editor';
import type { Selection } from './shapes';

// Corner offsets for each face, counter-clockwise from outside.
const FACES: { d: [number, number, number]; v: number[]; shade: number }[] = [
  { d: [1, 0, 0], v: [1, 0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1], shade: 0.8 },
  { d: [-1, 0, 0], v: [0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 0, 0], shade: 0.8 },
  { d: [0, 1, 0], v: [0, 1, 0, 0, 1, 1, 1, 1, 1, 1, 1, 0], shade: 1 },
  { d: [0, -1, 0], v: [0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1], shade: 0.5 },
  { d: [0, 0, 1], v: [1, 0, 1, 1, 1, 1, 0, 1, 1, 0, 0, 1], shade: 0.65 },
  { d: [0, 0, -1], v: [0, 0, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0], shade: 0.65 },
];

class GeoBuilder {
  pos: number[] = [];
  col: number[] = [];
  idx: number[] = [];
  face(f: (typeof FACES)[number], x: number, y: number, z: number, r: number, g: number, b: number, grow = 0): void {
    const base = this.pos.length / 3;
    for (let k = 0; k < 4; k++) {
      // Push faces slightly outward so they don't z-fight with the terrain.
      this.pos.push(
        x + f.v[k * 3] + (f.v[k * 3] - 0.5) * grow * 2,
        y + f.v[k * 3 + 1] + (f.v[k * 3 + 1] - 0.5) * grow * 2,
        z + f.v[k * 3 + 2] + (f.v[k * 3 + 2] - 0.5) * grow * 2,
      );
      this.col.push(r * f.shade, g * f.shade, b * f.shade);
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  geometry(): THREE.BufferGeometry | null {
    if (!this.idx.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    return g;
  }
}

/** The outer surface of a selection, as a translucent shell. */
export function selectionGeometry(sel: Selection): THREE.BufferGeometry | null {
  const b = new GeoBuilder();
  const at = (x: number, y: number, z: number) =>
    x >= 0 && y >= 0 && z >= 0 && x < sel.sx && y < sel.sy && z < sel.sz && sel.mask[(y * sel.sz + z) * sel.sx + x] === 1;
  for (let y = 0; y < sel.sy; y++) {
    for (let z = 0; z < sel.sz; z++) {
      for (let x = 0; x < sel.sx; x++) {
        if (!at(x, y, z)) continue;
        for (const f of FACES) {
          if (at(x + f.d[0], y + f.d[1], z + f.d[2])) continue;
          b.face(f, sel.x + x, sel.y + y, sel.z + z, 1, 1, 1, 0.01);
        }
      }
    }
  }
  return b.geometry();
}

/** Blocks from a clip placed at an origin, colored like the world. */
export function clipGeometry(clip: Clip, ox: number, oy: number, oz: number, skipAir: boolean): THREE.BufferGeometry | null {
  const filled = new Map<string, string>();
  const { positions: p, blocks } = clip;
  for (let i = 0; i < blocks.idx.length; i++) {
    const state = blocks.palette[blocks.idx[i]];
    if (skipAir && isAirState(state)) continue;
    filled.set(`${p[i * 3]},${p[i * 3 + 1]},${p[i * 3 + 2]}`, state);
  }
  const b = new GeoBuilder();
  for (const [key, state] of filled) {
    const [x, y, z] = key.split(',').map(Number);
    const air = isAirState(state);
    const info = blockInfo(stateName(state));
    // Air that will be written shows as a faint red block (it clears what's there).
    const [r, g, bl] = air ? [1, 0.3, 0.3] : info.color.map((c) => c / 255);
    for (const f of FACES) {
      if (filled.has(`${x + f.d[0]},${y + f.d[1]},${z + f.d[2]}`)) continue;
      b.face(f, ox + x, oy + y, oz + z, r, g, bl, 0.005);
    }
  }
  return b.geometry();
}
