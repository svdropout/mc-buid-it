// The account's copy of the library, in Supabase: a row per item (public.library_items) and a
// one-item backup zip per item in the "library" storage bucket at <user id>/<item id>.zip.
// Sync (sync.ts) only uses the CloudStore interface, so another provider would replace this file.

import type { SupabaseClient } from '@supabase/supabase-js';
import type { Clip } from '../build/editor';
import { cleanMeta, exportLibrary, readBackup } from './backup';
import type { LibraryMeta } from './library';

export interface RemoteItem { meta: LibraryMeta; deleted: boolean }

export interface CloudStore {
  /** Every item in the account, including deleted ones (deleted: true). */
  list(): Promise<RemoteItem[]>;
  /** Uploads an item's blocks and metadata. */
  upload(meta: LibraryMeta, clip: Clip): Promise<void>;
  /** Updates only the metadata (name, anchor, ...). */
  updateMeta(meta: LibraryMeta): Promise<void>;
  /** Downloads an item's blocks. */
  download(meta: LibraryMeta): Promise<Clip>;
  /** Marks an item deleted (so other devices remove it) and deletes its blocks. */
  markDeleted(id: string, at: number): Promise<void>;
}

const BUCKET = 'library';
const PAGE = 1000;

interface Row {
  id: string; name: string; created: number; modified: number;
  sx: number; sy: number; sz: number; count: number;
  anchor: unknown; thumb: string; source: unknown; deleted: boolean;
}

export class SupabaseStore implements CloudStore {
  constructor(private sb: SupabaseClient, private userId: string) {}

  private path(id: string): string { return `${this.userId}/${id}.zip`; }

  private row(meta: LibraryMeta): Row & { user_id: string } {
    return {
      user_id: this.userId,
      id: meta.id, name: meta.name, created: Math.round(meta.created), modified: Math.round(meta.modified ?? meta.created),
      sx: meta.sx, sy: meta.sy, sz: meta.sz, count: meta.count,
      anchor: meta.anchor, thumb: meta.thumb, source: meta.source ?? null, deleted: false,
    };
  }

  async list(): Promise<RemoteItem[]> {
    const out: RemoteItem[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await this.sb.from('library_items')
        .select('id, name, created, modified, sx, sy, sz, count, anchor, thumb, source, deleted')
        .order('id').range(from, from + PAGE - 1);
      if (error) throw new Error(error.message);
      for (const r of data as Row[]) {
        try {
          out.push({ meta: cleanMeta({ ...r, source: (r.source ?? undefined) as LibraryMeta['source'], anchor: r.anchor as LibraryMeta['anchor'] }), deleted: r.deleted });
        } catch (err) {
          console.warn('Skipping a damaged library row', r.id, err);
        }
      }
      if (data.length < PAGE) return out;
    }
  }

  async upload(meta: LibraryMeta, clip: Clip): Promise<void> {
    const zip = exportLibrary([{ meta, clip }]);
    const { error: e1 } = await this.sb.storage.from(BUCKET).upload(this.path(meta.id), zip, { upsert: true, contentType: 'application/zip' });
    if (e1) throw new Error(e1.message);
    // The row goes in after the file, so a row always has blocks to download.
    const { error: e2 } = await this.sb.from('library_items').upsert(this.row(meta), { onConflict: 'user_id,id' });
    if (e2) throw new Error(e2.message);
  }

  async updateMeta(meta: LibraryMeta): Promise<void> {
    const { user_id: _, id: __, ...fields } = this.row(meta);
    const { error } = await this.sb.from('library_items').update(fields).eq('id', meta.id);
    if (error) throw new Error(error.message);
  }

  async download(meta: LibraryMeta): Promise<Clip> {
    const { data, error } = await this.sb.storage.from(BUCKET).download(this.path(meta.id));
    if (error || !data) throw new Error(error?.message ?? 'Download failed');
    const { items } = readBackup(new Uint8Array(await data.arrayBuffer()));
    const item = items.find((i) => i.meta.id === meta.id);
    if (!item) throw new Error('The stored file for this item is damaged.');
    if (item.clip.sx !== meta.sx || item.clip.sy !== meta.sy || item.clip.sz !== meta.sz) throw new Error('The stored file doesn\'t match this item.');
    return item.clip;
  }

  async markDeleted(id: string, at: number): Promise<void> {
    const { error } = await this.sb.from('library_items').update({ deleted: true, modified: Math.round(at) }).eq('id', id);
    if (error) throw new Error(error.message);
    const { error: e2 } = await this.sb.storage.from(BUCKET).remove([this.path(id)]);
    if (e2) console.warn('Could not delete the stored file', id, e2.message); // the row already says it's gone
  }
}
