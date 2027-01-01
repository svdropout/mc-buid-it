// Saves edits into the world's region files: straight into the folder when the browser
// allows it (Chrome/Edge, with a backup first), otherwise as a zip to copy in by hand.

import { zipSync } from 'fflate';
import type { WorkerPool } from '../worker/pool';
import { DIM_FOLDER, Dimension } from '../world/types';
import type { Editor } from './editor';

export interface SaveResult {
  mode: 'folder' | 'zip';
  files: string[];
  backupFolder?: string;
  skipped: number;
}

async function dirAt(root: FileSystemDirectoryHandle, path: string[]): Promise<FileSystemDirectoryHandle> {
  let d = root;
  for (const seg of path) d = await d.getDirectoryHandle(seg, { create: true });
  return d;
}

async function writeFile(root: FileSystemDirectoryHandle, path: string, bytes: Uint8Array): Promise<void> {
  const parts = path.split('/');
  const dir = await dirAt(root, parts.slice(0, -1));
  const fh = await dir.getFileHandle(parts[parts.length - 1], { create: true });
  const w = await fh.createWritable();
  await w.write(bytes as Uint8Array<ArrayBuffer>);
  await w.close();
}

async function readExisting(root: FileSystemDirectoryHandle, path: string): Promise<Uint8Array | null> {
  try {
    const parts = path.split('/');
    let d = root;
    for (const seg of parts.slice(0, -1)) d = await d.getDirectoryHandle(seg);
    const f = await (await d.getFileHandle(parts[parts.length - 1])).getFile();
    return new Uint8Array(await f.arrayBuffer());
  } catch {
    return null;
  }
}

function download(bytes: Uint8Array, name: string): void {
  const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/zip' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Asks for write access to the world folder. Call this straight from a click:
 * browsers only show the permission prompt during a user gesture.
 */
export async function requestWriteAccess(handle: FileSystemDirectoryHandle | null): Promise<boolean> {
  if (!handle) return false;
  const opts = { mode: 'readwrite' as const };
  try {
    return (await handle.queryPermission(opts)) === 'granted' || (await handle.requestPermission(opts)) === 'granted';
  } catch {
    return false;
  }
}

/** Writes edits into the folder when `handle` is writable, otherwise downloads a zip. */
export async function saveEdits(
  editor: Editor,
  pool: WorkerPool,
  handle: FileSystemDirectoryHandle | null,
  writable: boolean,
  worldName: string,
  onProgress: (msg: string) => void,
): Promise<SaveResult> {
  // Build every changed region file first, so nothing is written if one fails.
  const regions = editor.changedRegions;
  const built: { path: string; bytes: Uint8Array }[] = [];
  let skipped = 0;
  for (let i = 0; i < regions.length; i++) {
    onProgress(`Preparing region ${i + 1}/${regions.length}…`);
    const [dim, rest] = regions[i].split(':') as [Dimension, string];
    const [rx, rz] = rest.split(',').map(Number);
    const r = await pool.exportRegion(dim, rx, rz);
    skipped += r.skipped;
    if (r.bytes) built.push({ path: `${DIM_FOLDER[dim]}/r.${rx}.${rz}.mca`, bytes: r.bytes });
  }

  if (handle && writable) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const backupRoot = `rusty-build-it-backups/${stamp}`;
    for (const f of built) {
      onProgress(`Backing up ${f.path}…`);
      const old = await readExisting(handle, f.path);
      if (old) await writeFile(handle, `${backupRoot}/${f.path}`, old);
    }
    for (const f of built) {
      onProgress(`Writing ${f.path}…`);
      await writeFile(handle, f.path, f.bytes);
    }
    editor.markSaved();
    return { mode: 'folder', files: built.map((f) => f.path), backupFolder: backupRoot, skipped };
  }

  const files: Record<string, Uint8Array> = {};
  for (const f of built) files[f.path] = f.bytes;
  files['HOW-TO-INSTALL.txt'] = new TextEncoder().encode(
    `Edited region files from Rusty Build It for "${worldName}".\n\n` +
      '1. Close the world in Minecraft.\n' +
      '2. Back up your world folder.\n' +
      '3. Copy the folders in this zip into the world folder, replacing the existing files.\n',
  );
  download(zipSync(files, { level: 1 }), `${worldName.replace(/[^\w-]+/g, '_')}-edits.zip`);
  editor.markSaved();
  return { mode: 'zip', files: built.map((f) => f.path), skipped };
}
