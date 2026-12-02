// Top-down map: region images, landmarks, your position and the route to a target.

import type { CameraState } from '../render/viewer';
import { CATEGORY, Landmark } from '../world/landmarks';
import type { Dimension } from '../world/types';
import type { MapPatch } from '../worker/pool';

export class Minimap {
  readonly el: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private coords: HTMLDivElement;
  // One 512×512 canvas per region, so edits can repaint just the changed pixels.
  private tiles = new Map<string, HTMLCanvasElement>();
  private heights = new Map<string, Int16Array>();

  centerX = 0;
  centerZ = 0;
  zoom = 0.5; // pixels per block
  follow = true;
  dim: Dimension = 'overworld';
  cam: CameraState | null = null;
  landmarks: Landmark[] = [];
  visibleCats = new Set<string>();
  target: Landmark | null = null;

  onPick?: (x: number, z: number) => void;
  onSelect?: (l: Landmark) => void;

  constructor() {
    this.el = document.createElement('div');
    this.el.className = 'minimap';
    this.el.innerHTML = `
      <div class="minimap-bar">
        <span class="minimap-title">Map</span>
        <button data-act="follow" class="on" title="Keep the map centered on you">Follow</button>
        <button data-act="in" title="Zoom in">+</button>
        <button data-act="out" title="Zoom out">−</button>
        <button data-act="big" title="Bigger map">⤢</button>
      </div>
      <canvas></canvas>
      <div class="minimap-coords"></div>`;
    this.canvas = this.el.querySelector('canvas')!;
    this.ctx = this.canvas.getContext('2d')!;
    this.coords = this.el.querySelector('.minimap-coords')!;
    this.bind();
    requestAnimationFrame(() => this.loop());
  }

  addTile(dim: Dimension, rx: number, rz: number, rgba: Uint8ClampedArray, heights: Int16Array | null): void {
    const key = `${dim}:${rx},${rz}`;
    if (heights) this.heights.set(key, heights);
    this.tile(key).getContext('2d')!.putImageData(new ImageData(rgba as Uint8ClampedArray<ArrayBuffer>, 512, 512), 0, 0);
  }

  private tile(key: string): HTMLCanvasElement {
    let c = this.tiles.get(key);
    if (!c) {
      c = document.createElement('canvas');
      c.width = c.height = 512;
      this.tiles.set(key, c);
    }
    return c;
  }

  /** Repaints the map (and stored heights) for a rectangle of columns after an edit. */
  applyPatch(p: MapPatch): void {
    const img = new ImageData(p.rgba as Uint8ClampedArray<ArrayBuffer>, p.w, p.d);
    for (let rz = p.z0 >> 9; rz <= (p.z0 + p.d - 1) >> 9; rz++) {
      for (let rx = p.x0 >> 9; rx <= (p.x0 + p.w - 1) >> 9; rx++) {
        const key = `${p.dim}:${rx},${rz}`;
        // Offset of the patch inside this tile, and the part of the patch that lands in it.
        const ox = p.x0 - rx * 512, oz = p.z0 - rz * 512;
        const sx = Math.max(0, -ox), sz = Math.max(0, -oz);
        const ex = Math.min(p.w, 512 - ox), ez = Math.min(p.d, 512 - oz);
        if (ex <= sx || ez <= sz) continue;
        this.tile(key).getContext('2d')!.putImageData(img, ox, oz, sx, sz, ex - sx, ez - sz);
        let hs = this.heights.get(key);
        if (!hs) this.heights.set(key, (hs = new Int16Array(512 * 512).fill(-32768)));
        for (let z = sz; z < ez; z++) hs.set(p.heights.subarray(z * p.w + sx, z * p.w + ex), (oz + z) * 512 + ox + sx);
      }
    }
  }

  clear(): void {
    this.tiles.clear();
    this.heights.clear();
  }

  private setFollow(on: boolean): void {
    this.follow = on;
    this.el.querySelector('[data-act=follow]')!.classList.toggle('on', on);
  }

