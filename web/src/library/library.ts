// Saved builds ("library items"), kept in the browser's IndexedDB so they survive reloads
// and can be placed into any world.

import type { Clip } from '../build/editor';
import { isAirState } from '../world/state';
import type { SavedPlan } from './plan';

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
  /** Last change to the name or anchor (ms). The newest change wins when syncing. Older items lack it. */
  modified?: number;
  /** True when the item was made by Opus and has its plan saved with it (see plan.ts). */
  plan?: boolean;
  /** When the item's blocks were last set (ms): when it was saved, or when its plan was edited. */
  blocksAt?: number;
  /** The account this item is synced with (set by sync; never exported). */
  syncedTo?: string;
}

/** A change made in this browser, for sync to send to the account. */
export type LocalChange =
  | { type: 'add'; meta: LibraryMeta }
  | { type: 'update'; meta: LibraryMeta }
  | { type: 'blocks'; meta: LibraryMeta }
  | { type: 'remove'; meta: LibraryMeta };

export const modifiedAt = (m: LibraryMeta): number => m.modified ?? m.created;
/** When the item's blocks were last set. */
export const blocksAt = (m: LibraryMeta): number => m.blocksAt ?? m.created;

const DB_NAME = 'rusty-build-it';
/** The library from before the rename (MC Buildit), copied once and then left alone. */
const OLD_DB_NAME = 'mc-buildit';
const META = 'library-meta';
const CLIPS = 'library-clips';
const PLANS = 'library-plans';
/** Holds 'copied-old' once the old library has been looked for. */
const INFO = 'info';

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

/** The old library's database, or null if this browser doesn't have one. */
function openOldDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(OLD_DB_NAME);
    let missing = false;
    r.onupgradeneeded = () => { missing = true; r.transaction!.abort(); }; // don't create it
    r.onsuccess = () => resolve(r.result);
    r.onerror = (e) => {
      if (!missing) return reject(r.error);
      e.preventDefault();
      resolve(null);
    };
  });
}

/** Copies the old library into `db`, once. All of it is copied, or none and it's tried again next time. */
async function copyOldLibrary(db: IDBDatabase): Promise<void> {
  if (await req(db.transaction(INFO).objectStore(INFO).get('copied-old'))) return;
  const old = await openOldDb();
  const found: [store: string, key: IDBValidKey, value: unknown][] = [];
  if (old) {
    try {
      const stores = [META, CLIPS, PLANS].filter((s) => old.objectStoreNames.contains(s));
      if (stores.length) {
        const from = old.transaction(stores);
        await Promise.all(stores.map(async (s) => {
          const [keys, values] = await Promise.all([req(from.objectStore(s).getAllKeys()), req(from.objectStore(s).getAll())]);
          keys.forEach((k, i) => found.push([s, k, values[i]]));
        }));
      }
    } finally {
      old.close();
    }
  }
  const tx = db.transaction([META, CLIPS, PLANS, INFO], 'readwrite');
  for (const [s, key, value] of found) {
    if (s === META) tx.objectStore(s).put(value); // its key is the item's id
    else tx.objectStore(s).put(value, key);
  }
  tx.objectStore(INFO).put(true, 'copied-old');
  await done(tx);
}

async function openDb(): Promise<IDBDatabase> {
  const r = indexedDB.open(DB_NAME, 2);
  r.onupgradeneeded = () => {
    const db = r.result;
    if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: 'id' });
    if (!db.objectStoreNames.contains(CLIPS)) db.createObjectStore(CLIPS);
    if (!db.objectStoreNames.contains(PLANS)) db.createObjectStore(PLANS);
    if (!db.objectStoreNames.contains(INFO)) db.createObjectStore(INFO);
  };
  const db = await req(r);
  await copyOldLibrary(db);
  return db;
}

/** The usual anchor: middle of the bottom layer, so the item sits on what you click. */
export function defaultAnchor(sx: number, sz: number): Vec3 {
  return { x: Math.floor(sx / 2), y: 0, z: Math.floor(sz / 2) };
}

