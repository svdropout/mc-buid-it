// Main-thread side of the world workers. Requests for the same region always
// go to the same worker so its region/chunk caches stay warm.

import type { ChunkMesh, Dimension, RegionScan } from '../world/types';
import type { WorkerRequest } from './world.worker';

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

  scan(dim: Dimension, rx: number, rz: number): Promise<RegionScan> {
    return this.call(this.workerFor(rx, rz), { type: 'scan', dim, rx, rz });
  }

  mesh(dim: Dimension, cx: number, cz: number): Promise<ChunkMesh> {
    return this.call(this.workerFor(cx >> 5, cz >> 5), { type: 'mesh', dim, cx, cz });
  }
}
