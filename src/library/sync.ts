// Keeps this browser's library (IndexedDB, always the working copy) in step with the signed-in
// account. Signed out, nothing here runs and the library is local only.
//
// - Signing in: items only in this browser are uploaded, items only in the account are
//   downloaded, and for items in both the newer version wins. Usually only the name or anchor
//   changes; when an AI item's plan is edited its blocks change too (blocksAt), and those are
//   uploaded or downloaded as well.
// - While signed in: saves, imports, renames, anchor changes and deletes are sent right away.
//   If that fails, the next sync (on sign-in, when the tab comes back into view, or "Sync now")
//   catches up.
// - Deletes: the account keeps a "deleted" row so other devices remove the item too. A delete
//   made while offline is remembered in localStorage until it reaches the account.
// - Items in this browser that are synced with a different account are removed from this browser
//   when someone else signs in (they're still in that other account).

import { account, type User } from '../cloud/account';
import { HttpStore, type CloudStore, type RemoteItem } from './cloudStore';
import { blocksAt, modifiedAt, type Library, type LibraryMeta, type LocalChange } from './library';

export interface SyncState { busy: boolean; text: string; error: boolean }

const TOMBSTONES = 'mcb-library-deleted';
/** Which account system this browser's sync marks belong to (bump when the account system changes). */
const BACKEND = 'mcb-sync-backend';
const BACKEND_NOW = 'server-v1';
const REFRESH_AFTER = 60_000;

type Tombstones = Record<string, { user: string; at: number }>;

function readTombstones(): Tombstones {
  try { return JSON.parse(localStorage.getItem(TOMBSTONES) ?? '{}') as Tombstones; } catch { return {}; }
}
function writeTombstones(t: Tombstones): void {
  if (Object.keys(t).length) localStorage.setItem(TOMBSTONES, JSON.stringify(t));
  else localStorage.removeItem(TOMBSTONES);
}

const plural = (n: number, w: string) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;

export class LibrarySync {
  state: SyncState = { busy: false, text: '', error: false };
  private store: CloudStore | null = null;
  private user: User | null = null;
  private queue: Promise<void> = Promise.resolve();
  private lastSync = 0;
  private retry = 0;
  private listeners = new Set<() => void>();