/** Crops the empty (air) layers around a clip. Air inside the build is kept. */
export function cropClip(clip: Clip, what = 'selection'): { clip: Clip; offset: Vec3; count: number } {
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
  if (!count) throw new Error(`The ${what} is empty (only air), so there is nothing to save.`);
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
  private plans = new Map<string, SavedPlan>();
  private listeners = new Set<() => void>();
  /** Renders a thumbnail for a new item (set by the app, which owns the renderer). */
  thumbnailer?: (clip: Clip, anchor: Vec3) => string;
  /** Called after each change made here (not for changes that came from the account). */
  onLocalChange?: (c: LocalChange) => void;

  private markLoaded!: () => void;
  /** Resolves once the library has been read from this browser. */
  readonly loaded = new Promise<void>((r) => { this.markLoaded = r; });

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
    this.markLoaded();
    this.emit();
  }

  /** Saves a clip (already cropped) as a new item, with its Opus plan if it was AI-generated. */
  async add(name: string, clip: Clip, count: number, source?: LibraryMeta['source'], plan?: SavedPlan): Promise<LibraryMeta> {
    const anchor = defaultAnchor(clip.sx, clip.sz);
    const now = Date.now();
    const meta: LibraryMeta = {
      id: crypto.randomUUID(),
      name: name.trim() || `Build ${this.items.length + 1}`,
      created: now,
      modified: now,
      sx: clip.sx, sy: clip.sy, sz: clip.sz,
      count, anchor,
      thumb: this.thumbnailer?.(clip, anchor) ?? '',
      source,
      blocksAt: now,
    };
    if (plan) meta.plan = true;
    const db = await this.open();
    const tx = db.transaction([META, CLIPS, PLANS], 'readwrite');
    tx.objectStore(META).put(meta);
    tx.objectStore(CLIPS).put(clip, meta.id);
    if (plan) tx.objectStore(PLANS).put(plan, meta.id);
    await done(tx);
    this.clips.set(meta.id, clip);
    if (plan) this.plans.set(meta.id, plan);
    this.items.unshift(meta);
    this.emit();
    this.onLocalChange?.({ type: 'add', meta });
    return meta;
  }

  /**
   * Adds items from a backup. Items whose id is already in the library are skipped.
   * Returns how many were added and skipped.
   */
  async importItems(items: { meta: LibraryMeta; clip: Clip; plan?: SavedPlan }[]): Promise<{ added: number; skipped: number }> {
    const fresh = items.filter((i) => !this.get(i.meta.id));
    if (fresh.length) {
      const db = await this.open();
      const tx = db.transaction([META, CLIPS, PLANS], 'readwrite');
      for (const { meta, clip, plan } of fresh) {
        delete meta.syncedTo;
        meta.plan = !!plan || undefined;
        if (!meta.thumb && this.thumbnailer) meta.thumb = this.thumbnailer(clip, meta.anchor);
        tx.objectStore(META).put(meta);
        tx.objectStore(CLIPS).put(clip, meta.id);
        if (plan) tx.objectStore(PLANS).put(plan, meta.id);
      }
      await done(tx);
      for (const { meta, clip, plan } of fresh) {
        this.clips.set(meta.id, clip);
        if (plan) this.plans.set(meta.id, plan);
        this.items.push(meta);
      }
      this.items.sort((a, b) => b.created - a.created);
      this.emit();
      for (const { meta } of fresh) this.onLocalChange?.({ type: 'add', meta });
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

  /** The item's Opus plan, or undefined if it has none. */
  async plan(id: string): Promise<SavedPlan | undefined> {
    if (!this.get(id)?.plan) return undefined;
    const cached = this.plans.get(id);
    if (cached) return cached;
    const db = await this.open();
    const plan = await req(db.transaction(PLANS).objectStore(PLANS).get(id) as IDBRequest<SavedPlan | undefined>);
    if (plan) this.plans.set(id, plan);
    return plan;
  }

  /**
   * Replaces an item's blocks (and plan), e.g. after its plan was edited. The anchor stays put
   * if it still fits, otherwise it goes back to the bottom middle.
   */
  async replaceBlocks(id: string, clip: Clip, count: number, plan?: SavedPlan): Promise<void> {
    const item = this.get(id);
    if (!item) throw new Error('That library item is gone.');
    const a = item.anchor;
    const sameSize = item.sx === clip.sx && item.sy === clip.sy && item.sz === clip.sz;
    const anchor = sameSize && a.x < clip.sx && a.y < clip.sy && a.z < clip.sz ? a : defaultAnchor(clip.sx, clip.sz);
    const now = Date.now();
    Object.assign(item, {
      sx: clip.sx, sy: clip.sy, sz: clip.sz, count, anchor,
      thumb: this.thumbnailer?.(clip, anchor) ?? item.thumb,
      modified: now, blocksAt: now,
    });
    if (plan) item.plan = true;
    const db = await this.open();
    const tx = db.transaction([META, CLIPS, PLANS], 'readwrite');
    tx.objectStore(META).put(item);
    tx.objectStore(CLIPS).put(clip, id);
    if (plan) tx.objectStore(PLANS).put(plan, id);
    await done(tx);
    this.clips.set(id, clip);
    if (plan) this.plans.set(id, plan);
    this.emit();
    this.onLocalChange?.({ type: 'blocks', meta: item });
  }

  async update(id: string, patch: Partial<Pick<LibraryMeta, 'name' | 'anchor'>>): Promise<void> {
    const item = this.get(id);
    if (!item) return;
    Object.assign(item, patch, { modified: Date.now() });
    await this.writeMeta(item);
    this.emit();
    this.onLocalChange?.({ type: 'update', meta: item });
  }

  async remove(id: string): Promise<void> {
    const item = this.get(id);
    await this.dropLocal(id);
    if (item) this.onLocalChange?.({ type: 'remove', meta: item });
  }

  // ---- for sync: changes that came from the account (no onLocalChange) -------------

  private async writeMeta(meta: LibraryMeta): Promise<void> {
    const db = await this.open();
    const tx = db.transaction(META, 'readwrite');
    tx.objectStore(META).put(meta);
    await done(tx);
  }

  /**
   * Adds or replaces an item. Pass the clip (and plan, if it has one) for a new item or new
   * blocks; leave them out to change only the metadata.
   */
  async putFromCloud(meta: LibraryMeta, clip?: Clip, plan?: SavedPlan): Promise<void> {
    const db = await this.open();
    const tx = db.transaction([META, CLIPS, PLANS], 'readwrite');
    tx.objectStore(META).put(meta);
    if (clip) {
      tx.objectStore(CLIPS).put(clip, meta.id);
      if (plan) tx.objectStore(PLANS).put(plan, meta.id); else tx.objectStore(PLANS).delete(meta.id);
    }
    await done(tx);
    if (clip) {
      this.clips.set(meta.id, clip);
      if (plan) this.plans.set(meta.id, plan); else this.plans.delete(meta.id);
    }
    const i = this.items.findIndex((x) => x.id === meta.id);
    if (i >= 0) this.items[i] = meta; else this.items.push(meta);
    this.items.sort((a, b) => b.created - a.created);
    this.emit();
  }

  /** Records which account an item is synced with. */
  async setSynced(id: string, user: string): Promise<void> {
    const item = this.get(id);
    if (!item || item.syncedTo === user) return;
    item.syncedTo = user;
    await this.writeMeta(item);
  }

  /** Forgets which account an item was synced with. */
  async clearSynced(id: string): Promise<void> {
    const item = this.get(id);
    if (!item?.syncedTo) return;
    delete item.syncedTo;
    await this.writeMeta(item);
  }

  /** Removes an item from this browser only. */
  async dropLocal(id: string): Promise<void> {
    const db = await this.open();
    const tx = db.transaction([META, CLIPS, PLANS], 'readwrite');
    tx.objectStore(META).delete(id);
    tx.objectStore(CLIPS).delete(id);
    tx.objectStore(PLANS).delete(id);
    await done(tx);
    this.clips.delete(id);
    this.plans.delete(id);
    this.items = this.items.filter((i) => i.id !== id);
    this.emit();
  }
}
