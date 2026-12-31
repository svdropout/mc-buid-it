// The structure format Opus returns and the limits on it. Shared by the server (dev server and
// the hosted /api/design function) and the browser, so it only imports what the server can load.
// Imports here use .js extensions so the hosted function can load them as plain ES modules.

import { z } from 'zod';
import { AIR, normalizeState } from '../world/state.js';

export const OpKind = z.enum(['fill', 'hollow', 'walls', 'outline', 'clear', 'ellipsoid', 'cylinder', 'stairs']);

export const DesignOp = z.object({
  kind: OpKind.describe(
    'fill = solid box; hollow = box shell with air inside; walls = the four vertical sides only; ' +
      'outline = the 12 edges only; clear = set the box to air; ' +
      'ellipsoid = the ellipsoid that fits inside the box; cylinder = the vertical cylinder that fits inside the box; ' +
      'stairs = a walkable flight of stairs climbing one block per step toward the block\'s facing, from y1 up to and ' +
      'including y2 (placed after all other operations, with headroom cleared above it)',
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

/** What a user can choose for AI designs (the mod's OpusDesigner has the same). */
export const AI_EFFORTS = ['medium', 'high'] as const;
export type AiEffort = typeof AI_EFFORTS[number];
export const TOKEN_LIMITS = [32_000, 64_000, 128_000];
export const DEFAULT_TOKENS = 128_000;
/** The most a design's output can cost at a token limit, e.g. "$2.56" ($20 for a million tokens). */
export const maxCost = (tokens: number): string => `$${(tokens / 1e6 * 20).toFixed(2)}`;

/** What the browser sends to /api/design. */
/** A reference picture sent with a design request (base64, no data: prefix). */
export interface DesignImage {
  mediaType: 'image/jpeg' | 'image/png';
  data: string;
}

/** Limits for reference pictures: longest side sent to Opus, and most base64 characters. */
export const IMAGE_LIMITS = { maxImages: 3, maxEdge: 1568, maxChars: 5_000_000, keepEdge: 768, keepChars: 1_500_000 };

/** True when v is a reference picture the server and library accept (at most maxChars of base64). */
export function isDesignImage(v: unknown, maxChars: number = IMAGE_LIMITS.maxChars): v is DesignImage {
  const i = v as DesignImage | null;
  return !!i && typeof i === 'object' && (i.mediaType === 'image/jpeg' || i.mediaType === 'image/png')
    && typeof i.data === 'string' && i.data.length > 0 && i.data.length <= maxChars && /^[A-Za-z0-9+/]+=*$/.test(i.data);
}

export interface DesignRequest {
  prompt: string;
  /** Optional pictures to take inspiration from (photos, sketches, screenshots), at most IMAGE_LIMITS.maxImages. */
  images?: DesignImage[];
  /** Older browsers sent a single picture this way; the server still accepts it. */
  image?: DesignImage;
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
  /** How much Claude thinks, and the most tokens it may use (thinking included). Left out: the first effort, the last limit. */
  effort?: AiEffort;
  maxTokens?: number;
  /** "Update existing blocks": what's in the box now (see build/existing.ts). Left out for a new build. */
  existing?: string;
}

/** Streamed back from /api/design as one JSON object per line. */
export type DesignEvent =
  | { type: 'progress'; phase: 'thinking' | 'writing'; chars: number; seconds: number }
  | { type: 'result'; design: Design; usage: { input: number; output: number }; quota?: DesignQuota }
  | { type: 'error'; message: string };

/** Opus designs used today by the signed-in user (only when sign-in is required). */
export interface DesignQuota { used: number; limit: number }

/**
 * Most characters of existing blocks sent with a request: a third of the mod's limit, as designs
 * here are paid for by the site.
 */
export const MAX_EXISTING = 100_000;

export const DESIGN_LIMITS = { maxSide: 64, maxHeight: 96, maxOps: 4000, maxBlocks: 400_000 };

const STATE_RE = /^(minecraft:)?[a-z0-9_]+(\[[a-z0-9_]+=[a-z0-9_]+(,[a-z0-9_]+=[a-z0-9_]+)*\])?$/;

/** Turns what someone typed ("Oak Planks", "stone", "oak_stairs[facing=north]") into a block state. */
export function parseBlockInput(input: string): string {
  const t = input.trim().toLowerCase().replace(/\s+/g, '_');
  if (!t) throw new Error('Type a block to fill with, e.g. stone or oak_planks.');
  if (!STATE_RE.test(t)) throw new Error(`"${input}" isn't a valid block name.`);
  return normalizeState(t);
}

/** Which way a stairs block faces (the way the flight climbs), or null. */
export function stairFacing(block: string): 'north' | 'south' | 'east' | 'west' | null {
  const m = /[[,]facing=(north|south|east|west)[\],]/.exec(block);
  return m ? m[1] as 'north' | 'south' | 'east' | 'west' : null;
}

/** Air kept above each step of a flight, so players can walk up without hitting their heads. */
export const STAIR_HEADROOM = 3;

/**
 * The steps of a 'stairs' operation, relative to the build area: one per layer from y1 to y2,
 * moving one block toward the stair's facing each layer, starting at the box's low end. The run
 * length comes from the height, not the box, so the flight always reaches y2. The box's other
 * horizontal axis is the flight's width.
 */
export function stairSteps(op: DesignOp): { x: number; y: number; z: number }[] {
  const f = stairFacing(op.block);
  if (!f) return [];
  const steps: { x: number; y: number; z: number }[] = [];
  for (let k = 0; k <= op.y2 - op.y1; k++) {
    const y = op.y1 + k;
    if (f === 'east' || f === 'west') {
      const x = f === 'east' ? op.x1 + k : op.x2 - k;
      for (let z = op.z1; z <= op.z2; z++) steps.push({ x, y, z });
    } else {
      const z = f === 'south' ? op.z1 + k : op.z2 - k;
      for (let x = op.x1; x <= op.x2; x++) steps.push({ x, y, z });
    }
  }
  return steps;
}

/** Keeps operations inside the build area and drops malformed ones. */
export function sanitizeDesign(d: Design, w: number, dd: number, h: number): { design: Design; dropped: number } {
  const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(v)));
  let dropped = 0;
  const ops: DesignOp[] = [];
  for (const op of d.operations.slice(0, DESIGN_LIMITS.maxOps)) {
    const block = op.kind === 'clear' ? AIR : op.block.trim().toLowerCase().replace(/\s+/g, '');
    if (!STATE_RE.test(block)) { dropped++; continue; }
    // A flight needs a stairs block with a facing; anything else is drawn as a plain fill.
    const kind = op.kind === 'stairs' && !(/_stairs(\[|$)/.test(block) && stairFacing(block)) ? 'fill' : op.kind;
    const fix = (a: number, b: number, lo: number, hi: number): [number, number] => {
      const [p, q] = a <= b ? [a, b] : [b, a];
      return [clamp(p, lo, hi), clamp(q, lo, hi)];
    };
    const [x1, x2] = fix(op.x1, op.x2, 0, w - 1);
    const [y1, y2] = fix(op.y1, op.y2, 0, h - 1);
    const [z1, z2] = fix(op.z1, op.z2, 0, dd - 1);
    ops.push({ ...op, kind, block: normalizeState(block), x1, y1, z1, x2, y2, z2 });
  }
  dropped += Math.max(0, d.operations.length - DESIGN_LIMITS.maxOps);
  return { design: { ...d, operations: ops }, dropped };
}