  constructor(private library: Library) {
    library.onLocalChange = (c) => { void this.enqueue(() => this.push(c)); };
    void this.enqueue(() => this.forgetOldAccounts());
    account.subscribe((user) => {
      this.user = user;
      this.store = user ? new HttpStore(() => account.expired()) : null;
      if (user) void this.syncNow();
      else this.set({ busy: false, error: false, text: account.enabled ? 'Saved in this browser only. Sign in to keep it in your account.' : '' });
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.user && Date.now() - this.lastSync > REFRESH_AFTER) void this.syncNow();
    });
  }

  subscribe(fn: () => void): void { this.listeners.add(fn); }

  /**
   * After a change of account system, items here are still marked as synced with accounts that
   * no longer exist, and sync would remove them from this browser. Clear those marks once, so
   * the items upload to whichever account signs in next.
   */
  private async forgetOldAccounts(): Promise<void> {
    if (localStorage.getItem(BACKEND) === BACKEND_NOW) return;
    await this.library.loaded;
    for (const item of this.library.items) if (item.syncedTo) await this.library.clearSynced(item.id);
    localStorage.removeItem(TOMBSTONES);
    localStorage.setItem(BACKEND, BACKEND_NOW);
  }

  private set(s: Partial<SyncState>): void {
    this.state = { ...this.state, ...s };
    for (const fn of this.listeners) fn();
  }

  /** Runs sync jobs one at a time, in order. */
  private enqueue(job: () => Promise<void>): Promise<void> {
    this.queue = this.queue.then(job, job);
    return this.queue;
  }

  private fail(err: unknown): void {
    if (!this.user) return; // signed out meanwhile (e.g. the session ended): nothing to retry
    console.error('Library sync failed', err);
    const msg = (err instanceof Error ? err.message : String(err)).replace(/\.$/, '');
    const offline = !navigator.onLine || /fetch|network/i.test(msg);
    this.set({ busy: false, error: true, text: offline ? 'Offline: changes are saved here and will sync when you\'re back online.' : `Sync problem: ${msg}. It will try again.` });
    clearTimeout(this.retry);
    this.retry = window.setTimeout(() => { if (this.user) void this.syncNow(); }, 30_000);
  }

  private done(): void {
    this.lastSync = Date.now();
    const n = this.library.items.length;
    const text = n === 0 ? 'Synced. Items you save will be kept in your account.'
      : n === 1 ? 'Your item is synced to your account.'
      : `All ${plural(n, 'item')} are synced to your account.`;
    this.set({ busy: false, error: false, text });
  }

  /** Sends one change made in this browser to the account. */
  private async push(c: LocalChange): Promise<void> {
    const store = this.store, user = this.user;
    if (c.type === 'remove') {
      if (!c.meta.syncedTo) return; // never reached an account
      const t = readTombstones();
      t[c.meta.id] = { user: c.meta.syncedTo, at: Date.now() };
      writeTombstones(t);
      if (!store || !user || user.id !== c.meta.syncedTo) return;
      try {
        await store.markDeleted(c.meta.id, t[c.meta.id].at);
        const t2 = readTombstones(); delete t2[c.meta.id]; writeTombstones(t2);
        this.done();
      } catch (err) { this.fail(err); }
      return;
    }
    if (!store || !user) return;
    try {
      const meta = this.library.get(c.meta.id);
      if (!meta) return; // removed meanwhile
      if (c.type === 'update' && meta.syncedTo === user.id) {
        this.set({ busy: true, text: 'Saving change…' });
        await store.updateMeta(meta);
      } else {
        this.set({ busy: true, text: `Uploading "${meta.name}"…` });
        await this.upload(store, meta);
        await this.library.setSynced(meta.id, user.id);
      }
      this.done();
    } catch (err) { this.fail(err); }
  }

  private async upload(store: CloudStore, meta: LibraryMeta): Promise<void> {
    await store.upload(meta, await this.library.clip(meta.id), await this.library.plan(meta.id));
  }

  /** Brings this browser and the account in step (see the top of this file). */
  syncNow(): Promise<void> {
    return this.enqueue(async () => {
      const store = this.store, user = this.user;
      if (!store || !user) return;
      clearTimeout(this.retry);
      this.set({ busy: true, error: false, text: 'Syncing…' });
      try {
        await this.library.loaded;
        await this.fullSync(store, user.id);
        this.done();
      } catch (err) { this.fail(err); }
    });
  }

  private async fullSync(store: CloudStore, uid: string): Promise<void> {
    const remote = new Map<string, RemoteItem>((await store.list()).map((r) => [r.meta.id, r]));
    if (this.user?.id !== uid) return; // signed out meanwhile
    const uploads: LibraryMeta[] = [];

    for (const l of [...this.library.items]) {
      if (l.syncedTo && l.syncedTo !== uid) { await this.library.dropLocal(l.id); continue; } // another account's
      const r = remote.get(l.id);
      remote.delete(l.id);
      const lm = modifiedAt(l);
      if (!r) {
        if (l.syncedTo === uid) await this.library.dropLocal(l.id); // gone from the account
        else uploads.push(l);
      } else if (r.deleted) {
        if (r.meta.modified! >= lm) await this.library.dropLocal(l.id); // deleted on another device
        else uploads.push(l); // changed here after it was deleted elsewhere: keep it
      } else if (r.meta.modified! > lm) {
        if (blocksAt(r.meta) !== blocksAt(l)) {
          const { clip, plan } = await store.download(r.meta); // its plan was edited elsewhere
          await this.library.putFromCloud({ ...r.meta, syncedTo: uid }, clip, plan);
        } else {
          await this.library.putFromCloud({ ...r.meta, syncedTo: uid });
        }
      } else {
        if (lm > r.meta.modified!) {
          if (blocksAt(l) !== blocksAt(r.meta)) await this.upload(store, l); // its plan was edited here
          else await store.updateMeta(l);
        }
        await this.library.setSynced(l.id, uid);
      }
    }

    for (const [i, l] of uploads.entries()) {
      this.set({ text: `Uploading ${i + 1} of ${uploads.length}…` });
      await this.upload(store, l);
      await this.library.setSynced(l.id, uid);
    }

    // Left in `remote`: items this browser doesn't have.
    const tomb = readTombstones();
    const downloads: RemoteItem[] = [];
    for (const r of remote.values()) {
      if (r.deleted) continue;
      const t = tomb[r.meta.id];
      if (t && t.user === uid && t.at >= r.meta.modified!) await store.markDeleted(r.meta.id, t.at); // deleted here while offline
      else downloads.push(r);
    }
    for (const [i, r] of downloads.entries()) {
      this.set({ text: `Downloading ${i + 1} of ${downloads.length}…` });
      try {
        const { clip, plan } = await store.download(r.meta);
        await this.library.putFromCloud({ ...r.meta, syncedTo: uid }, clip, plan);
      } catch (err) {
        console.warn(`Couldn't download "${r.meta.name}"`, err); // skip it; the next sync tries again
      }
    }
    for (const id of Object.keys(tomb)) if (tomb[id].user === uid) delete tomb[id];
    writeTombstones(tomb);
  }
}
