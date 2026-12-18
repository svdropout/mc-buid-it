// The Opus plan saved with an AI-generated library item: what the player asked for, and the
// design (title, description, operations) Opus wrote. The item's blocks are rendered from the
// plan, so editing the plan and saving re-renders the item.
//
// Operations are edited as text, one per line:
//   kind  x1 y1 z1  x2 y2 z2  block
// e.g. "fill 0 0 0 14 0 12 minecraft:stone_bricks". Coordinates are inside the area the design
// was made for (x 0..w-1, y 0..h-1, z 0..d-1). Blank lines and lines starting with # are ignored.

import type { Clip } from '../build/editor';
import { designChanges, Design, DESIGN_LIMITS, IMAGE_LIMITS, isDesignImage, OpKind, parseBlockInput, sanitizeDesign, type DesignImage, type DesignOp } from '../build/design';
import { isAirState } from '../world/state';

export interface SavedPlan {
  version: 1;
  /** What the player typed. */
  prompt: string;
  model: string;
  /** When Opus made it (ms). */
  created: number;
  /** Last edit (ms), if it was edited. */
  edited?: number;
  /** The area it was designed for: width (x), depth (z), height (y). */
  w: number; d: number; h: number;
  /**
   * Which blocks of that area were selected, as run lengths over (y * d + z) * w + x,
   * alternating outside/inside and starting with outside. Null: the whole box.
   */
  mask: number[] | null;
  design: Design;
  /** Reference pictures sent with the request, if any (smaller copies). */
  images?: DesignImage[];
}

// ---- selection mask ------------------------------------------------------------------

export function encodeMask(mask: Uint8Array): number[] | null {
  if (mask.every((v) => v === 1)) return null;
  const runs: number[] = [];
  let cur = 0, n = 0;
  for (const v of mask) {
    const bit = v === 1 ? 1 : 0;
    if (bit === cur) n++;
    else { runs.push(n); cur = bit; n = 1; }
  }
  runs.push(n);
  return runs;
}

function decodeMask(runs: number[], size: number): Uint8Array {
  const mask = new Uint8Array(size);
  let i = 0, bit = 0;
  for (const n of runs) {
    if (bit) mask.fill(1, i, Math.min(size, i + n));
    i += n; bit ^= 1;
  }
  return mask;
}

/** The "inside the selection" test for a plan's area. */
function keeper(plan: SavedPlan): (x: number, y: number, z: number) => boolean {
  const { w, d, h } = plan;
  const mask = plan.mask ? decodeMask(plan.mask, w * d * h) : null;
  return (x, y, z) => x >= 0 && y >= 0 && z >= 0 && x < w && y < h && z < d && (!mask || mask[(y * d + z) * w + x] === 1);
}

// ---- rendering -----------------------------------------------------------------------

/**
 * The plan's blocks as a library clip the size of the area it was designed for. Not cropped:
 * the air a design carves (rooms, caves, cleared ground) is part of it, so placing the item
 * reproduces the design. Blocks the plan doesn't touch aren't in the clip and stay as they are.
 */
export function renderPlan(plan: SavedPlan): { clip: Clip; count: number } {
  const cs = designChanges(plan.design, 0, 0, 0, keeper(plan));
  const { positions, after } = cs.build();
  let count = 0;
  for (const i of after.idx) if (!isAirState(after.palette[i])) count++;
  return { clip: { sx: plan.w, sy: plan.h, sz: plan.d, positions, blocks: after }, count };
}

// ---- text form -----------------------------------------------------------------------

const KINDS = OpKind.options as readonly string[];

/** One operation per line, columns lined up. */
export function opsToText(ops: DesignOp[]): string {
  const rows = ops.map((o) => [o.kind, o.x1, o.y1, o.z1, o.x2, o.y2, o.z2, o.kind === 'clear' ? '' : o.block].map(String));
  const width = (c: number) => Math.max(...rows.map((r) => r[c].length), 1);
  const widths = [0, 1, 2, 3, 4, 5, 6].map(width);
  const pad = (r: string[]) => r.map((v, c) => (c < 7 ? (c === 0 ? v.padEnd(widths[c]) : v.padStart(widths[c])) : v));
  return rows.map((r) => {
    const p = pad(r);
    return `${p[0]}  ${p[1]} ${p[2]} ${p[3]}  ${p[4]} ${p[5]} ${p[6]}  ${p[7]}`.trimEnd();
  }).join('\n');
}

