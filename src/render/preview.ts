// Library item preview: the item on its own, with its corner block (where it's placed: the
// selection's corner), the X/Y/Z axes and a ground grid, orbited with the mouse. Shown in the main view in place of the world.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Clip } from '../build/editor';
import { clipGeometry } from '../build/ghost';
import type { Vec3 } from '../library/library';

const BG = 0x1b1f27;

/** Solid mesh for a clip, with (0, 0, 0) at the clip's minimum corner. */
function itemMesh(clip: Clip): THREE.Mesh | null {
  const g = clipGeometry(clip, 0, 0, 0, true);
  return g ? new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true })) : null;
}

function disposeTree(o: THREE.Object3D): void {
  o.traverse((c) => {
    if (c instanceof THREE.Mesh || c instanceof THREE.LineSegments || c instanceof THREE.Line) {
      c.geometry.dispose();
      const m = c.material as THREE.Material | THREE.Material[];
      (Array.isArray(m) ? m : [m]).forEach((x) => x.dispose());
    }
  });
}

interface AxisLabel { el: HTMLDivElement; at: THREE.Vector3 }

export class PreviewScene {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(50, 1, 0.1, 4000);
  readonly controls: OrbitControls;
  private item = new THREE.Group(); // the blocks, offset so the anchor block sits at the origin
  private guides = new THREE.Group(); // axes + grid, rebuilt per item size
  private anchorBox: THREE.LineSegments;
  private layer: HTMLDivElement;
  private labels: AxisLabel[] = [];
  private clip: Clip | null = null;
  private anchor: Vec3 = { x: 0, y: 0, z: 0 };

