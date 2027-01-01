// Library backups: a zip holding a manifest and each item's blocks.
//
//   manifest.json            { format, version, exported, items: LibraryMeta[] }
//   items/<id>/palette.json  block states
//   items/<id>/positions.bin Int32 little-endian [x, y, z, ...] relative to the item's corner
//   items/<id>/blocks.bin    Uint16 little-endian palette index per position
//   items/<id>/plan.json     the Opus plan, for AI-generated items (see plan.ts)

import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import type { Clip } from '../build/editor';
import { STATE_RE } from '../world/state';
import type { LibraryMeta } from './library';
import { cleanPlan, type SavedPlan } from './plan';

const FORMAT = 'rusty-build-it-library';
/** Backups from before the rename (MC Buildit). */
const OLD_FORMAT = 'mc-buildit-library';
const VERSION = 1;
const MAX_SIDE = 1024;

const littleEndian = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

/** Typed array -> little-endian bytes (copied, so the original stays untouched). */
function toLE(a: Int32Array | Uint16Array): Uint8Array {
  const bytes = new Uint8Array(a.buffer.slice(a.byteOffset, a.byteOffset + a.byteLength));
  if (!littleEndian) swap(bytes, a.BYTES_PER_ELEMENT);
  return bytes;
}

function swap(bytes: Uint8Array, size: number): void {
  for (let i = 0; i < bytes.length; i += size) bytes.subarray(i, i + size).reverse();
}

function fromLE<T extends Int32Array | Uint16Array>(bytes: Uint8Array, Kind: { new (b: ArrayBuffer): T; BYTES_PER_ELEMENT: number }): T {
  if (bytes.length % Kind.BYTES_PER_ELEMENT) throw new Error('A block data file in the backup is damaged.');
  const copy = bytes.slice();
  if (!littleEndian) swap(copy, Kind.BYTES_PER_ELEMENT);
  return new Kind(copy.buffer);
}

export interface BackupItem { meta: LibraryMeta; clip: Clip; plan?: SavedPlan }

export function exportLibrary(items: BackupItem[]): Blob {
  const files: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = {};
  for (const { meta, clip, plan } of items) {
    const dir = `items/${meta.id}/`;
    if (plan) files[dir + 'plan.json'] = strToU8(JSON.stringify(plan));
    files[dir + 'palette.json'] = strToU8(JSON.stringify(clip.blocks.palette));
    files[dir + 'positions.bin'] = toLE(clip.positions);
    files[dir + 'blocks.bin'] = toLE(clip.blocks.idx);
  }
  // syncedTo is this browser's link to an account: leave it out of files.
  const metas = items.map(({ meta, plan }) => { const { syncedTo: _, ...rest } = meta; return { ...rest, plan: !!plan || undefined }; });
  const manifest = { format: FORMAT, version: VERSION, exported: new Date().toISOString(), items: metas };
  files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 1));
  const zip = zipSync(files, { level: 6 });
  return new Blob([zip as BlobPart], { type: 'application/zip' });
}

/** Reads a backup zip. Throws with a readable message if it isn't one. Damaged items are skipped. */
export function readBackup(data: Uint8Array): { items: BackupItem[]; damaged: string[] } {
  let files: Record<string, Uint8Array>;
  try { files = unzipSync(data); } catch { throw new Error("That file isn't a zip. Choose a Rusty Build It library backup."); }
  const raw = files['manifest.json'];
  if (!raw) throw new Error("That zip isn't a Rusty Build It library backup (it has no manifest.json).");
  let manifest: { format?: string; version?: number; items?: unknown };
  try { manifest = JSON.parse(strFromU8(raw)); } catch { throw new Error('The backup\'s manifest is damaged.'); }
  if ((manifest.format !== FORMAT && manifest.format !== OLD_FORMAT) || !Array.isArray(manifest.items)) throw new Error("That zip isn't a Rusty Build It library backup.");
  if ((manifest.version ?? 0) > VERSION) throw new Error('That backup was made by a newer version of Rusty Build It.');

  const items: BackupItem[] = [];
  const damaged: string[] = [];
  for (const m of manifest.items as Partial<LibraryMeta>[]) {
    const name = typeof m?.name === 'string' ? m.name : 'Unnamed item';
    try {
      items.push(readItem(m, files));
    } catch (err) {
      console.warn(`Skipping library item "${name}"`, err);
      damaged.push(name);
    }
  }
  return { items, damaged };
}

