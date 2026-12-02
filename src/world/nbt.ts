// Minimal big-endian NBT reader (Java Edition).
//
// Compounds become plain objects, lists become arrays. Long tags become
// BigInt (they are rare and can exceed 2^53). Long arrays stay as raw 32-bit
// words so block-state data can be unpacked without BigInt overhead.

export class NbtLongArray {
  /** Pairs of [hi, lo] 32-bit words, big-endian order per long. */
  constructor(public readonly words: Uint32Array) {}
  get length(): number {
    return this.words.length >> 1;
  }
}

export type NbtValue =
  | number
  | bigint
  | string
  | Int8Array
  | Int32Array
  | NbtLongArray
  | NbtValue[]
  | NbtCompound;

export interface NbtCompound {
  [key: string]: NbtValue;
}

const utf8 = new TextDecoder('utf-8');

class Reader {
  private view: DataView;
  pos = 0;
  constructor(private bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  string(): string {
    const len = this.view.getUint16(this.pos);
    this.pos += 2;
    const s = utf8.decode(this.bytes.subarray(this.pos, this.pos + len));
    this.pos += len;
    return s;
  }

  payload(type: number): NbtValue {
    const v = this.view;
    switch (type) {
      case 1: return v.getInt8(this.pos++);
      case 2: { const x = v.getInt16(this.pos); this.pos += 2; return x; }
      case 3: { const x = v.getInt32(this.pos); this.pos += 4; return x; }
      case 4: { const x = v.getBigInt64(this.pos); this.pos += 8; return x; }
      case 5: { const x = v.getFloat32(this.pos); this.pos += 4; return x; }
      case 6: { const x = v.getFloat64(this.pos); this.pos += 8; return x; }
      case 7: {
        const len = v.getInt32(this.pos); this.pos += 4;
        const arr = new Int8Array(this.bytes.slice(this.pos, this.pos + len).buffer);
        this.pos += len;
        return arr;
      }
      case 8: return this.string();
      case 9: {
        const itemType = v.getUint8(this.pos++);
        const len = v.getInt32(this.pos); this.pos += 4;
        const out: NbtValue[] = new Array(Math.max(0, len));
        for (let i = 0; i < len; i++) out[i] = this.payload(itemType);
        return out;
      }
      case 10: {
        const obj: NbtCompound = {};
        for (;;) {
          const t = v.getUint8(this.pos++);
          if (t === 0) break;
          const name = this.string();
          obj[name] = this.payload(t);
        }
        return obj;
      }
      case 11: {
        const len = v.getInt32(this.pos); this.pos += 4;
        const arr = new Int32Array(len);
        for (let i = 0; i < len; i++, this.pos += 4) arr[i] = v.getInt32(this.pos);
        return arr;
      }
      case 12: {
        const len = v.getInt32(this.pos); this.pos += 4;
        const words = new Uint32Array(len * 2);
        for (let i = 0; i < len * 2; i++, this.pos += 4) words[i] = v.getUint32(this.pos);
        return new NbtLongArray(words);
      }
      default:
        throw new Error(`Unknown NBT tag type ${type} at ${this.pos}`);
    }
  }
}

/** Parse uncompressed NBT bytes. Returns the root compound. */
export function readNbt(bytes: Uint8Array): NbtCompound {
  const r = new Reader(bytes);
  const type = bytes[r.pos++];
  if (type !== 10) throw new Error('NBT root is not a compound');
  r.string(); // root name, usually empty
  return r.payload(10) as NbtCompound;
}

// Small typed accessors so callers can stay tidy with unknown NBT shapes.
export const nbt = {
  obj(v: unknown): NbtCompound | undefined {
    return v && typeof v === 'object' && !Array.isArray(v) && !ArrayBuffer.isView(v) && !(v instanceof NbtLongArray)
      ? (v as NbtCompound)
      : undefined;
  },
  list(v: unknown): NbtValue[] {
    return Array.isArray(v) ? v : [];
  },
  num(v: unknown, fallback = 0): number {
    if (typeof v === 'number') return v;
    if (typeof v === 'bigint') return Number(v);
    return fallback;
  },
  str(v: unknown, fallback = ''): string {
    return typeof v === 'string' ? v : fallback;
  },
};
