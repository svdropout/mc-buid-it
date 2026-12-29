// What Build mode draws in the world, the same as the mod (client/SelectionRenderer.java): the
// block you'd click, its colours inverted under a see-through white, and the selection, both with
// a heavy white outline on a faint dark edge. The anchor (the clicked corner) is tinted yellow and
// the other corners cyan; those tints show faintly through blocks too.

import * as THREE from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { anchorOf, cornersOf, targetFaces, type Box, type Facing, type Point } from '../build/box';

/** Outline widths in pixels, and how much wider the dark edge under them is. */
const SELECTION_WIDTH = 3.5, ANCHOR_WIDTH = 2.25, EDGE_EXTRA = 2;
/** How much white goes over the inverted target. */
const TARGET_WHITE = 0.25;

const UNIT = new THREE.BoxGeometry(1, 1, 1);
const UNIT_EDGES = new LineSegmentsGeometry().fromEdgesGeometry(new THREE.EdgesGeometry(UNIT));

const line = (color: number, linewidth: number, opacity: number) =>
  new LineMaterial({ color, linewidth, opacity, transparent: true, depthWrite: false });
const dark = (width: number) => line(0x0d0d0d, width + EDGE_EXTRA, 0.45);
const SELECTION_LINES = [dark(SELECTION_WIDTH), line(0xffffff, SELECTION_WIDTH, 1)];
const ANCHOR_LINES = [dark(ANCHOR_WIDTH), line(0xffd933, ANCHOR_WIDTH, 1)];

/** A tint where the block is in view, and a fainter one where something is in front of it. */
const tint = (color: number, opacity: number, through: number) => [
  new THREE.MeshBasicMaterial({ color, transparent: true, opacity: through, depthWrite: false, depthTest: false, fog: false }),
  new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, fog: false }),
];
const ANCHOR_TINT = tint(0xffd91a, 0.4, 0.16), CORNER_TINT = tint(0x1ae6ff, 0.3, 0.1);

/** Only the sides facing you: inverting a near and a far side would cancel out. */
const near = { transparent: true, depthWrite: false, fog: false, side: THREE.FrontSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 };
const INVERT = new THREE.MeshBasicMaterial({
  ...near, color: 0xffffff,
  blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
  blendSrc: THREE.OneMinusDstColorFactor, blendDst: THREE.ZeroFactor,
  blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
});
const WHITE = new THREE.MeshBasicMaterial({ ...near, color: 0xffffff, opacity: TARGET_WHITE });

function fit<T extends THREE.Object3D>(o: T, b: Box, grow: number): T {
  o.position.set(b.x + b.sx / 2, b.y + b.sy / 2, b.z + b.sz / 2);
  o.scale.set(b.sx + grow * 2, b.sy + grow * 2, b.sz + grow * 2);
  return o;
}

function meshes(b: Box, grow: number, materials: THREE.Material[], order: number): THREE.Object3D[] {
  return materials.map((m, i) => {
    const o = fit(new THREE.Mesh(UNIT, m), b, grow);
    o.renderOrder = order + i;
    return o;
  });
}

function outline(b: Box, grow: number, materials: LineMaterial[], order: number): THREE.Object3D[] {
  return materials.map((m, i) => {
    const o = fit(new LineSegments2(UNIT_EDGES, m), b, grow);
    o.renderOrder = order + i;
    return o;
  });
}

const blockBox = (p: Point): Box => ({ x: p.x, y: p.y, z: p.z, sx: 1, sy: 1, sz: 1 });

export class SelectionOverlay {
  readonly group = new THREE.Group();
  private selection = new THREE.Group();
  private target = new THREE.Group();
  private faces: THREE.Object3D[];
  private targetAt: Point | null = null;

  constructor() {
    const unit = { x: 0, y: 0, z: 0, sx: 1, sy: 1, sz: 1 };
    // Before the tints, so the anchor stays yellow and the corners cyan when you aim at them.
    this.faces = meshes(unit, 0.005, [INVERT, WHITE], 3);
    this.target.add(...this.faces, ...outline(unit, 0.005, SELECTION_LINES, 9));
    this.target.visible = false;
    this.group.add(this.selection, this.target);
  }

  setSelection(b: Box | null, facing: Facing): void {
    this.selection.clear(); // the shapes and materials are shared, so there's nothing to dispose
    if (!b) return;
    const a = anchorOf(b, facing);
    for (const c of cornersOf(b)) {
      if (c.x !== a.x || c.y !== a.y || c.z !== a.z) this.selection.add(...meshes(blockBox(c), 0.015, CORNER_TINT, 5));
    }
    this.selection.add(
      ...meshes(blockBox(a), 0.02, ANCHOR_TINT, 7),
      ...outline(b, 0.01, SELECTION_LINES, 9),
      ...outline(blockBox(a), 0.02, ANCHOR_LINES, 11),
    );
  }

  setTarget(p: Point | null): void {
    this.targetAt = p;
    this.target.visible = !!p;
    if (p) this.target.position.set(p.x, p.y, p.z);
  }

  /** Every frame: up close, the target is only outlined. */
  update(eye: Point): void {
    if (!this.targetAt) return;
    const on = targetFaces(eye, this.targetAt);
    for (const f of this.faces) f.visible = on;
  }
}
