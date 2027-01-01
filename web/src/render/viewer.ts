// 3D world view: fly camera, streaming chunk meshes, landmark labels, target beacon.

import * as THREE from 'three';
import { WorkerPool } from '../worker/pool';
import type { BlockPick, ChunkMesh, Dimension, MeshBuffers } from '../world/types';
import { CATEGORY, Landmark } from '../world/landmarks';
import type { PreviewScene } from './preview';
import { BlockOutlines } from './blockOutlines';
import { SelectionOverlay } from './selectionOverlay';
import type { Box, Facing, Point } from '../build/box';
import { isAirState } from '../world/state';

const SKY: Record<Dimension, number> = { overworld: 0x9cc4ff, nether: 0x3b1210, end: 0x17111f };

interface Loaded {
  group: THREE.Group;
  counts: Record<string, number>;
  version: number;
}

/** How far out Alt+right-click puts the selection's corner, as in the mod. */
const AIR_REACH = 4;

export interface CameraState {
  x: number; y: number; z: number;
  yaw: number; // degrees clockwise from north
  pitch: number;
  dim: Dimension;
}

export class Viewer {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(70, 1, 0.1, 4000);
  private chunkRoot = new THREE.Group();
  private overlays = new THREE.Group();
  private solidMat: THREE.MeshBasicMaterial;
  private waterMat: THREE.MeshBasicMaterial;

  dim: Dimension = 'overworld';
  renderDistance = 10;
  speed = 20; // blocks per second
  yaw = 0;
  pitch = -0.3;

  private available = new Set<string>();
  private loaded = new Map<string, Loaded>();
  private inflight = new Set<string>();
  private version = 0;
  private generation = 0; // bumps on world/dimension change to drop stale replies
  private keys = new Set<string>();
  private lastTick = 0;
  private lastChunkUpdate = 0;
  private countsDirty = false;

  private beacon: THREE.Mesh;
  private target: Landmark | null = null;
  private labelLayer: HTMLDivElement;
  private labels = new Map<string, HTMLDivElement>();
  landmarks: Landmark[] = [];
  visibleCats = new Set<string>();

  // Block picking: what's under the cursor (or the crosshair when the mouse is captured).
  private pointer = { x: 0, y: 0, inside: false };
  private pickBusy = false;
  private pickKey = '';
  private lastPickAt = 0;
  private raycaster = new THREE.Raycaster();
  private hoverBox: THREE.LineSegments;
  private selectBox: THREE.LineSegments;
  hovered: BlockPick | null = null;
  /** Called with the block under the cursor (null for none) and its screen position. */
  onHover?: (p: BlockPick | null, sx: number, sy: number) => void;
  /** Called when a block is clicked (without dragging), except in build mode. */
  onBlockClick?: (p: BlockPick | null) => void;
  /** Called in build mode with the block that's right-clicked (or tapped, on a touch screen). */
  onAnchorClick?: (p: BlockPick | null) => void;
  /** Called in build mode on Alt+right-click with the air block it points at. */
  onAirClick?: (p: Point) => void;
  /** Sees key presses first (not while typing); true if it was a shortcut, so it doesn't also fly. */
  onKey?: (e: KeyboardEvent) => boolean;
  private overlay = new SelectionOverlay();
  /** The block types outlined through walls (Blocks tab). */
  readonly outlines: BlockOutlines;
  private buildMode = false;

  /** When set, the view shows this library item preview instead of the world. */
  private preview: PreviewScene | null = null;
  /** Click (without dragging) while a preview is shown, in view pixels. */
  onPreviewClick?: (sx: number, sy: number) => void;

  onCounts?: (totals: Record<string, number>) => void;
  onFrame?: (s: CameraState) => void;
  onProgress?: (loaded: number, wanted: number) => void;

  constructor(private container: HTMLElement, private pool: WorkerPool) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    container.appendChild(this.renderer.domElement);

