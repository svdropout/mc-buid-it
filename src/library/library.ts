// Saved builds ("library items"), kept in the browser's IndexedDB so they survive reloads
// and can be placed into any world.

import type { Clip } from '../build/editor';
import { isAirState } from '../world/state';

export interface Vec3 { x: number; y: number; z: number }

export interface LibraryMeta {
  id: string;
  name: string;
  created: number;
  sx: number; sy: number; sz: number;
  /** Non-air blocks. */
  count: number;
  /**
   * The block (relative to the item's minimum corner) that lands on the point you pick
   * when placing it.
   */
  anchor: Vec3;
  /** Small PNG data URL for the list. */
  thumb: string;
  /** Where it was saved from, for reference. */
  source?: { world: string; dim: string; x: number; y: number; z: number };
}

const DB_NAME = 'mc-buildit';
const META = 'library-meta';
const CLIPS = 'library-clips';

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Library write was aborted'));
  });
}

function openDb(): Promise<IDBDatabase> {
  const r = indexedDB.open(DB_NAME, 1);
  r.onupgradeneeded = () => {
    const db = r.result;
    if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: 'id' });
    if (!db.objectStoreNames.contains(CLIPS)) db.createObjectStore(CLIPS);
  };
  return req(r);
}

/** The usual anchor: middle of the bottom layer, so the item sits on what you click. */
export function defaultAnchor(sx: number, sz: number): Vec3 {
  return { x: Math.floor(sx / 2), y: 0, z: Math.floor(sz / 2) };
}

/** Crops the empty (air) layers around a clip. Air inside the build is kept. */
export function cropClip(clip: Clip): { clip: Clip; offset: Vec3; count: number } {
  const { positions: p, blocks } = clip;
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity, count = 0;
  for (let i = 0; i < blocks.idx.length; i++) {
    if (isAirState(blocks.palette[blocks.idx[i]])) continue;
    count++;
    const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2];
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
    if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  if (!count) throw new Error('The selection is empty (only air), so there is nothing to save.');
  const keep: number[] = [];
  for (let i = 0; i < blocks.idx.length; i++) {
    const x = p[i * 3], y = p[i * 3 + 1], z = p[i * 3 + 2];
    if (x >= x0 && x <= x1 && y >= y0 && y <= y1 && z >= z0 && z <= z1) keep.push(i);
  }
  const positions = new Int32Array(keep.length * 3);
  const idx = new Uint16Array(keep.length);
  keep.forEach((i, n) => {
    positions[n * 3] = p[i * 3] - x0; positions[n * 3 + 1] = p[i * 3 + 1] - y0; positions[n * 3 + 2] = p[i * 3 + 2] - z0;
    idx[n] = blocks.idx[i];
  });
  return {
    clip: { sx: x1 - x0 + 1, sy: y1 - y0 + 1, sz: z1 - z0 + 1, positions, blocks: { palette: blocks.palette, idx } },
    offset: { x: x0, y: y0, z: z0 },
    count,
  };
}

export class Library {
  items: LibraryMeta[] = [];
  private db: Promise<IDBDatabase> | null = null;
  private clips = new Map<string, Clip>();
  private listeners = new Set<() => void>();
  /** Renders a thumbnail for a new item (set by the app, which owns the renderer). */
  thumbnailer?: (clip: Clip, anchor: Vec3) => string;

  subscribe(fn: () => void): void { this.listeners.add(fn); }
  private emit(): void { for (const fn of this.listeners) fn(); }

  private open(): Promise<IDBDatabase> {
    return (this.db ??= openDb());
  }

  get(id: string): LibraryMeta | undefined {
    return this.items.find((i) => i.id === id);
  }

  async load(): Promise<void> {
    try {
      const db = await this.open();
      const all = await req(db.transaction(META).objectStore(META).getAll() as IDBRequest<LibraryMeta[]>);
      this.items = all.sort((a, b) => b.created - a.created);
    } catch (err) {
      console.error('Could not open the library', err);
      this.items = [];
    }
    this.emit();
  }

  /** Saves a clip (already cropped) as a new item. */
  async add(name: string, clip: Clip, count: number, source?: LibraryMeta['source']): Promise<LibraryMeta> {
    const anchor = defaultAnchor(clip.sx, clip.sz);
    const meta: LibraryMeta = {
      id: crypto.randomUUID(),
      name: name.trim() || `Build ${this.items.length + 1}`,
      created: Date.now(),
      sx: clip.sx, sy: clip.sy, sz: clip.sz,
      count, anchor,
      thumb: this.thumbnailer?.(clip, anchor) ?? '',
      source,
    };
    const db = await this.open();
    const tx = db.transaction([META, CLIPS], 'readwrite');
    tx.objectStore(META).put(meta);
    tx.objectStore(CLIPS).put(clip, meta.id);
    await done(tx);
    this.clips.set(meta.id, clip);
    this.items.unshift(meta);
    this.emit();
    return meta;
  }

  /**
   * Adds items from a backup. Items whose id is already in the library are skipped.
   * Returns how many were added and skipped.
   */
  async importItems(items: { meta: LibraryMeta; clip: Clip }[]): Promise<{ added: number; skipped: number }> {
    const fresh = items.filter((i) => !this.get(i.meta.id));
    if (fresh.length) {
      const db = await this.open();
      const tx = db.transaction([META, CLIPS], 'readwrite');
      for (const { meta, clip } of fresh) {
        if (!meta.thumb && this.thumbnailer) meta.thumb = this.thumbnailer(clip, meta.anchor);
        tx.objectStore(META).put(meta);
        tx.objectStore(CLIPS).put(clip, meta.id);
      }
      await done(tx);
      for (const { meta, clip } of fresh) { this.clips.set(meta.id, clip); this.items.push(meta); }
      this.items.sort((a, b) => b.created - a.created);
      this.emit();
    }
    return { added: fresh.length, skipped: items.length - fresh.length };
  }

  async clip(id: string): Promise<Clip> {
    const cached = this.clips.get(id);
    if (cached) return cached;
    const db = await this.open();
    const clip = await req(db.transaction(CLIPS).objectStore(CLIPS).get(id) as IDBRequest<Clip | undefined>);
    if (!clip) throw new Error('That library item is missing its blocks.');
    this.clips.set(id, clip);
    return clip;
  }

  async update(id: string, patch: Partial<Pick<LibraryMeta, 'name' | 'anchor'>>): Promise<void> {
    const item = this.get(id);
    if (!item) return;
    Object.assign(item, patch);
    const db = await this.open();
    const tx = db.transaction(META, 'readwrite');
    tx.objectStore(META).put(item);
    await done(tx);
    this.emit();
  }

  async remove(id: string): Promise<void> {
    const db = await this.open();
    const tx = db.transaction([META, CLIPS], 'readwrite');
    tx.objectStore(META).delete(id);
    tx.objectStore(CLIPS).delete(id);
    await done(tx);
    this.clips.delete(id);
    this.items = this.items.filter((i) => i.id !== id);
    this.emit();
  }
}
