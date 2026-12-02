// Anvil region files (.mca): a 4 KiB location table, then 4 KiB sectors
// holding compressed chunk NBT.

import { gunzipSync, unzlibSync } from 'fflate';
import { NbtCompound, readNbt } from './nbt';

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
      return readNbt(raw);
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