/** Reads the text form back. Throws with the line numbers of any problems. */
export function textToOps(text: string, w: number, d: number, h: number): DesignOp[] {
  const ops: DesignOp[] = [];
  const problems: string[] = [];
  text.split('\n').forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const fail = (why: string) => { problems.push(`Line ${i + 1}: ${why}`); };
    const parts = line.split(/\s+/);
    const kind = parts[0].toLowerCase();
    if (!KINDS.includes(kind)) return fail(`"${parts[0]}" isn't an operation (use ${KINDS.join(', ')}).`);
    const nums = parts.slice(1, 7).map(Number);
    if (nums.length < 6 || !nums.every(Number.isInteger)) return fail('needs six whole numbers: x1 y1 z1 x2 y2 z2.');
    const [x1, y1, z1, x2, y2, z2] = nums;
    const limits: [string, number, number][] = [['x1', x1, w], ['y1', y1, h], ['z1', z1, d], ['x2', x2, w], ['y2', y2, h], ['z2', z2, d]];
    for (const [name, v, n] of limits) if (v < 0 || v >= n) return fail(`${name} = ${v} is outside the area (${name[0]} 0–${n - 1}).`);
    let block = parts.slice(7).join('');
    if (kind === 'clear') block = 'minecraft:air';
    else if (!block) return fail('needs a block, e.g. minecraft:stone.');
    else {
      try { block = parseBlockInput(block); } catch (err) { return fail((err as Error).message); }
    }
    ops.push({ kind: kind as DesignOp['kind'], x1, y1, z1, x2, y2, z2, block });
  });
  if (problems.length) {
    const more = problems.length > 8 ? `\n…and ${problems.length - 8} more.` : '';
    throw new Error(problems.slice(0, 8).join('\n') + more);
  }
  if (!ops.length) throw new Error('The plan has no operations.');
  if (ops.length > DESIGN_LIMITS.maxOps) throw new Error(`A plan can have at most ${DESIGN_LIMITS.maxOps.toLocaleString()} operations (this one has ${ops.length.toLocaleString()}).`);
  return ops;
}

// ---- checking plans from outside (backup files, the account) ---------------------------

/** Keeps only a well-formed plan; throws if it isn't one. */
/** A plan's reference pictures, checked (and from the single `image` older plans had). */
function planImages(p: Partial<SavedPlan> & { image?: unknown }): { images?: DesignImage[] } {
  const raw: unknown[] = Array.isArray(p.images) ? p.images : p.image ? [p.image] : [];
  const images = raw.filter((i): i is DesignImage => isDesignImage(i, IMAGE_LIMITS.keepChars))
    .slice(0, IMAGE_LIMITS.maxImages).map((i) => ({ mediaType: i.mediaType, data: i.data }));
  return images.length ? { images } : {};
}

export function cleanPlan(raw: unknown): SavedPlan {
  const p = (raw ?? {}) as Partial<SavedPlan>;
  const int = (v: unknown, lo: number, hi: number) => {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < lo || v > hi) throw new Error('Bad plan size');
    return v;
  };
  const w = int(p.w, 1, DESIGN_LIMITS.maxSide), d = int(p.d, 1, DESIGN_LIMITS.maxSide), h = int(p.h, 1, DESIGN_LIMITS.maxHeight);
  const parsed = Design.safeParse(p.design);
  if (!parsed.success) throw new Error('Bad plan design');
  const { design } = sanitizeDesign(parsed.data, w, d, h);
  let mask: number[] | null = null;
  if (Array.isArray(p.mask)) {
    if (!p.mask.every((n) => Number.isInteger(n) && n >= 0) || p.mask.reduce((a, b) => a + b, 0) !== w * d * h) throw new Error('Bad plan mask');
    mask = p.mask;
  }
  const time = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
  return {
    version: 1,
    prompt: typeof p.prompt === 'string' ? p.prompt.slice(0, 4000) : '',
    model: typeof p.model === 'string' ? p.model.slice(0, 80) : '',
    created: time(p.created) ?? Date.now(),
    edited: time(p.edited),
    w, d, h, mask,
    ...planImages(p),
    design: { title: design.title.slice(0, 200), description: design.description.slice(0, 2000), operations: design.operations },
  };
}