function readItem(m: Partial<LibraryMeta>, files: Record<string, Uint8Array>): BackupItem {
  const meta = cleanMeta(m);
  const { sx, sy, sz } = meta;
  const dir = `items/${meta.id}/`;
  const pal = files[dir + 'palette.json'], pos = files[dir + 'positions.bin'], blk = files[dir + 'blocks.bin'];
  if (!pal || !pos || !blk) throw new Error('Missing block data');
  const palette = JSON.parse(strFromU8(pal)) as unknown;
  if (!Array.isArray(palette) || !palette.length || !palette.every((s) => typeof s === 'string' && STATE_RE.test(s))) throw new Error('Bad palette');
  const positions = fromLE(pos, Int32Array);
  const idx = fromLE(blk, Uint16Array);
  if (positions.length !== idx.length * 3) throw new Error('Block count mismatch');
  for (let i = 0; i < idx.length; i++) {
    if (idx[i] >= palette.length) throw new Error('Bad palette index');
    const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
    if (x < 0 || y < 0 || z < 0 || x >= sx || y >= sy || z >= sz) throw new Error('Block outside the item');
  }
  if (typeof m.count !== 'number') meta.count = idx.length;
  // A damaged plan doesn't lose the item: it just becomes a plain item.
  let plan: SavedPlan | undefined;
  const rawPlan = files[dir + 'plan.json'];
  if (rawPlan) {
    try { plan = cleanPlan(JSON.parse(strFromU8(rawPlan))); } catch (err) { console.warn(`The plan of "${meta.name}" is damaged`, err); }
  }
  meta.plan = !!plan || undefined;
  return { meta, clip: { sx, sy, sz, positions, blocks: { palette: palette as string[], idx } }, plan };
}

/**
 * Checks item metadata from outside this browser (a backup file or the account) and keeps only
 * safe values. Throws if the id or size is unusable.
 */
export function cleanMeta(m: Partial<LibraryMeta>): LibraryMeta {
  const int = (v: unknown, lo: number, hi: number) => {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < lo || v > hi) throw new Error(`Bad number ${v}`);
    return v;
  };
  if (typeof m.id !== 'string' || !/^[\w-]{1,64}$/.test(m.id)) throw new Error('Bad id');
  const sx = int(m.sx, 1, MAX_SIDE), sy = int(m.sy, 1, MAX_SIDE), sz = int(m.sz, 1, MAX_SIDE);
  const a = m.anchor ?? { x: 0, y: 0, z: 0 };
  const clampA = (v: unknown, n: number) => Math.max(0, Math.min(n - 1, Math.round(Number(v) || 0)));
  const created = typeof m.created === 'number' && Number.isFinite(m.created) ? m.created : Date.now();
  return {
    id: m.id,
    name: (typeof m.name === 'string' && m.name.trim()) ? m.name.trim().slice(0, 120) : 'Imported build',
    created,
    modified: typeof m.modified === 'number' && Number.isFinite(m.modified) ? m.modified : created,
    sx, sy, sz,
    count: typeof m.count === 'number' && m.count >= 0 ? Math.floor(m.count) : 0,
    anchor: { x: clampA(a.x, sx), y: clampA(a.y, sy), z: clampA(a.z, sz) },
    // Only keep thumbnails that are plain PNG data URLs.
    thumb: typeof m.thumb === 'string' && /^data:image\/png;base64,[A-Za-z0-9+/=]*$/.test(m.thumb) ? m.thumb : '',
    source: m.source && typeof m.source === 'object' ? {
      world: String(m.source.world ?? '').slice(0, 200), dim: String(m.source.dim ?? '').slice(0, 40),
      x: Number(m.source.x) || 0, y: Number(m.source.y) || 0, z: Number(m.source.z) || 0,
    } : undefined,
    plan: m.plan === true || undefined,
    blocksAt: typeof m.blocksAt === 'number' && Number.isFinite(m.blocksAt) ? m.blocksAt : undefined,
  };
}

/** Saves a blob through the browser's download prompt. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function backupName(label: string): string {
  const day = new Date().toISOString().slice(0, 10);
  const safe = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'item';
  return `rusty-build-it-${safe}-${day}.zip`;
}
