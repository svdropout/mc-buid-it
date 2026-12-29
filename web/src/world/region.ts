// Anvil region files (.mca): a 4 KiB location table, then 4 KiB sectors
// holding compressed chunk NBT.

import { gunzipSync, unzlibSync } from 'fflate';
import { type NbtCompound, readNbt } from './nbt';

export class RegionFile {
  private view: DataView;
  constructor(public readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  /** Local chunk coords 0-31. */
  has(lx: number, lz: number): boolean {
    if (this.bytes.length < 8192) return false;
    return this.view.getUint32(4 * (lx + lz * 32)) !== 0;
  }

  readChunk(lx: number, lz: number): NbtCompound | null {
    const raw = this.readChunkBytes(lx, lz);
    return raw ? readNbt(raw) : null;
  }

  /** Decompressed chunk NBT bytes, or null if missing/unsupported. */
  readChunkBytes(lx: number, lz: number): Uint8Array | null {
    if (!this.has(lx, lz)) return null;
    const loc = this.view.getUint32(4 * (lx + lz * 32));
    const offset = (loc >>> 8) * 4096;
    if (offset + 5 > this.bytes.length) return null;
    const length = this.view.getUint32(offset);
    const compression = this.bytes[offset + 4];
    const payload = this.bytes.subarray(offset + 5, offset + 4 + length);
    try {
      let raw: Uint8Array;
      switch (compression) {
        case 1: raw = gunzipSync(payload); break;
        case 2: raw = unzlibSync(payload); break;
        case 3: raw = payload; break;
        default:
          // 4 = LZ4 (opt-in server setting) and 128+ = oversized external
          // .mcc chunks are not supported yet.
          return null;
      }
      return raw;
    } catch (err) {
      console.warn(`Could not read chunk ${lx},${lz}`, err);
      return null;
    }
  }
}

export function parseRegionName(name: string): [number, number] | null {
  const m = /^r\.(-?\d+)\.(-?\d+)\.mca$/.exec(name);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

export interface RawChunk {
  compression: number;
  data: Uint8Array;
}

/** Raw (still compressed) chunk payload, for copying unchanged chunks when saving. */
export function rawChunk(region: RegionFile, lx: number, lz: number): RawChunk | null {
  const b = region.bytes;
  if (!region.has(lx, lz)) return null;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const offset = (view.getUint32(4 * (lx + lz * 32)) >>> 8) * 4096;
  if (offset + 5 > b.length) return null;
  const length = view.getUint32(offset);
  return { compression: b[offset + 4], data: b.subarray(offset + 5, offset + 4 + length) };
}

export function regionTimestamps(region: RegionFile): Uint32Array {
  const b = region.bytes;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const out = new Uint32Array(1024);
  if (b.length >= 8192) for (let i = 0; i < 1024; i++) out[i] = view.getUint32(4096 + i * 4);
  return out;
}

/** Builds a region file from 1024 chunk payloads (index lx + lz * 32). */
export function buildRegion(chunks: (RawChunk | null)[], timestamps: Uint32Array): Uint8Array {
  let total = 8192;
  const sectorsOf = (c: RawChunk) => Math.ceil((c.data.length + 5) / 4096);
  for (const c of chunks) if (c) total += sectorsOf(c) * 4096;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  let sector = 2;
  chunks.forEach((c, i) => {
    if (!c) return;
    const n = sectorsOf(c);
    if (n > 255) throw new Error('Chunk too large for a region file');
    view.setUint32(i * 4, (sector << 8) | n);
    view.setUint32(4096 + i * 4, timestamps[i]);
    const at = sector * 4096;
    view.setUint32(at, c.data.length + 1);
    out[at + 4] = c.compression;
    out.set(c.data, at + 5);
    sector += n;
  });
  return out;
}
