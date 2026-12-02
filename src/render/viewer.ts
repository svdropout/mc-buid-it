// 3D world view: fly camera, streaming chunk meshes, landmark labels, target beacon.

import * as THREE from 'three';
import { WorkerPool } from '../worker/pool';
import type { ChunkMesh, Dimension, MeshBuffers } from '../world/types';
import { CATEGORY, Landmark } from '../world/landmarks';

const SKY: Record<Dimension, number> = { overworld: 0x9cc4ff, nether: 0x3b1210, end: 0x17111f };

interface Loaded {
  group: THREE.Group;
  counts: Record<string, number>;
  version: number;
}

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
    this.scene.add(this.chunkRoot);
    this.camera.rotation.order = 'YXZ';

    this.beacon = new THREE.Mesh(
      new THREE.CylinderGeometry(0.6, 0.6, 600, 12, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xffe066, transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide }),
    );
    this.beacon.visible = false;
    this.scene.add(this.beacon);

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
    this.lastChunkUpdate = 0;
  }

  setPosition(x: number, y: number, z: number): void {
    this.camera.position.set(x, y, z);
    this.lastChunkUpdate = 0;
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
    this.beacon.visible = !!t && t.dim === this.dim;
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
  }

  private bindInput(): void {
    const el = this.renderer.domElement;
    el.tabIndex = 0;
    let dragging = false, lx = 0, ly = 0;
    el.addEventListener('pointerdown', (e) => {
      dragging = true; lx = e.clientX; ly = e.clientY;
      el.setPointerCapture(e.pointerId);
      el.focus();
    });
    el.addEventListener('pointerup', () => { dragging = false; });
    el.addEventListener('pointermove', (e) => {
      const locked = document.pointerLockElement === el;
      if (!dragging && !locked) return;
      const dx = locked ? e.movementX : e.clientX - lx;
      const dy = locked ? e.movementY : e.clientY - ly;
      lx = e.clientX; ly = e.clientY;
      this.yaw = (this.yaw + dx * 0.18 + 360) % 360;
      this.pitch = Math.max(-1.55, Math.min(1.55, this.pitch - dy * 0.003));
    });
    el.addEventListener('dblclick', () => el.requestPointerLock());
    el.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.speed = Math.max(2, Math.min(400, this.speed * (e.deltaY > 0 ? 0.85 : 1.18)));
    }, { passive: false });
    const typing = () => {
      const a = document.activeElement;
      return a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement || a instanceof HTMLSelectElement;
    };
    window.addEventListener('keydown', (e) => {
      if (typing()) return;
      this.keys.add(e.code);
      if (['Space', 'ArrowUp', 'ArrowDown'].includes(e.code)) e.preventDefault();
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.code));
    window.addEventListener('blur', () => this.keys.clear());
  }

  private tick(t: number): void {
    const dt = Math.min(0.1, (t - (this.lastTick || t)) / 1000);
    this.lastTick = t;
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