    this.solidMat = new THREE.MeshBasicMaterial({ vertexColors: true });
    this.waterMat = new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, opacity: 0.72, depthWrite: false,
    });
    this.outlines = new BlockOutlines(pool);
    this.scene.add(this.chunkRoot, this.overlays, this.overlay.group, this.outlines.group);
    this.camera.rotation.order = 'YXZ';

    this.beacon = new THREE.Mesh(
      new THREE.CylinderGeometry(0.6, 0.6, 600, 12, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide }),
    );
    this.beacon.visible = false;
    this.scene.add(this.beacon);

    const box = (color: number, opacity: number) => {
      const b = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(1.02, 1.02, 1.02)),
        new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthTest: false }),
      );
      b.renderOrder = 10;
      b.visible = false;
      // A faint fill makes the block stand out even when the outline is tiny.
      const fill = new THREE.Mesh(
        new THREE.BoxGeometry(1.02, 1.02, 1.02),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.28, depthTest: false, depthWrite: false }),
      );
      fill.renderOrder = 9;
      b.add(fill);
      this.scene.add(b);
      return b;
    };
    this.hoverBox = box(0xffffff, 0.9);
    this.selectBox = box(0xffe066, 1);

    this.labelLayer = document.createElement('div');
    this.labelLayer.className = 'labels';
    container.appendChild(this.labelLayer);

    this.setDimension('overworld');
    this.bindInput();
    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    this.renderer.setAnimationLoop((t) => this.tick(t));
  }

  // ---- public API ----------------------------------------------------------

  setDimension(dim: Dimension): void {
    this.dim = dim;
    this.scene.background = new THREE.Color(SKY[dim]);
    this.applyFog();
    this.clearChunks();
  }

  /** Chunks known to contain terrain in the current dimension, as "cx,cz". */
  addAvailable(chunks: number[]): void {
    for (let i = 0; i < chunks.length; i += 2) this.available.add(`${chunks[i]},${chunks[i + 1]}`);
    this.lastChunkUpdate = 0;
  }

  resetWorld(): void {
    this.available.clear();
    this.clearChunks();
    this.setTarget(null);
  }

  setRenderDistance(n: number): void {
    this.renderDistance = n;
    this.applyFog();
    this.lastChunkUpdate = 0;
  }

  /** Call after hidden blocks or the cut height change: every loaded chunk gets rebuilt. */
  invalidateMeshes(): void {
    this.version++;
    this.pickKey = ''; // what's under the cursor may have changed
    this.lastChunkUpdate = 0;
  }

  /** Rebuild only the chunks an edit touched, plus neighbours (their border faces may change). */
  invalidateChunks(dim: Dimension, positions: Int32Array): void {
    if (dim !== this.dim) return;
    const base = new Set<string>();
    for (let i = 0; i < positions.length; i += 3) base.add(`${positions[i] >> 4},${positions[i + 2] >> 4}`);
    const all = new Set<string>(base);
    for (const k of base) {
      const [cx, cz] = k.split(',').map(Number);
      all.add(`${cx + 1},${cz}`); all.add(`${cx - 1},${cz}`); all.add(`${cx},${cz + 1}`); all.add(`${cx},${cz - 1}`);
    }
    for (const k of base) this.available.add(k);
    for (const k of all) { const l = this.loaded.get(k); if (l) l.version = -1; }
    this.pickKey = '';
    this.lastChunkUpdate = 0;
    this.outlines.refresh();
  }

  /** The build selection: its outline, anchor and corners. */
  setSelectionBox(b: Box | null, facing: Facing): void {
    this.overlay.setSelection(b, facing);
  }

  /** While building, the block under the cursor gets the mod's strong target instead of a thin outline. */
  setBuildMode(on: boolean): void {
    this.buildMode = on;
    this.showHovered();
  }

  private ghost: THREE.BufferGeometry | null = null;

  /** Colored preview of blocks about to be placed (paste). Moving the same geometry is cheap. */
  setGhostGeometry(g: THREE.BufferGeometry | null, at: Point = { x: 0, y: 0, z: 0 }): void {
    if (g !== this.ghost) this.replaceOverlay('ghost', g, [
      new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.8, depthWrite: false }),
      new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.15, depthWrite: false, depthTest: false }),
    ]);
    this.ghost = g;
    this.overlays.getObjectByName('ghost')?.position.set(at.x, at.y, at.z);
  }

  /** A thin box showing where something will go: gold for what's placed, blue for Transform. Null hides it. */
  setPlanBox(kind: 'place' | 'transform', box: Box | null): void {
    const old = this.overlays.getObjectByName(`plan-${kind}`) as THREE.LineSegments | undefined;
    if (old) {
      old.removeFromParent();
      old.geometry.dispose();
      (old.material as THREE.Material).dispose();
    }
    if (!box) return;
    const solid = new THREE.BoxGeometry(box.sx + 0.06, box.sy + 0.06, box.sz + 0.06);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(solid),
      new THREE.LineBasicMaterial({ color: kind === 'place' ? 0xffcc33 : 0x59a6ff, depthTest: false, transparent: true }));
    solid.dispose();
    edges.name = `plan-${kind}`;
    edges.renderOrder = 11;
    edges.position.set(box.x + box.sx / 2, box.y + box.sy / 2, box.z + box.sz / 2);
    this.overlays.add(edges);
  }

  private replaceOverlay(name: string, g: THREE.BufferGeometry | null, mats: THREE.Material[]): void {
    const old = this.overlays.getObjectByName(name);
    if (old) {
      old.removeFromParent();
      old.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
    }
    if (!g) return;
    const group = new THREE.Group();
    group.name = name;
    mats.forEach((m, i) => {
      const mesh = new THREE.Mesh(i === 0 ? g : g, m);
      mesh.renderOrder = 5 + i;
      group.add(mesh);
    });
    this.overlays.add(group);
  }

  /** Shows a library item preview in place of the world, or returns to the world (null). */
  setPreview(p: PreviewScene | null): void {
    if (p === this.preview) return;
    this.preview?.setActive(false);
    this.preview = p;
    this.labelLayer.hidden = !!p;
    this.keys.clear();
    if (p) {
      p.setActive(true);
      p.resize(this.container.clientWidth, this.container.clientHeight);
      this.setHovered(null);
      if (document.pointerLockElement === this.renderer.domElement) document.exitPointerLock();
    } else {
      this.pickKey = '';
      this.lastChunkUpdate = 0;
    }
  }

  get previewing(): boolean { return !!this.preview; }

  setPosition(x: number, y: number, z: number): void {
    this.camera.position.set(x, y, z);
    this.lastChunkUpdate = 0;
  }

  /** Puts the camera somewhere, looking some way (yaw in degrees, pitch in radians, like state()). */
  setView(x: number, y: number, z: number, yaw: number, pitch: number): void {
    this.setPosition(x, y, z);
    this.yaw = yaw;
    this.pitch = Math.max(-1.55, Math.min(1.55, pitch));
  }

  /** Move to look at a point from a short distance, like a fly-in. */
  flyTo(x: number, y: number, z: number, camY = y + 22): void {
    const back = 28;
    const yawR = (this.yaw * Math.PI) / 180;
    this.camera.position.set(x - Math.sin(yawR) * back, camY, z + Math.cos(yawR) * back);
    this.lookAt(x, y, z);
    this.lastChunkUpdate = 0;
  }

  lookAt(x: number, y: number, z: number): void {
    const p = this.camera.position;
    const dx = x - p.x, dy = y - p.y, dz = z - p.z;
    this.yaw = ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;
    this.pitch = Math.atan2(dy, Math.hypot(dx, dz));
  }

  /** Outline a block in gold (e.g. the one shown in the info card), or clear it. */
  setSelected(p: { x: number; y: number; z: number } | null): void {
    this.selectBox.visible = !!p;
    if (p) this.selectBox.position.set(p.x + 0.5, p.y + 0.5, p.z + 0.5);
  }

  setTarget(l: Landmark | null): void {
    this.target = l;
    this.updateBeacon();
  }

  state(): CameraState {
    const p = this.camera.position;
    return { x: p.x, y: p.y, z: p.z, yaw: this.yaw, pitch: this.pitch, dim: this.dim };
  }

  // ---- internals -----------------------------------------------------------

  private applyFog(): void {
    const far = this.renderDistance * 16;
    this.scene.fog = new THREE.Fog(SKY[this.dim], far * 0.55, far * 1.05);
  }

  private updateBeacon(): void {
    const t = this.target;
    // Not while you're in it (flying to a saved spot puts you there): it would tint the whole view.
    const p = this.camera.position;
    this.beacon.visible = !!t && t.dim === this.dim && Math.hypot(t.x + 0.5 - p.x, t.z + 0.5 - p.z) > 3;
    if (t) this.beacon.position.set(t.x + 0.5, t.y + 300, t.z + 0.5);
  }

  private clearChunks(): void {
    this.generation++;
    for (const l of this.loaded.values()) this.disposeGroup(l.group);
    this.loaded.clear();
    this.inflight.clear();
    this.countsDirty = true;
    this.lastChunkUpdate = 0;
    this.updateBeacon();
    this.setSelected(null);
    this.setHovered(null);
  }

  private disposeGroup(g: THREE.Group): void {
    this.chunkRoot.remove(g);
    g.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
  }

  private resize(): void {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
    this.preview?.resize(w, h);
  }

  private bindInput(): void {
    const el = this.renderer.domElement;
    el.tabIndex = 0;
    let dragging = false, lx = 0, ly = 0, downX = 0, downY = 0;
    const track = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      this.pointer.x = e.clientX - r.left;
      this.pointer.y = e.clientY - r.top;
      this.pointer.inside = true;
    };
    // Ctrl+click is a right-click on a Mac.
    const isMac = /Mac/.test(navigator.platform);
    const isRight = (e: MouseEvent) => e.button === 2 || (e.button === 0 && e.ctrlKey && isMac);
    el.addEventListener('pointerdown', (e) => {
      track(e);
      lx = downX = e.clientX; ly = downY = e.clientY;
      if (this.preview) return; // the preview's orbit controls handle dragging
      dragging = e.pointerType !== 'mouse';
      el.setPointerCapture(e.pointerId);
      el.focus();
    });
    // The left button looks around and never selects; the right one puts the anchor down. Unlike
    // pointerdown, this also comes for a button pressed while another is held.
    el.addEventListener('mousedown', (e) => {
      if (this.preview) return;
      if (isRight(e)) {
        if (this.buildMode) void (e.altKey ? this.airClick() : this.anchorClick());
      } else if (e.button === 0) {
        dragging = true; lx = e.clientX; ly = e.clientY;
      }
    });
    el.addEventListener('pointerup', (e) => {
      dragging = false;
      track(e);
      const isClick = e.button === 0 && !isRight(e) && Math.hypot(e.clientX - downX, e.clientY - downY) < 5;
      if (!isClick) return;
      if (this.preview) this.onPreviewClick?.(this.pointer.x, this.pointer.y);
      else if (!this.buildMode) void this.click();
      else if (e.pointerType === 'touch') void this.anchorClick(); // there's no right button
    });
    el.addEventListener('pointerleave', () => {
      this.pointer.inside = false;
      if (document.pointerLockElement !== el) this.setHovered(null);
    });
    el.addEventListener('pointermove', (e) => {
      const locked = document.pointerLockElement === el;
      track(e);
      if (this.preview) return;
      if (e.pointerType === 'mouse' && !(e.buttons & 1)) dragging = false;
      if (!dragging && !locked) return;
      const dx = locked ? e.movementX : e.clientX - lx;
      const dy = locked ? e.movementY : e.clientY - ly;
      lx = e.clientX; ly = e.clientY;
      this.yaw = (this.yaw + dx * 0.18 + 360) % 360;
      this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch - dy * 0.003));
    });
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    el.addEventListener('dblclick', () => { if (!this.preview) el.requestPointerLock(); });
    el.addEventListener('wheel', (e) => {
      if (this.preview) return; // zooms the preview instead
      e.preventDefault();
      this.speed = Math.max(2, Math.min(400, this.speed * (e.deltaY > 0 ? 0.85 : 1.18)));
    }, { passive: false });
    const typing = () => {
      const a = document.activeElement;
      return a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement || a instanceof HTMLSelectElement;
    };
    /**
     * In a field that takes text, where the shortcuts have their usual meaning. The build tools'
     * number fields keep only the plain keys: after nudging the corner with a field's arrows,
     * Cmd+V must paste the blocks, not text over the number.
     */
    const editingText = (e: KeyboardEvent) => {
      const a = document.activeElement;
      if (a instanceof HTMLInputElement && a.type === 'number' && (e.metaKey || e.ctrlKey)) return false;
      return a instanceof HTMLTextAreaElement
        || (a instanceof HTMLInputElement && !['checkbox', 'radio', 'range', 'button', 'file'].includes(a.type));
    };
    window.addEventListener('keydown', (e) => {
      if (!editingText(e) && this.onKey?.(e)) { e.preventDefault(); return; }
      // Cmd isn't a flying key, and a Mac doesn't say when a key pressed with it comes back up.
      if (typing() || e.metaKey) return;
      this.keys.add(e.code);
      if (['Space', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => {
      if (e.key === 'Meta') this.keys.clear();
      else this.keys.delete(e.code);
    });
    window.addEventListener('blur', () => this.keys.clear());
  }

  private tick(t: number): void {
    const dt = Math.min(0.1, (t - (this.lastTick || t)) / 1000);
    this.lastTick = t;
    if (this.preview) {
      this.preview.render(this.renderer);
      return;
    }
    this.move(dt);
    const yawR = (this.yaw * Math.PI) / 180;
    this.camera.rotation.set(this.pitch, -yawR, 0);

    if (t - this.lastChunkUpdate > 250) {
      this.lastChunkUpdate = t;
      this.updateChunks();
    }
    if (this.countsDirty) {
      this.countsDirty = false;
      const totals: Record<string, number> = {};
      for (const l of this.loaded.values()) for (const [k, v] of Object.entries(l.counts)) totals[k] = (totals[k] ?? 0) + v;
      this.onCounts?.(totals);
    }
    this.maybePick(t);
    this.overlay.update(this.camera.position);
    this.outlines.update(this.camera.position, this.dim);
    this.updateBeacon();
    this.renderer.render(this.scene, this.camera);
    this.updateLabels();
    this.onFrame?.(this.state());
  }

  private move(dt: number): void {
    const k = this.keys;
    const yawR = (this.yaw * Math.PI) / 180;
    const fx = Math.sin(yawR), fz = -Math.cos(yawR);
    let mx = 0, my = 0, mz = 0;
    if (k.has('KeyW') || k.has('ArrowUp')) { mx += fx; mz += fz; }
    if (k.has('KeyS') || k.has('ArrowDown')) { mx -= fx; mz -= fz; }
    if (k.has('KeyD') || k.has('ArrowRight')) { mx -= fz; mz += fx; }
    if (k.has('KeyA') || k.has('ArrowLeft')) { mx += fz; mz -= fx; }
    if (k.has('Space') || k.has('KeyE')) my += 1;
    if (k.has('ShiftLeft') || k.has('ShiftRight') || k.has('KeyQ')) my -= 1;
    if (!mx && !my && !mz) return;
    const len = Math.hypot(mx, my, mz);
    const boost = k.has('ControlLeft') || k.has('KeyR') ? 4 : 1;
    const s = (this.speed * boost * dt) / len;
    this.camera.position.x += mx * s;
    this.camera.position.y += my * s;
    this.camera.position.z += mz * s;
  }

  private updateChunks(): void {
    const p = this.camera.position;
    const ccx = Math.floor(p.x / 16), ccz = Math.floor(p.z / 16);
    const R = this.renderDistance;

    for (const [key, l] of this.loaded) {
      const [cx, cz] = key.split(',').map(Number);
      if (Math.hypot(cx - ccx, cz - ccz) > R + 2) {
        this.disposeGroup(l.group);
        this.loaded.delete(key);
        this.countsDirty = true;
      }
    }

    const yawR = (this.yaw * Math.PI) / 180;
    const fx = Math.sin(yawR), fz = -Math.cos(yawR);
    const want: [string, number, number, number][] = [];
    let wantedTotal = 0, ready = 0;
    for (let dz = -R; dz <= R; dz++) {
      for (let dx = -R; dx <= R; dx++) {
        const d = Math.hypot(dx, dz);
        if (d > R) continue;
        const cx = ccx + dx, cz = ccz + dz, key = `${cx},${cz}`;
        if (!this.available.has(key)) continue;
        wantedTotal++;
        const l = this.loaded.get(key);
        if (l && l.version === this.version) { ready++; continue; }
        if (this.inflight.has(key)) continue;
        // Prefer chunks in front of the camera.
        const facing = d === 0 ? 1 : (dx * fx + dz * fz) / d;
        want.push([key, cx, cz, d - facing * 2.5]);
      }
    }
    this.onProgress?.(ready, wantedTotal);
    want.sort((a, b) => a[3] - b[3]);
    const maxInflight = this.pool.size * 3;
    for (const [key, cx, cz] of want) {
      if (this.inflight.size >= maxInflight) break;
      this.request(key, cx, cz);
    }
  }

  private request(key: string, cx: number, cz: number): void {
    const gen = this.generation, version = this.version, dim = this.dim;
    this.inflight.add(key);
    this.pool.mesh(dim, cx, cz).then(
      (m) => {
        if (gen !== this.generation) return;
        this.inflight.delete(key);
        this.install(key, m, version);
        this.lastChunkUpdate = 0;
      },
      (err) => {
        console.error(err);
        if (gen === this.generation) this.inflight.delete(key);
      },
    );
  }

  private install(key: string, m: ChunkMesh, version: number): void {
    const prev = this.loaded.get(key);
    if (prev) this.disposeGroup(prev.group);
    const group = new THREE.Group();
    group.position.set(m.cx * 16, 0, m.cz * 16);
    const add = (b: MeshBuffers | null, mat: THREE.Material, order: number) => {
      if (!b) return;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(b.positions, 3));
      g.setAttribute('color', new THREE.BufferAttribute(b.colors, 3, true));
      g.setIndex(new THREE.BufferAttribute(b.indices, 1));
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, mat);
      mesh.renderOrder = order;
      group.add(mesh);
    };
    add(m.opaque, this.solidMat, 0);
    add(m.water, this.waterMat, 1);
    this.chunkRoot.add(group);
    this.loaded.set(key, { group, counts: m.counts, version });
    this.countsDirty = true;
  }

  /** Screen point to pick at: the cursor, or the center when the mouse is captured. */
  private pickPoint(): [number, number] | null {
    if (document.pointerLockElement === this.renderer.domElement) {
      return [this.container.clientWidth / 2, this.container.clientHeight / 2];
    }
    return this.pointer.inside ? [this.pointer.x, this.pointer.y] : null;
  }

  /** The ray through a screen point. */
  private rayAt(sx: number, sy: number): THREE.Ray {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    this.raycaster.setFromCamera(new THREE.Vector2((sx / w) * 2 - 1, -(sy / h) * 2 + 1), this.camera);
    return this.raycaster.ray;
  }

  private pickAt(sx: number, sy: number, max = this.renderDistance * 16 + 32): Promise<BlockPick | null> {
    const { origin: o, direction: d } = this.rayAt(sx, sy);
    return this.pool.pick(this.dim, [o.x, o.y, o.z], [d.x, d.y, d.z], max);
  }

  /** Re-pick when the camera or cursor has moved, at most every 50 ms, one at a time. */
  private maybePick(t: number): void {
    const pt = this.pickPoint();
    if (!pt) return;
    const p = this.camera.position;
    const key = [p.x, p.y, p.z, this.yaw, this.pitch, pt[0], pt[1]].map((n) => n.toFixed(2)).join(',');
    if (key === this.pickKey || this.pickBusy || t - this.lastPickAt < 50) return;
    this.pickKey = key;
    this.pickBusy = true;
    this.lastPickAt = t;
    const gen = this.generation;
    this.pickAt(pt[0], pt[1]).then(
      (r) => {
        this.pickBusy = false;
        if (gen === this.generation && this.pickPoint()) this.setHovered(r, pt[0], pt[1]);
      },
      () => { this.pickBusy = false; },
    );
  }

  private setHovered(r: BlockPick | null, sx = 0, sy = 0): void {
    this.hovered = r;
    this.showHovered();
    this.onHover?.(r, sx, sy);
  }

  private showHovered(): void {
    const r = this.hovered;
    this.overlay.setTarget(this.buildMode ? r : null);
    this.hoverBox.visible = !!r && !this.buildMode;
    if (r) this.hoverBox.position.set(r.x + 0.5, r.y + 0.5, r.z + 0.5);
  }

  private async click(): Promise<void> {
    const pt = this.pickPoint();
    if (!pt) return;
    const r = await this.pickAt(pt[0], pt[1]);
    this.onBlockClick?.(r);
  }

  private async anchorClick(): Promise<void> {
    const pt = this.pickPoint();
    if (!pt) return;
    const r = await this.pickAt(pt[0], pt[1]);
    this.onAnchorClick?.(r);
  }

  /**
   * The air block AIR_REACH out from the camera, or just in front of the first block in the way.
   * Inside rock (flying underground) blocks are ignored.
   */
  private async airClick(): Promise<void> {
    const pt = this.pickPoint();
    if (!pt) return;
    const ray = this.rayAt(pt[0], pt[1]);
    const o = ray.origin.clone(), far = ray.at(AIR_REACH, new THREE.Vector3()).floor();
    const [hit, eye] = await Promise.all([
      this.pickAt(pt[0], pt[1], AIR_REACH),
      this.pool.read(this.dim, new Int32Array([Math.floor(o.x), Math.floor(o.y), Math.floor(o.z)])),
    ]);
    const open = isAirState(eye.palette[eye.idx[0]]);
    this.onAirClick?.(hit && open
      ? { x: hit.x + hit.face[0], y: hit.y + hit.face[1], z: hit.z + hit.face[2] }
      : { x: far.x, y: far.y, z: far.z });
  }

  private updateLabels(): void {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    const p = this.camera.position;
    const seen = new Set<string>();
    const v = new THREE.Vector3();
    const maxDist = this.renderDistance * 16 * 1.5;
    for (const l of this.landmarks) {
      const isTarget = this.target?.id === l.id;
      if (l.dim !== this.dim || (!isTarget && !this.visibleCats.has(l.cat))) continue;
      const dist = Math.hypot(l.x - p.x, l.y - p.y, l.z - p.z);
      if (!isTarget && dist > maxDist) continue;
      v.set(l.x + 0.5, l.y + 2, l.z + 0.5).project(this.camera);
      if (v.z > 1 || v.x < -1.1 || v.x > 1.1 || v.y < -1.1 || v.y > 1.1) continue;
      let el = this.labels.get(l.id);
      if (!el) {
        el = document.createElement('div');
        el.className = 'label';
        this.labelLayer.appendChild(el);
        this.labels.set(l.id, el);
      }
      const cat = CATEGORY[l.cat];
      el.style.setProperty('--c', cat?.color ?? '#fff');
      el.classList.toggle('target', isTarget);
      el.textContent = `${l.title} · ${Math.round(dist)}m`;
      el.style.transform = `translate(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px) translate(-50%, -100%)`;
      seen.add(l.id);
    }
    for (const [id, el] of this.labels) {
      if (!seen.has(id)) { el.remove(); this.labels.delete(id); }
    }
  }
}
