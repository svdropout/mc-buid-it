// The structure format Opus returns and the limits on it. Shared by the server (dev server and
// the hosted /api/design function) and the browser, so it only imports what the server can load.
// Imports here use .js extensions so the hosted function can load them as plain ES modules.

import { z } from 'zod';
import { AIR, normalizeState } from '../world/state.js';

export const OpKind = z.enum(['fill', 'hollow', 'walls', 'outline', 'clear', 'ellipsoid', 'cylinder']);

export const DesignOp = z.object({
  kind: OpKind.describe(
    'fill = solid box; hollow = box shell with air inside; walls = the four vertical sides only; ' +
      'outline = the 12 edges only; clear = set the box to air; ' +
      'ellipsoid = the ellipsoid that fits inside the box; cylinder = the vertical cylinder that fits inside the box',
  ),
  x1: z.number().int(), y1: z.number().int(), z1: z.number().int(),
  x2: z.number().int(), y2: z.number().int(), z2: z.number().int(),
  block: z.string().describe('Block state, e.g. "minecraft:oak_stairs[facing=north,half=bottom]". Ignored for clear.'),
});

export const Design = z.object({
  title: z.string().describe('Short name for the build'),
  description: z.string().describe('One or two sentences describing the design'),
  operations: z.array(DesignOp).describe('Applied in order; later operations overwrite earlier ones'),
});

export type DesignOp = z.infer<typeof DesignOp>;
export type Design = z.infer<typeof Design>;

/** What the browser sends to /api/design. */
export interface DesignRequest {
  prompt: string;
  /** Size of the selected volume's bounding box: width (X), depth (Z), height (Y). */
  w: number; d: number; h: number;
  /**
   * Per column (row-major, z then x): the y of the top ground block relative to the
   * bottom of the volume. -1 = ground is just below the volume; >= h = buried column.
   */
  terrain: number[];
  /** Most common ground blocks at the surface, e.g. ["grass block", "dirt"]. */
  ground: string[];
  /** What the volume holds now, e.g. ["stone 61%", "air 30%"]. */
  contents: string[];
  /** Plain-language description of the selection shape, if it isn't the whole box. */
  shape: string;
  /** Which side of the volume faces the player, for the entrance. */
  facing: 'north' | 'south' | 'east' | 'west';
  dimension: string;
}

/** Streamed back from /api/design as one JSON object per line. */
export type DesignEvent =
  | { type: 'progress'; phase: 'thinking' | 'writing'; chars: number; seconds: number }
  | { type: 'result'; design: Design; usage: { input: number; output: number }; quota?: DesignQuota }
  | { type: 'error'; message: string };

/** Opus designs used today by the signed-in user (only when sign-in is required). */
export interface DesignQuota { used: number; limit: number }

export const DESIGN_LIMITS = { maxSide: 64, maxHeight: 96, maxOps: 4000, maxBlocks: 400_000 };

const STATE_RE = /^(minecraft:)?[a-z0-9_]+(\[[a-z0-9_]+=[a-z0-9_]+(,[a-z0-9_]+=[a-z0-9_]+)*\])?$/;

/** Turns what someone typed ("Oak Planks", "stone", "oak_stairs[facing=north]") into a block state. */
export function parseBlockInput(input: string): string {
  const t = input.trim().toLowerCase().replace(/\s+/g, '_');
  if (!t) throw new Error('Type a block to fill with, e.g. stone or oak_planks.');
  if (!STATE_RE.test(t)) throw new Error(`"${input}" isn't a valid block name.`);
  return normalizeState(t);
}

/** Keeps operations inside the build area and drops malformed ones. */
export function sanitizeDesign(d: Design, w: number, dd: number, h: number): { design: Design; dropped: number } {
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));
  let dropped = 0;
  const ops: DesignOp[] = [];
  for (const op of d.operations.slice(0, DESIGN_LIMITS.maxOps)) {
    const block = op.kind === 'clear' ? AIR : op.block.trim().toLowerCase().replace(/\s+/g, '');
    if (!STATE_RE.test(block)) { dropped++; continue; }
    const fix = (a: number, b: number, lo: number, hi: number): [number, number] => {
      const [p, q] = a <= b ? [a, b] : [b, a];
      return [clamp(p, lo, hi), clamp(q, lo, hi)];
    };
    const [x1, x2] = fix(op.x1, op.x2, 0, w - 1);
    const [y1, y2] = fix(op.y1, op.y2, 0, h - 1);
    const [z1, z2] = fix(op.z1, op.z2, 0, dd - 1);
    ops.push({ ...op, block: normalizeState(block), x1, y1, z1, x2, y2, z2 });
  }
  dropped += Math.max(0, d.operations.length - DESIGN_LIMITS.maxOps);
  return { design: { ...d, operations: ops }, dropped };
}
