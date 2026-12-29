// Outlines the block types ticked on the Blocks tab, through walls: the nearest MAX_OUTLINES in
// the chunks around the camera, as in the mod (client/BlockOutlines.java).

import * as THREE from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import type { Point } from '../build/box';
import type { WorkerPool } from '../worker/pool';
import { blockInfo } from '../world/blocks';
import { type Found, type Rgb, outlineColor } from '../world/outline';
import type { Dimension } from '../world/types';

/** Looks again after moving this many blocks. */
const MOVED = 8;
/** The cube's 12 edges, a little outside the block: pairs of corners (bit 0 x, 1 y, 2 z). */
const EDGES = [0, 1, 2, 3, 4, 5, 6, 7, 0, 2, 1, 3, 4, 6, 5, 7, 0, 4, 1, 5, 2, 6, 3, 7];
const OUT = 0.004;

export class BlockOutlines {
  readonly group = new THREE.Group();
  private names: string[] = [];
  private lines: LineSegments2 | null = null;
  private material = new LineMaterial({ vertexColors: true, linewidth: 2, opacity: 0.9, transparent: true, depthTest: false, depthWrite: false });
  private from: (Point & { dim: Dimension }) | null = null;
  private busy = false;
  /** Goes up when what's wanted changes, to drop answers to older questions. */
  private asked = 0;
  /** Called with how many are outlined and how many there are. */
  onFound?: (shown: number, total: number) => void;

  constructor(private pool: WorkerPool) {}

  setNames(names: Iterable<string>): void {
    this.names = [...names];
    this.refresh();
    if (!this.names.length) this.show(null);
  }

  /** Looks again (the blocks changed). */
  refresh(): void {
    this.asked++;
    this.from = null;
  }

  /** Every frame. */
  update(eye: Point, dim: Dimension): void {
    if (this.from && this.from.dim !== dim) { this.refresh(); this.show(null); }
    if (!this.names.length || this.busy) return;
    const f = this.from;
    if (f && Math.max(Math.abs(eye.x - f.x), Math.abs(eye.y - f.y), Math.abs(eye.z - f.z)) < MOVED) return;
    this.from = { x: eye.x, y: eye.y, z: eye.z, dim };
    this.busy = true;
    const asked = this.asked;
    this.pool.find(dim, this.names, eye).then(
      (found) => { if (asked === this.asked) this.show(found); },
      (err) => console.error('Finding blocks to outline failed', err),
    ).finally(() => { this.busy = false; });
  }

  private show(found: Found | null): void {
    this.lines?.removeFromParent();
    this.lines?.geometry.dispose();
    this.lines = null;
    const n = found?.which.length ?? 0;
    if (found && n) {
      const colors: Rgb[] = this.names.map((name) => outlineColor(name, blockInfo(name).color));
      const pos = new Float32Array(n * EDGES.length * 3), col = new Float32Array(n * EDGES.length * 3);
      let k = 0;
      for (let i = 0; i < n; i++) {
        const rgb = colors[found.which[i]];
        for (const c of EDGES) {
          for (let axis = 0; axis < 3; axis++, k++) {
            pos[k] = found.positions[i * 3 + axis] + (c >> axis & 1 ? 1 + OUT : -OUT);
            col[k] = rgb[axis];
          }
        }
      }
      const g = new LineSegmentsGeometry();
      g.setPositions(pos);
      g.setColors(col);
      this.lines = new LineSegments2(g, this.material);
      this.lines.frustumCulled = false;
      this.lines.renderOrder = 8; // under the selection's own outline
      this.group.add(this.lines);
    }
    this.onFound?.(n, found?.total ?? 0);
  }
}
