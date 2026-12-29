// Turns whatever the user handed us (folder, dropped files, .zip, URL) into
// a flat map of world-relative paths to Blobs, rooted at the folder holding level.dat.

import { gunzipSync, unzip } from 'fflate';
import { type NbtCompound, nbt, readNbt } from './nbt';
import { parseRegionName } from './region';
import { DIMENSIONS, DIM_FOLDER, Dimension, PlayerFound, WorldInfo, parseDimension } from './types';

export type WorldFiles = Map<string, Blob>;

function normalize(entries: [string, Blob][]): WorldFiles {
  const paths = entries.map(([p]) => p.replace(/\\/g, '/').replace(/^\/+/, ''));
  const levels = paths.filter((p) => p === 'level.dat' || p.endsWith('/level.dat'));
  if (!levels.length) throw new Error('No level.dat found. Pick the world folder itself (the one containing level.dat and region/).');
  levels.sort((a, b) => a.split('/').length - b.split('/').length);
  const root = levels[0].slice(0, -'level.dat'.length);
  const out: WorldFiles = new Map();
  entries.forEach(([, blob], i) => {
    const p = paths[i];
    if (p.startsWith(root)) out.set(p.slice(root.length), blob);
  });
  return out;
}

export function fromFileList(list: FileList | File[]): WorldFiles {
  return normalize([...list].map((f) => [f.webkitRelativePath || f.name, f]));
}

export async function fromZip(data: ArrayBuffer): Promise<WorldFiles> {
  const files = await new Promise<Record<string, Uint8Array>>((res, rej) =>
    unzip(new Uint8Array(data), (err, out) => (err ? rej(err) : res(out))),
  );
  return normalize(
    Object.entries(files)
      .filter(([p]) => !p.endsWith('/'))
      .map(([p, bytes]) => [p, new Blob([bytes as Uint8Array<ArrayBuffer>])]),
  );
}

export async function fromUrl(url: string): Promise<WorldFiles> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not download ${url} (${res.status})`);
  return fromZip(await res.arrayBuffer());
}

/** Handles a drag-and-drop of a world folder or a .zip file. */
export async function fromDrop(dt: DataTransfer): Promise<WorldFiles> {
  const items = [...dt.items].map((i) => i.webkitGetAsEntry()).filter((e): e is FileSystemEntry => !!e);
  if (items.length === 1 && items[0].isFile && items[0].name.toLowerCase().endsWith('.zip')) {
    const file = await new Promise<File>((res, rej) => (items[0] as FileSystemFileEntry).file(res, rej));
    return fromZip(await file.arrayBuffer());
  }
  const out: [string, Blob][] = [];
  const walk = async (entry: FileSystemEntry, prefix: string): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej));
      out.push([prefix + entry.name, file]);
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        await Promise.all(batch.map((e) => walk(e, prefix + entry.name + '/')));
      }
    }
  };
  await Promise.all(items.map((e) => walk(e, '')));
  return normalize(out);
}

async function readGzNbt(blob: Blob): Promise<NbtCompound> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  // level.dat is gzipped; tolerate uncompressed files too.
  return readNbt(bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes);
}

function readPlayer(tag: NbtCompound, name: string): PlayerFound | null {
  const pos = nbt.list(tag.Pos);
  if (pos.length < 3) return null;
  const rot = nbt.list(tag.Rotation);
  return {
    name,
    dim: parseDimension(tag.Dimension),
    x: nbt.num(pos[0]), y: nbt.num(pos[1]), z: nbt.num(pos[2]),
    yaw: nbt.num(rot[0]),
  };
}

export function regionBlobs(files: WorldFiles): Record<Dimension, Record<string, Blob>> {
  const out: Record<Dimension, Record<string, Blob>> = { overworld: {}, nether: {}, end: {} };
  for (const dim of DIMENSIONS) {
    const prefix = DIM_FOLDER[dim] + '/';
    for (const [path, blob] of files) {
      if (!path.startsWith(prefix)) continue;
      const rc = parseRegionName(path.slice(prefix.length));
      if (rc && blob.size >= 8192) out[dim][`${rc[0]},${rc[1]}`] = blob;
    }
  }
  return out;
}

export async function readWorldInfo(files: WorldFiles): Promise<WorldInfo> {
  const level = await readGzNbt(files.get('level.dat')!);
  const data = nbt.obj(level.Data) ?? {};

  // Spawn: newer versions use a "spawn" compound, older ones SpawnX/Y/Z.
  const spawnTag = nbt.obj(data.spawn);
  const spawnPos = spawnTag?.pos instanceof Int32Array ? spawnTag.pos : null;
  const spawn = spawnPos
    ? { x: spawnPos[0], y: spawnPos[1], z: spawnPos[2], dim: parseDimension(spawnTag?.dimension) }
    : { x: nbt.num(data.SpawnX), y: nbt.num(data.SpawnY, 64), z: nbt.num(data.SpawnZ), dim: 'overworld' as Dimension };

  const players: PlayerFound[] = [];
  const single = nbt.obj(data.Player);
  if (single) {
    const p = readPlayer(single, 'You');
    if (p) players.push(p);
  }
  if (!players.length) {
    for (const [path, blob] of files) {
      const m = /^playerdata\/([0-9a-f-]+)\.dat$/i.exec(path);
      if (!m) continue;
      try {
        const p = readPlayer(await readGzNbt(blob), `Player ${m[1].slice(0, 8)}`);
        if (p) players.push(p);
      } catch { /* skip unreadable player files */ }
    }
  }

  const gen = nbt.obj(data.WorldGenSettings);
  const seed = gen?.seed ?? data.RandomSeed;
  const blobs = regionBlobs(files);

  return {
    name: nbt.str(data.LevelName, 'Untitled world'),
    version: nbt.str(nbt.obj(data.Version)?.Name, 'unknown'),
    dataVersion: nbt.num(data.DataVersion),
    seed: typeof seed === 'bigint' ? seed.toString() : undefined,
    spawn,
    players,
    regions: {
      overworld: Object.keys(blobs.overworld),
      nether: Object.keys(blobs.nether),
      end: Object.keys(blobs.end),
    },
  };
}

/** The parts of a world we read, from a folder opened with the File System Access API. */
export async function fromDirectoryHandle(dir: FileSystemDirectoryHandle): Promise<WorldFiles> {
  const out: WorldFiles = new Map();
  try {
    out.set('level.dat', await (await dir.getFileHandle('level.dat')).getFile());
  } catch {
    throw new Error('No level.dat in that folder. Pick the world folder itself (the one containing level.dat and region/).');
  }
  for (const sub of ['region', 'DIM-1/region', 'DIM1/region', 'playerdata']) {
    let d: FileSystemDirectoryHandle = dir;
    try {
      for (const seg of sub.split('/')) d = await d.getDirectoryHandle(seg);
    } catch { continue; } // folder doesn't exist in this world
    for await (const [name, h] of d.entries()) {
      if (h.kind === 'file') out.set(`${sub}/${name}`, await (h as FileSystemFileHandle).getFile());
    }
  }
  return out;
}
