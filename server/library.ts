// The account's copy of the library. Every query is limited to the signed-in user's rows.
//
// GET    /api/library?after=<id>      ->  { items: Row[], more: boolean }  (incl. deleted ones)
// PUT    /api/library/<id>/file       body: one-item backup zip
// PUT    /api/library/<id>            body: item metadata JSON (the file must be uploaded first)
// GET    /api/library/<id>/file       ->  the zip
// DELETE /api/library/<id>?at=<ms>    marks the item deleted (other devices remove it) and drops the file

import type { Db } from './db.js';
import type { User } from './auth.js';

export const MAX_FILE = 50 * 1024 * 1024;
const PAGE = 500;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

export class LibraryError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function validId(id: string): string {
  if (!ID_RE.test(id)) throw new LibraryError(400, 'Bad item id.');
  return id;
}

interface MetaRow {
  name: string; created: number; modified: number; sx: number; sy: number; sz: number; count: number;
  anchor: { x: number; y: number; z: number }; thumb: string;
  source: { world: string; dim: string; x: number; y: number; z: number } | null;
  /** AI item with its plan in the file. */
  plan: boolean;
  /** When the item's blocks were last set (ms). */
  blocksAt: number;
}

/** Checks metadata from the browser; the browser cleans it again when reading it back. */
function cleanRow(m: Record<string, unknown>): MetaRow {
  const int = (v: unknown, lo: number, hi: number) => {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < lo || v > hi) throw new LibraryError(400, 'Bad item metadata.');
    return v;
  };
  const time = (v: unknown) => int(typeof v === 'number' ? Math.round(v) : v, 0, 8.64e15);
  const sx = int(m.sx, 1, 1024), sy = int(m.sy, 1, 1024), sz = int(m.sz, 1, 1024);
  const a = (m.anchor ?? {}) as Record<string, unknown>;
  const thumb = typeof m.thumb === 'string' ? m.thumb : '';
  if (thumb.length > 300_000 || (thumb && !/^data:image\/png;base64,[A-Za-z0-9+/=]*$/.test(thumb))) throw new LibraryError(400, 'Bad thumbnail.');
  const s = m.source && typeof m.source === 'object' ? m.source as Record<string, unknown> : null;
  return {
    name: typeof m.name === 'string' && m.name.trim() ? m.name.trim().slice(0, 120) : 'Untitled',
    created: time(m.created),
    modified: time(m.modified ?? m.created),
    sx, sy, sz,
    count: int(m.count ?? 0, 0, 1024 ** 3),
    anchor: { x: int(a.x ?? 0, 0, sx - 1), y: int(a.y ?? 0, 0, sy - 1), z: int(a.z ?? 0, 0, sz - 1) },
    thumb,
    plan: m.plan === true,
    blocksAt: time(m.blocksAt ?? m.created),
    source: s ? {
      world: String(s.world ?? '').slice(0, 200), dim: String(s.dim ?? '').slice(0, 40),
      x: Number(s.x) || 0, y: Number(s.y) || 0, z: Number(s.z) || 0,
    } : null,
  };
}

export async function listItems(db: Db, user: User, after: string) {
  const { rows } = await db.query(
    `select id, name, created, modified, sx, sy, sz, count, anchor, thumb, source, deleted, plan, coalesce(blocks_at, created) as "blocksAt"
     from library_items where user_id = $1 and id > $2 order by id limit $3`, [user.id, after, PAGE + 1]);
  const more = rows.length > PAGE;
  // bigint columns come back as strings
  const items = rows.slice(0, PAGE).map((r) => ({ ...r, created: Number(r.created), modified: Number(r.modified), blocksAt: Number(r.blocksAt) }));
  return { items, more };
}

export async function putFile(db: Db, user: User, id: string, data: Buffer): Promise<void> {
  // A zip starts with "PK".
  if (data.length < 4 || data[0] !== 0x50 || data[1] !== 0x4b) throw new LibraryError(400, 'That isn\'t a library file.');
  await db.query(
    `insert into library_files (user_id, id, data) values ($1, $2, $3)
     on conflict (user_id, id) do update set data = excluded.data`, [user.id, validId(id), data]);
}

export async function putMeta(db: Db, user: User, id: string, body: Record<string, unknown>): Promise<void> {
  const m = cleanRow(body);
  // Only create a row when its blocks are already stored, so every row has something to download.
  const { rowCount } = await db.query(
    `insert into library_items (user_id, id, name, created, modified, sx, sy, sz, count, anchor, thumb, source, deleted, plan, blocks_at)
     select $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, false, $13, $14
     where exists (select 1 from library_files where user_id = $1 and id = $2)
     on conflict (user_id, id) do update set
       name = excluded.name, created = excluded.created, modified = excluded.modified,
       sx = excluded.sx, sy = excluded.sy, sz = excluded.sz, count = excluded.count,
       anchor = excluded.anchor, thumb = excluded.thumb, source = excluded.source, deleted = false,
       plan = excluded.plan, blocks_at = excluded.blocks_at`,
    [user.id, validId(id), m.name, m.created, m.modified, m.sx, m.sy, m.sz, m.count,
      JSON.stringify(m.anchor), m.thumb, m.source && JSON.stringify(m.source), m.plan, m.blocksAt]);
  if (!rowCount) throw new LibraryError(409, 'Upload the item\'s blocks first.');
}

export async function getFile(db: Db, user: User, id: string): Promise<Buffer> {
  const { rows } = await db.query<{ data: Buffer }>(`select data from library_files where user_id = $1 and id = $2`, [user.id, validId(id)]);
  if (!rows[0]) throw new LibraryError(404, 'That item isn\'t in your account.');
  return rows[0].data;
}

export async function markDeleted(db: Db, user: User, id: string, at: number): Promise<void> {
  validId(id);
  if (!Number.isFinite(at) || at <= 0) throw new LibraryError(400, 'Bad time.');
  const client = await db.connect();
  try {
    await client.query('begin');
    await client.query(`update library_items set deleted = true, modified = $3 where user_id = $1 and id = $2`, [user.id, id, Math.round(at)]);
    await client.query(`delete from library_files where user_id = $1 and id = $2`, [user.id, id]);
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
