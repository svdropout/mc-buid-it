// Main-thread side of the world workers. Requests for the same region always
// go to the same worker so its region/chunk caches stay warm.

import type { BlockPick, ChunkMesh, Dimension, RegionScan } from '../world/types';
import { type Found, MAX_OUTLINES, Nearest, OUTLINE_RADIUS } from '../world/outline';
import type { BlockList, MapPatch, WorkerRequest } from './world.worker';
export type { BlockList, MapPatch } from './world.worker';

interface Pending { resolve: (v: unknown) => void; reject: (e: Error) => void }

export class WorkerPool {
  private workers: Worker[] = [];
  private pending = new Map<number, Pending>();
  private nextId = 1;

  constructor(size = Math.max(2, Math.min(6, (navigator.hardwareConcurrency || 4) - 1))) {
    for (let i = 0; i < size; i++) {
      const w = new Worker(new URL('./world.worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (ev) => {
        const { id, ok, result, error } = ev.data;
        const p = this.pending.get(id);
        if (!p) return;
        this.pending.delete(id);
        if (ok) p.resolve(result);
        else p.reject(new Error(error));
      };
      this.workers.push(w);
    }
  }

  get size(): number {
    return this.workers.length;
  }

  private call<T>(worker: number, req: WorkerRequest): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.workers[worker].postMessage({ id, req });
    });
  }

  private broadcast(req: WorkerRequest): Promise<unknown[]> {
    return Promise.all(this.workers.map((_, i) => this.call(i, req)));
  }

  workerFor(rx: number, rz: number): number {
    const h = Math.imul(rx, 73856093) ^ Math.imul(rz, 19349663);
    return (h >>> 0) % this.workers.length;
  }

  init(files: Record<Dimension, Record<string, Blob>>): Promise<unknown> {
    return this.broadcast({ type: 'init', files });
  }

  /** Which blocks to leave out of meshes, and an optional Y above which nothing is drawn. */
  setView(hidden: string[], cutY: number | null): Promise<unknown> {
    return this.broadcast({ type: 'view', hidden, cutY });
  }

  /** Applies block changes in every worker (each keeps its own copy of the edit overlay). */
  edit(dim: Dimension, positions: Int32Array, palette: string[], idx: Uint16Array): Promise<unknown> {
    return this.broadcast({ type: 'edit', dim, positions, palette, idx });
  }

  /** Current block states (including edits) at a list of [x, y, z] positions. */
  read(dim: Dimension, positions: Int32Array): Promise<BlockList> {
    if (!positions.length) return Promise.resolve({ palette: [], idx: new Uint16Array(0) });
    return this.call(this.workerFor(Math.floor(positions[0] / 512), Math.floor(positions[2] / 512)), { type: 'read', dim, positions });
  }

  surface(dim: Dimension, x0: number, z0: number, w: number, d: number, fromY: number): Promise<{ heights: Int16Array; names: string[] }> {
    return this.call(this.workerFor(Math.floor(x0 / 512), Math.floor(z0 / 512)), { type: 'surface', dim, x0, z0, w, d, fromY });
  }

  /** The nearest blocks of these types in the chunks around a point, and how many there are. */
  async find(dim: Dimension, names: string[], at: { x: number; y: number; z: number }): Promise<Found> {
    const center: [number, number, number] = [Math.floor(at.x), Math.floor(at.y), Math.floor(at.z)];
    const jobs = new Map<number, number[]>();
    const R = OUTLINE_RADIUS, cx = center[0] >> 4, cz = center[2] >> 4;
    for (let z = cz - R; z <= cz + R; z++) {
      for (let x = cx - R; x <= cx + R; x++) {
        const w = this.workerFor(x >> 5, z >> 5);
        if (!jobs.has(w)) jobs.set(w, []);
        jobs.get(w)!.push(x, z);
      }
    }
    const near = new Nearest(MAX_OUTLINES);
    const parts = await Promise.all([...jobs].map(([w, chunks]) =>
      this.call<Found>(w, { type: 'find', dim, chunks: Int32Array.from(chunks), names, center })));
    for (const p of parts) near.merge(p);
    return near.result();
  }

  /** Fresh map pixels for a rectangle of columns, including edits. */
  mapPatch(dim: Dimension, x0: number, z0: number, x1: number, z1: number): Promise<MapPatch> {
    return this.call(this.workerFor(Math.floor(x0 / 512), Math.floor(z0 / 512)), { type: 'mapPatch', dim, x0, z0, x1, z1 });
  }

  /** A rebuilt region file with all edits written in, or null bytes if nothing in it changed. */
  exportRegion(dim: Dimension, rx: number, rz: number): Promise<{ bytes: Uint8Array | null; skipped: number }> {
    return this.call(this.workerFor(rx, rz), { type: 'export', dim, rx, rz });
  }

  scan(dim: Dimension, rx: number, rz: number): Promise<RegionScan> {
    return this.call(this.workerFor(rx, rz), { type: 'scan', dim, rx, rz });
  }

  /** First visible block along a ray, or null. */
  pick(dim: Dimension, origin: [number, number, number], dir: [number, number, number], max: number): Promise<BlockPick | null> {
    const w = this.workerFor(Math.floor(origin[0] / 512), Math.floor(origin[2] / 512));
    return this.call(w, { type: 'pick', dim, origin, dir, max });
  }

  mesh(dim: Dimension, cx: number, cz: number): Promise<ChunkMesh> {
    return this.call(this.workerFor(cx >> 5, cz >> 5), { type: 'mesh', dim, cx, cz });
  }
}
