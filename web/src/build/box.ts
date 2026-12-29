// The selection box, the same as the mod's (edit/Box.java): it's placed by its anchor, the
// clicked corner, which is the lower front right one seen from where you were facing, and grows
// to your left, up and away from you. shared/tests/selection-box.json checks both.

export type Facing = 'north' | 'east' | 'south' | 'west';
export interface Point { x: number; y: number; z: number }
export interface Box extends Point { sx: number; sy: number; sz: number }

const AHEAD: Record<Facing, [number, number]> = { north: [0, -1], east: [1, 0], south: [0, 1], west: [-1, 0] };
const FACINGS: Facing[] = ['north', 'east', 'south', 'west'];

/** The compass direction nearest a yaw in degrees clockwise from north. */
export function facingFromYaw(yaw: number): Facing {
  return FACINGS[((Math.round(yaw / 90) % 4) + 4) % 4];
}

export const ahead = (f: Facing): Point => ({ x: AHEAD[f][0], y: 0, z: AHEAD[f][1] });
/** A quarter turn counter-clockwise from ahead. (|| 0 avoids -0.) */
export const toLeft = (f: Facing): Point => ({ x: AHEAD[f][1] || 0, y: 0, z: -AHEAD[f][0] || 0 });

/** The box whose anchor is `a`: `w` to the left, `h` up and `d` away. */
export function boxFromAnchor(a: Point, f: Facing, w: number, h: number, d: number): Box {
  const l = toLeft(f), o = ahead(f);
  const ex = l.x * (w - 1) + o.x * (d - 1), ez = l.z * (w - 1) + o.z * (d - 1);
  return {
    x: a.x + Math.min(0, ex), y: a.y, z: a.z + Math.min(0, ez),
    sx: Math.abs(ex) + 1, sy: h, sz: Math.abs(ez) + 1,
  };
}

/** Width (to your left), height and depth (away from you) of a box seen facing `f`. */
export function relDims(b: Box, f: Facing): [number, number, number] {
  return f === 'north' || f === 'south' ? [b.sx, b.sy, b.sz] : [b.sz, b.sy, b.sx];
}

/** The anchor of a box seen facing `f`: its lower front right corner block. */
export function anchorOf(b: Box, f: Facing): Point {
  const l = toLeft(f), o = ahead(f);
  return { x: l.x + o.x > 0 ? b.x : b.x + b.sx - 1, y: b.y, z: l.z + o.z > 0 ? b.z : b.z + b.sz - 1 };
}

/** Where something of this size goes so it starts at the box's anchor and grows the same way. */
export function placeAtAnchor(b: Box, f: Facing, sx: number, sy: number, sz: number): Box {
  const [w, h, d] = relDims({ x: 0, y: 0, z: 0, sx, sy, sz }, f);
  return boxFromAnchor(anchorOf(b, f), f, w, h, d);
}

/** The block your feet end up in after flying back to a box, and which way you look. */
export interface BoxView extends Point { yaw: number; pitch: number }
/** Eyes are this far above your feet. */
export const EYE_HEIGHT = 1.62;

/**
 * Where to look at a box from: a few blocks out from its front (the side you faced it from), a
 * little above, at its middle, so all of it is in view. Yaw is clockwise from north and pitch
 * up, in degrees. The mod does the same (Box.viewFrom).
 */
export function viewOf(b: Box, f: Facing): BoxView {
  const cx = b.x + b.sx / 2, cy = b.y + b.sy / 2, cz = b.z + b.sz / 2;
  const [w, h, d] = relDims(b, f), o = ahead(f);
  const back = Math.max(3, Math.ceil(Math.max(w, h) * 0.8));
  const x = Math.floor(cx - o.x * (d / 2 + back)), z = Math.floor(cz - o.z * (d / 2 + back));
  const y = Math.floor(b.y + Math.max(1, h * 0.5 + back * 0.35));
  const dx = cx - (x + 0.5), dy = cy - (y + EYE_HEIGHT), dz = cz - (z + 0.5);
  const deg = 180 / Math.PI;
  return { x, y, z, yaw: (Math.atan2(dx, -dz) * deg + 360) % 360, pitch: Math.atan2(dy, Math.hypot(dx, dz)) * deg };
}

/** The blocks at the corners, each once: 8, or fewer when the box is 1 block thick somewhere. */
export function cornersOf(b: Box): Point[] {
  const out = new Map<string, Point>();
  for (let i = 0; i < 8; i++) {
    const p = { x: i & 1 ? b.x + b.sx - 1 : b.x, y: i & 2 ? b.y + b.sy - 1 : b.y, z: i & 4 ? b.z + b.sz - 1 : b.z };
    out.set(`${p.x},${p.y},${p.z}`, p);
  }
  return [...out.values()];
}

/** The block's sides are tinted from the third block out; any closer they'd fill the view and flash. */
export const TARGET_FACES_FROM = 2;

export function targetFaces(eye: Point, block: Point): boolean {
  const gap = (e: number, b: number) => Math.max(b - e, 0, e - (b + 1));
  return Math.hypot(gap(eye.x, block.x), gap(eye.y, block.y), gap(eye.z, block.z)) >= TARGET_FACES_FROM;
}