  private bind(): void {
    this.el.querySelector('.minimap-bar')!.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).dataset.act;
      if (act === 'follow') this.setFollow(!this.follow);
      if (act === 'in') this.zoom = Math.min(8, this.zoom * 1.5);
      if (act === 'out') this.zoom = Math.max(0.02, this.zoom / 1.5);
      if (act === 'big') this.el.classList.toggle('big');
    });
    let drag: { x: number; y: number; moved: boolean } | null = null;
    this.canvas.addEventListener('pointerdown', (e) => {
      drag = { x: e.clientX, y: e.clientY, moved: false };
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      const r = this.canvas.getBoundingClientRect();
      const [wx, wz] = this.toWorld(e.clientX - r.left, e.clientY - r.top);
      const h = this.heightAt(wx, wz);
      this.coords.textContent = `X ${Math.floor(wx)}  Z ${Math.floor(wz)}${h !== null ? `  Y ${h}` : ''}`;
      if (!drag) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      drag.moved = true;
      this.setFollow(false);
      this.centerX -= dx / this.zoom;
      this.centerZ -= dy / this.zoom;
      drag.x = e.clientX; drag.y = e.clientY;
    });
    this.canvas.addEventListener('pointerup', (e) => {
      if (drag && !drag.moved) {
        const r = this.canvas.getBoundingClientRect();
        const px = e.clientX - r.left, py = e.clientY - r.top;
        const hit = this.hitLandmark(px, py);
        if (hit) this.onSelect?.(hit);
        else {
          const [wx, wz] = this.toWorld(px, py);
          this.onPick?.(wx, wz);
        }
      }
      drag = null;
    });
    this.canvas.addEventListener('wheel', (e) => {
      e.preventDefault();
      this.zoom = Math.max(0.02, Math.min(8, this.zoom * (e.deltaY > 0 ? 0.85 : 1.18)));
    }, { passive: false });
  }

  private toWorld(px: number, py: number): [number, number] {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    return [this.centerX + (px - w / 2) / this.zoom, this.centerZ + (py - h / 2) / this.zoom];
  }

  private toScreen(x: number, z: number): [number, number] {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    return [(x - this.centerX) * this.zoom + w / 2, (z - this.centerZ) * this.zoom + h / 2];
  }

  /** Surface height from the scanned map, or null if unknown. */
  heightAt(x: number, z: number): number | null {
    const bx = Math.floor(x), bz = Math.floor(z);
    const hs = this.heights.get(`${this.dim}:${bx >> 9},${bz >> 9}`);
    if (!hs) return null;
    const v = hs[(bz & 511) * 512 + (bx & 511)];
    return v === -32768 ? null : v;
  }

  private shownLandmarks(): Landmark[] {
    return this.landmarks.filter((l) => l.dim === this.dim && (this.visibleCats.has(l.cat) || l.id === this.target?.id));
  }

  private hitLandmark(px: number, py: number): Landmark | null {
    let best: Landmark | null = null, bestD = 10;
    for (const l of this.shownLandmarks()) {
      const [sx, sy] = this.toScreen(l.x, l.z);
      const d = Math.hypot(sx - px, sy - py);
      if (d < bestD) { best = l; bestD = d; }
    }
    return best;
  }

  private loop(): void {
    requestAnimationFrame(() => this.loop());
    if (!this.el.isConnected) return;
    const dpr = window.devicePixelRatio || 1;
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    if (this.canvas.width !== Math.round(w * dpr) || this.canvas.height !== Math.round(h * dpr)) {
      this.canvas.width = Math.round(w * dpr);
      this.canvas.height = Math.round(h * dpr);
    }
    if (this.follow && this.cam) { this.centerX = this.cam.x; this.centerZ = this.cam.z; }
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#14161c';
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = this.zoom < 1;

    // Region tiles.
    const [x0, z0] = this.toWorld(0, 0), [x1, z1] = this.toWorld(w, h);
    for (let rz = Math.floor(z0 / 512); rz <= Math.floor(z1 / 512); rz++) {
      for (let rx = Math.floor(x0 / 512); rx <= Math.floor(x1 / 512); rx++) {
        const bmp = this.tiles.get(`${this.dim}:${rx},${rz}`);
        if (!bmp) continue;
        const [sx, sy] = this.toScreen(rx * 512, rz * 512);
        ctx.drawImage(bmp, sx, sy, 512 * this.zoom, 512 * this.zoom);
      }
    }

    // Route to target.
    const cam = this.cam;
    const t = this.target;
    if (cam && t && t.dim === this.dim && cam.dim === this.dim) {
      const [ax, ay] = this.toScreen(cam.x, cam.z), [bx, by] = this.toScreen(t.x, t.z);
      ctx.strokeStyle = '#ffe066';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 5]);
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
      ctx.setLineDash([]);
    }

    // Landmarks.
    ctx.font = 'bold 10px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const l of this.shownLandmarks()) {
      const [sx, sy] = this.toScreen(l.x, l.z);
      if (sx < -10 || sy < -10 || sx > w + 10 || sy > h + 10) continue;
      const cat = CATEGORY[l.cat];
      const isT = l.id === t?.id;
      ctx.beginPath();
      ctx.arc(sx, sy, isT ? 9 : 7, 0, Math.PI * 2);
      ctx.fillStyle = cat?.color ?? '#fff';
      ctx.fill();
      ctx.lineWidth = isT ? 3 : 1.5;
      ctx.strokeStyle = isT ? '#ffe066' : '#000a';
      ctx.stroke();
      ctx.fillStyle = '#111';
      ctx.fillText(cat?.glyph ?? '?', sx, sy + 0.5);
    }

    // You.
    if (cam && cam.dim === this.dim) {
      const [sx, sy] = this.toScreen(cam.x, cam.z);
      const a = (cam.yaw * Math.PI) / 180;
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(a);
      ctx.beginPath();
      ctx.moveTo(0, -10); ctx.lineTo(7, 8); ctx.lineTo(0, 4); ctx.lineTo(-7, 8); ctx.closePath();
      ctx.fillStyle = '#ff4d6d';
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2;
      ctx.fill(); ctx.stroke();
      ctx.restore();
    }

    // North marker.
    ctx.fillStyle = '#fffc';
    ctx.font = 'bold 12px system-ui, sans-serif';
    ctx.fillText('N', w - 14, 14);
  }
}