  constructor(dom: HTMLElement, private container: HTMLElement) {
    this.scene.background = new THREE.Color(BG);
    this.controls = new OrbitControls(this.camera, dom);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.screenSpacePanning = true;
    this.controls.enabled = false;

    // The anchor block: a gold outline drawn on top of everything, plus a faint fill.
    const box = new THREE.BoxGeometry(1.06, 1.06, 1.06);
    this.anchorBox = new THREE.LineSegments(new THREE.EdgesGeometry(box),
      new THREE.LineBasicMaterial({ color: 0xffe066, depthTest: false, transparent: true }));
    this.anchorBox.renderOrder = 20;
    const fill = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.35, depthTest: false, depthWrite: false }));
    fill.renderOrder = 19;
    this.anchorBox.add(fill);
    this.anchorBox.position.set(0.5, 0.5, 0.5);

    this.scene.add(this.item, this.guides, this.anchorBox);

    this.layer = document.createElement('div');
    this.layer.className = 'labels preview-labels';
    this.layer.hidden = true;
    container.appendChild(this.layer);
  }

  setActive(on: boolean): void {
    this.controls.enabled = on;
    this.layer.hidden = !on;
  }

  /** Shows an item. `frame` resets the camera to look at it. */
  setItem(clip: Clip, anchor: Vec3, frame = true): void {
    if (clip !== this.clip) {
      for (const c of [...this.item.children]) { this.item.remove(c); disposeTree(c); }
      const mesh = itemMesh(clip);
      if (mesh) this.item.add(mesh);
      this.clip = clip;
    }
    this.setAnchor(anchor);
    if (frame) this.frame();
  }

  setAnchor(a: Vec3): void {
    this.anchor = { ...a };
    this.item.position.set(-a.x, -a.y, -a.z);
    this.buildGuides();
  }

  /** Points the camera at the whole item from the south-east, slightly above. */
  frame(): void {
    const c = this.clip;
    if (!c) return;
    const a = this.anchor;
    const center = new THREE.Vector3(c.sx / 2 - a.x, c.sy / 2 - a.y, c.sz / 2 - a.z);
    const r = Math.max(4, Math.hypot(c.sx, c.sy, c.sz) / 2);
    const dist = r / Math.sin(THREE.MathUtils.degToRad(this.camera.fov / 2)) * 1.05;
    this.controls.target.copy(center);
    this.camera.position.copy(center).add(new THREE.Vector3(0.75, 0.6, 1).normalize().multiplyScalar(dist));
    this.camera.near = Math.max(0.05, dist / 500);
    this.camera.far = dist * 20;
    this.camera.updateProjectionMatrix();
    this.controls.update();
  }

  /** Axes from the anchor (bottom middle of the anchor block) and a grid at its floor. */
  private buildGuides(): void {
    for (const c of [...this.guides.children]) { this.guides.remove(c); disposeTree(c); }
    for (const l of this.labels) l.el.remove();
    this.labels = [];
    const c = this.clip;
    if (!c) return;
    const a = this.anchor;
    const o = new THREE.Vector3(0.5, 0, 0.5);

    // Grid on the ground plane, covering the item plus a margin, lines on block edges.
    const minX = -a.x - 3, maxX = c.sx - a.x + 3, minZ = -a.z - 3, maxZ = c.sz - a.z + 3;
    const size = Math.ceil(Math.max(maxX - minX, maxZ - minZ) / 2) * 2;
    const grid = new THREE.GridHelper(size, size, 0x556070, 0x343a48);
    grid.position.set(Math.round((minX + maxX) / 2), 0, Math.round((minZ + maxZ) / 2));
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.8;
    this.guides.add(grid);

    // Axis lengths reach past the item on each side.
    const len = (lo: number, hi: number) => [Math.max(2, -lo + 2), Math.max(2, hi + 2)];
    const [xn, xp] = len(-a.x, c.sx - a.x);
    const [yn, yp] = len(-a.y, c.sy - a.y);
    const [zn, zp] = len(-a.z, c.sz - a.z);
    const axis = (dir: THREE.Vector3, pos: number, neg: number, color: number, plus: string, minus: string) => {
      const head = Math.min(1.2, pos * 0.25);
      const arrow = new THREE.ArrowHelper(dir, o, pos, color, head, head * 0.5);
      arrow.traverse((m) => {
        const mat = (m as THREE.Mesh).material as THREE.Material | undefined;
        if (mat) { mat.depthTest = false; mat.transparent = true; }
        m.renderOrder = 18;
      });
      const back = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([o, o.clone().addScaledVector(dir, -neg)]),
        new THREE.LineDashedMaterial({ color, dashSize: 0.4, gapSize: 0.3, depthTest: false, transparent: true, opacity: 0.7 }),
      );
      back.computeLineDistances();
      back.renderOrder = 18;
      this.guides.add(arrow, back);
      this.label(plus, o.clone().addScaledVector(dir, pos + 0.6), color);
      if (minus) this.label(minus, o.clone().addScaledVector(dir, -neg - 0.6), color, true);
    };
    axis(new THREE.Vector3(1, 0, 0), xp, xn, 0xff6b6b, '+X · East', 'West');
    axis(new THREE.Vector3(0, 1, 0), yp, yn, 0x7ddc6f, '+Y · Up', '');
    axis(new THREE.Vector3(0, 0, 1), zp, zn, 0x5aa9ff, '+Z · South', 'North');
    this.label('Corner', new THREE.Vector3(0.5, 1.4, 0.5), 0xffe066);
  }

  private label(text: string, at: THREE.Vector3, color: number, faint = false): void {
    const el = document.createElement('div');
    el.className = `label axis-label${faint ? ' faint' : ''}`;
    el.style.setProperty('--c', `#${color.toString(16).padStart(6, '0')}`);
    el.textContent = text;
    this.layer.appendChild(el);
    this.labels.push({ el, at });
  }

  resize(w: number, h: number): void {
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  render(renderer: THREE.WebGLRenderer): void {
    this.controls.update();
    renderer.render(this.scene, this.camera);
    const w = this.container.clientWidth, h = this.container.clientHeight;
    const v = new THREE.Vector3();
    for (const l of this.labels) {
      v.copy(l.at).project(this.camera);
      const off = v.z > 1;
      l.el.hidden = off;
      if (!off) l.el.style.transform = `translate(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px) translate(-50%, -50%)`;
    }
  }

  /** The item block under a screen point (relative to the item's minimum corner), or null. */
  pick(sx: number, sy: number): Vec3 | null {
    const mesh = this.item.children[0];
    if (!mesh) return null;
    const w = this.container.clientWidth, h = this.container.clientHeight;
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((sx / w) * 2 - 1, -(sy / h) * 2 + 1), this.camera);
    const hit = ray.intersectObject(mesh, false)[0];
    if (!hit || !hit.face) return null;
    const p = hit.point.clone().sub(this.item.position).addScaledVector(hit.face.normal, -0.5);
    return { x: Math.floor(p.x), y: Math.floor(p.y), z: Math.floor(p.z) };
  }
}

/** Renders a small picture of an item for the library list (PNG data URL). */
export function renderThumbnail(renderer: THREE.WebGLRenderer, clip: Clip, w = 160, h = 120): string {
  const mesh = itemMesh(clip);
  if (!mesh) return '';
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BG);
  scene.add(mesh);
  const camera = new THREE.PerspectiveCamera(40, w / h, 0.1, 4000);
  const center = new THREE.Vector3(clip.sx / 2, clip.sy / 2, clip.sz / 2);
  const r = Math.max(2, Math.hypot(clip.sx, clip.sy, clip.sz) / 2);
  const dist = r / Math.sin(THREE.MathUtils.degToRad(20)) * 0.95;
  camera.position.copy(center).add(new THREE.Vector3(0.75, 0.6, 1).normalize().multiplyScalar(dist));
  camera.far = dist * 4;
  camera.lookAt(center);
  camera.updateProjectionMatrix();

  const target = new THREE.WebGLRenderTarget(w, h);
  target.texture.colorSpace = THREE.SRGBColorSpace; // match how the screen looks
  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  renderer.render(scene, camera);
  const px = new Uint8Array(w * h * 4);
  renderer.readRenderTargetPixels(target, 0, 0, w, h, px);
  renderer.setRenderTarget(prev);
  target.dispose();
  disposeTree(mesh);

  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) img.data.set(px.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4); // WebGL rows are bottom-up
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL('image/png');
}
