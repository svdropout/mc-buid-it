// Turning an Opus design into block writes. The format itself is in designSchema.ts.

import { AIR } from '../world/state';
import { ChangeSet } from './editor';
import { DESIGN_LIMITS, type Design } from './designSchema';
import { inside } from './shapes';

export * from './designSchema';

/**
 * Expands design operations into block writes, with (0, 0, 0) at origin.
 * `keep` limits writes to the selected shape (relative coordinates).
 */
export function designChanges(design: Design, ox: number, oy: number, oz: number, keep?: (x: number, y: number, z: number) => boolean): ChangeSet {
  const cs = new ChangeSet();
  for (const op of design.operations) {
    const block = op.kind === 'clear' ? AIR : op.block;
    const round = op.kind === 'ellipsoid' || op.kind === 'cylinder'
      ? { id: 0, op: 'add' as const, kind: op.kind === 'ellipsoid' ? 'sphere' as const : 'cylinder' as const, flip: false,
          x: op.x1, y: op.y1, z: op.z1, sx: op.x2 - op.x1 + 1, sy: op.y2 - op.y1 + 1, sz: op.z2 - op.z1 + 1 }
      : null;
    for (let y = op.y1; y <= op.y2; y++) {
      for (let z = op.z1; z <= op.z2; z++) {
        for (let x = op.x1; x <= op.x2; x++) {
          if (keep && !keep(x, y, z)) continue;
          if (round && !inside(round, x, y, z)) continue;
          const ex = x === op.x1 || x === op.x2, ey = y === op.y1 || y === op.y2, ez = z === op.z1 || z === op.z2;
          let state = block;
          if (op.kind === 'hollow' && !(ex || ey || ez)) state = AIR;
          if (op.kind === 'walls' && !(ex || ez)) continue;
          if (op.kind === 'outline' && (Number(ex) + Number(ey) + Number(ez)) < 2) continue;
          cs.set(ox + x, oy + y, oz + z, state);
          if (cs.size > DESIGN_LIMITS.maxBlocks) throw new Error('The design is too large to build.');
        }
      }
    }
  }
  return cs;
}
