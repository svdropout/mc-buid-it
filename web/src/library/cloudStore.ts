// The account's copy of the library, on our own server (server/library.ts): a metadata row per
// item and a one-item backup zip per item. Sync (sync.ts) only uses the CloudStore interface.

import type { Clip } from '../build/editor';
import { cleanMeta, exportLibrary, readBackup } from './backup';
import type { LibraryMeta } from './library';
import type { SavedPlan } from './plan';

export interface RemoteItem { meta: LibraryMeta; deleted: boolean }

export interface CloudStore {
  /** Every item in the account, including deleted ones (deleted: true). */
  list(): Promise<RemoteItem[]>;
  /** Uploads an item's blocks (and plan, for AI items) and metadata. */
  upload(meta: LibraryMeta, clip: Clip, plan?: SavedPlan): Promise<void>;
  /** Updates only the metadata (name, anchor, ...). */
  updateMeta(meta: LibraryMeta): Promise<void>;
  /** Downloads an item's blocks and plan. */
  download(meta: LibraryMeta): Promise<{ clip: Clip; plan?: SavedPlan }>;
  /** Marks an item deleted (so other devices remove it) and deletes its blocks. */
  markDeleted(id: string, at: number): Promise<void>;
}

interface Row {
  id: string; name: string; created: number; modified: number;
  sx: number; sy: number; sz: number; count: number;
  anchor: LibraryMeta['anchor']; thumb: string; source: LibraryMeta['source'] | null; deleted: boolean;
  plan: boolean; blocksAt: number | null;
}

export class HttpStore implements CloudStore {
  /** onSignedOut runs when the server says the session is gone. */
  constructor(private onSignedOut: () => void) {}

  private async call(path: string, init?: RequestInit): Promise<Response> {
    const res = await fetch(path, { cache: 'no-store', ...init });
    if (res.status === 401) this.onSignedOut();
    if (!res.ok) {
      const j = await res.json().catch(() => ({})) as { error?: string };
      throw new Error(j.error ?? `HTTP ${res.status}`);
    }
    return res;
  }

  private metaBody(meta: LibraryMeta): string {
    return JSON.stringify({
      name: meta.name, created: Math.round(meta.created), modified: Math.round(meta.modified ?? meta.created),
      sx: meta.sx, sy: meta.sy, sz: meta.sz, count: meta.count, anchor: meta.anchor, thumb: meta.thumb, source: meta.source ?? null,
      plan: !!meta.plan, blocksAt: Math.round(meta.blocksAt ?? meta.created),
    });
  }

  async list(): Promise<RemoteItem[]> {
    const out: RemoteItem[] = [];
    for (let after = ''; ;) {
      const { items, more } = await (await this.call(`/api/library?after=${encodeURIComponent(after)}`)).json() as { items: Row[]; more: boolean };
      for (const r of items) {
        try {
          out.push({ meta: cleanMeta({ ...r, source: r.source ?? undefined, blocksAt: r.blocksAt ?? undefined }), deleted: r.deleted });
        } catch (err) {
          console.warn('Skipping a damaged library row', r.id, err);
        }
      }
      if (!more || !items.length) return out;
      after = items[items.length - 1].id;
    }
  }

  async upload(meta: LibraryMeta, clip: Clip, plan?: SavedPlan): Promise<void> {
    const zip = exportLibrary([{ meta, clip, plan }]);
    await this.call(`/api/library/${meta.id}/file`, { method: 'PUT', headers: { 'content-type': 'application/zip' }, body: zip });
    // The row goes in after the file, so a row always has blocks to download.
    await this.updateMeta(meta);
  }

  async updateMeta(meta: LibraryMeta): Promise<void> {
    await this.call(`/api/library/${meta.id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: this.metaBody(meta) });
  }

  async download(meta: LibraryMeta): Promise<{ clip: Clip; plan?: SavedPlan }> {
    const res = await this.call(`/api/library/${meta.id}/file`);
    const { items } = readBackup(new Uint8Array(await res.arrayBuffer()));
    const item = items.find((i) => i.meta.id === meta.id);
    if (!item) throw new Error('The stored file for this item is damaged.');
    if (item.clip.sx !== meta.sx || item.clip.sy !== meta.sy || item.clip.sz !== meta.sz) throw new Error('The stored file doesn\'t match this item.');
    return { clip: item.clip, plan: item.plan };
  }

  async markDeleted(id: string, at: number): Promise<void> {
    await this.call(`/api/library/${id}?at=${Math.round(at)}`, { method: 'DELETE' });
  }
}
