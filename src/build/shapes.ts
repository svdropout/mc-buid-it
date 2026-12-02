// Selection volumes: primitive shapes combined with add / subtract / intersect.

export type ShapeKind = 'box' | 'sphere' | 'cone' | 'pyramid' | 'cylinder';
export type ShapeOp = 'add' | 'subtract' | 'intersect';

export const SHAPE_LABELS: Record<ShapeKind, string> = {
  box: 'Rectangle', sphere: 'Sphere', cone: 'Cone', pyramid: 'Pyramid', cylinder: 'Cylinder',
};

export interface Shape {
  id: number;
  kind: ShapeKind;
  op: ShapeOp;
  /** Minimum corner (block coordinates). */
  x: number; y: number; z: number;
  /** Size in blocks along each axis. */
  sx: number; sy: number; sz: number;
  /** Cones and pyramids point up unless flipped. */
  flip: boolean;
}

/** Selected blocks as a bitmask over a bounding box. */
export interface Selection {
  x: number; y: number; z: number;
  sx: number; sy: number; sz: number;
  mask: Uint8Array; // index = (y * sz + z) * sx + x
  count: number;
}

export const MAX_SELECTION_VOLUME = 256 * 256 * 256;

/** Is the block at (px, py, pz) inside the shape? Tests block centers. */
export function inside(s: Shape, px: number, py: number, pz: number): boolean {
  const u = (px + 0.5 - s.x) / s.sx, v = (py + 0.5 - s.y) / s.sy, w = (pz + 0.5 - s.z) / s.sz;
  if (u < 0 || u > 1 || v < 0 || v > 1 || w < 0 || w > 1) return false;
  const a = 2 * u - 1, c = 2 * w - 1;
  const h = s.flip ? v : 1 - v; // 1 at the base, 0 at the tip
  switch (s.kind) {
    case 'box': return true;
    case 'sphere': { const b = 2 * v - 1; return a * a + b * b + c * c <= 1.0001; }
    case 'cylinder': return a * a + c * c <= 1.0001;
    case 'cone': return a * a + c * c <= h * h + 0.0001;
    case 'pyramid': return Math.abs(a) <= h + 0.0001 && Math.abs(c) <= h + 0.0001;
  }
}

export function selectionFromShapes(shapes: Shape[]): Selection | null {
  const adds = shapes.filter((s) => s.op === 'add');
  if (!adds.length) return null;
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (const s of adds) {
    x0 = Math.min(x0, s.x); y0 = Math.min(y0, s.y); z0 = Math.min(z0, s.z);
    x1 = Math.max(x1, s.x + s.sx); y1 = Math.max(y1, s.y + s.sy); z1 = Math.max(z1, s.z + s.sz);
  }
  const sx = x1 - x0, sy = y1 - y0, sz = z1 - z0;
  if (sx * sy * sz > MAX_SELECTION_VOLUME) throw new Error(`Selection is too big (${sx}×${sy}×${sz}). Keep it under ${MAX_SELECTION_VOLUME.toLocaleString()} blocks of bounding volume.`);
  const mask = new Uint8Array(sx * sy * sz);
  for (const s of shapes) {
    // Only loop over the part of the box this shape can touch (intersect touches everything).
    const lx0 = s.op === 'intersect' ? x0 : Math.max(x0, s.x), lx1 = s.op === 'intersect' ? x1 : Math.min(x1, s.x + s.sx);
    const ly0 = s.op === 'intersect' ? y0 : Math.max(y0, s.y), ly1 = s.op === 'intersect' ? y1 : Math.min(y1, s.y + s.sy);
    const lz0 = s.op === 'intersect' ? z0 : Math.max(z0, s.z), lz1 = s.op === 'intersect' ? z1 : Math.min(z1, s.z + s.sz);
    for (let y = ly0; y < ly1; y++) {
      for (let z = lz0; z < lz1; z++) {
        for (let x = lx0; x < lx1; x++) {
          const i = ((y - y0) * sz + (z - z0)) * sx + (x - x0);
          const hit = inside(s, x, y, z);
          if (s.op === 'add') { if (hit) mask[i] = 1; }
          else if (s.op === 'subtract') { if (hit) mask[i] = 0; }
          else if (!hit) mask[i] = 0;
        }
      }
    }
  }
  let count = 0;
  for (let i = 0; i < mask.length; i++) count += mask[i];
  return { x: x0, y: y0, z: z0, sx, sy, sz, mask, count };
}

/** World positions [x, y, z, ...] of every selected block. */
export function selectionPositions(sel: Selection): Int32Array {
  const out = new Int32Array(sel.count * 3);
  let n = 0;
  for (let y = 0; y < sel.sy; y++) {
    for (let z = 0; z < sel.sz; z++) {
      for (let x = 0; x < sel.sx; x++) {
        if (!sel.mask[(y * sel.sz + z) * sel.sx + x]) continue;
        out[n++] = sel.x + x; out[n++] = sel.y + y; out[n++] = sel.z + z;
      }
    }
  }
  return out;
}

/** Moves a selection's mask by an offset (used after moving blocks). */
export function offsetSelection(sel: Selection, dx: number, dy: number, dz: number): Selection {
  return { ...sel, x: sel.x + dx, y: sel.y + dy, z: sel.z + dz };
}
