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

// ---- type-preserving read/write (for saving chunks back to disk) -------------------
//
// Every value keeps its tag type so unknown fields round-trip unchanged.

export type Tag =
  | { t: 1 | 2 | 3 | 5 | 6; v: number }
  | { t: 4; v: bigint }
  | { t: 7; v: Int8Array }
  | { t: 8; v: string }
  | { t: 9; v: { type: number; items: Tag[] } }
  | { t: 10; v: Map<string, Tag> }
  | { t: 11; v: Int32Array }
  | { t: 12; v: NbtLongArray };

class TypedReader {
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
  tag(t: number): Tag {
    const v = this.view;
    switch (t) {
      case 1: return { t, v: v.getInt8(this.pos++) };
      case 2: { const x = v.getInt16(this.pos); this.pos += 2; return { t, v: x }; }
      case 3: { const x = v.getInt32(this.pos); this.pos += 4; return { t, v: x }; }
      case 4: { const x = v.getBigInt64(this.pos); this.pos += 8; return { t, v: x }; }
      case 5: { const x = v.getFloat32(this.pos); this.pos += 4; return { t, v: x }; }
      case 6: { const x = v.getFloat64(this.pos); this.pos += 8; return { t, v: x }; }
      case 7: {
        const len = v.getInt32(this.pos); this.pos += 4;
        const arr = new Int8Array(this.bytes.slice(this.pos, this.pos + len).buffer);
        this.pos += len;
        return { t, v: arr };
      }
      case 8: return { t, v: this.string() };
      case 9: {
        const type = v.getUint8(this.pos++);
        const len = v.getInt32(this.pos); this.pos += 4;
        const items: Tag[] = [];
        for (let i = 0; i < len; i++) items.push(this.tag(type));
        return { t, v: { type, items } };
      }
      case 10: {
        const map = new Map<string, Tag>();
        for (;;) {
          const ct = v.getUint8(this.pos++);
          if (ct === 0) break;
          const name = this.string();
          map.set(name, this.tag(ct));
        }
        return { t, v: map };
      }
      case 11: {
        const len = v.getInt32(this.pos); this.pos += 4;
        const arr = new Int32Array(len);
        for (let i = 0; i < len; i++, this.pos += 4) arr[i] = v.getInt32(this.pos);
        return { t, v: arr };
      }
      case 12: {
        const len = v.getInt32(this.pos); this.pos += 4;
        const words = new Uint32Array(len * 2);
        for (let i = 0; i < len * 2; i++, this.pos += 4) words[i] = v.getUint32(this.pos);
        return { t, v: new NbtLongArray(words) };
      }
      default:
        throw new Error(`Unknown NBT tag type ${t}`);
    }
  }
}

export function readTagged(bytes: Uint8Array): { name: string; root: Tag & { t: 10 } } {
  const r = new TypedReader(bytes);
  const type = bytes[r.pos++];
  if (type !== 10) throw new Error('NBT root is not a compound');
  const name = r.string();
  return { name, root: r.tag(10) as Tag & { t: 10 } };
}

const utf8enc = new TextEncoder();

class Writer {
  private buf = new Uint8Array(1 << 16);
  private view = new DataView(this.buf.buffer);
  n = 0;
  private ensure(k: number): void {
    if (this.n + k <= this.buf.length) return;
    const b = new Uint8Array(Math.max(this.buf.length * 2, this.n + k));
    b.set(this.buf);
    this.buf = b;
    this.view = new DataView(b.buffer);
  }
  u8(x: number) { this.ensure(1); this.view.setUint8(this.n, x); this.n += 1; }
  string(s: string) {
    const b = utf8enc.encode(s);
    this.ensure(2 + b.length);
    this.view.setUint16(this.n, b.length); this.n += 2;
    this.buf.set(b, this.n); this.n += b.length;
  }
  tag(tag: Tag): void {
    const { t } = tag;
    switch (tag.t) {
      case 1: this.ensure(1); this.view.setInt8(this.n, tag.v); this.n += 1; return;
      case 2: this.ensure(2); this.view.setInt16(this.n, tag.v); this.n += 2; return;
      case 3: this.ensure(4); this.view.setInt32(this.n, tag.v); this.n += 4; return;
      case 4: this.ensure(8); this.view.setBigInt64(this.n, tag.v); this.n += 8; return;
      case 5: this.ensure(4); this.view.setFloat32(this.n, tag.v); this.n += 4; return;
      case 6: this.ensure(8); this.view.setFloat64(this.n, tag.v); this.n += 8; return;
      case 7:
        this.ensure(4 + tag.v.length);
        this.view.setInt32(this.n, tag.v.length); this.n += 4;
        this.buf.set(new Uint8Array(tag.v.buffer, tag.v.byteOffset, tag.v.length), this.n);
        this.n += tag.v.length;
        return;
      case 8: this.string(tag.v); return;
      case 9: {
        const { items } = tag.v;
        this.u8(items.length ? tag.v.type : 0);
        this.ensure(4); this.view.setInt32(this.n, items.length); this.n += 4;
        for (const it of items) this.tag(it);
        return;
      }
      case 10:
        for (const [k, child] of tag.v) { this.u8(child.t); this.string(k); this.tag(child); }
        this.u8(0);
        return;
      case 11:
        this.ensure(4 + tag.v.length * 4);
        this.view.setInt32(this.n, tag.v.length); this.n += 4;
        for (const x of tag.v) { this.view.setInt32(this.n, x); this.n += 4; }
        return;
      case 12: {
        const w = tag.v.words;
        this.ensure(4 + w.length * 4);
        this.view.setInt32(this.n, w.length / 2); this.n += 4;
        for (const x of w) { this.view.setUint32(this.n, x); this.n += 4; }
        return;
      }
      default:
        throw new Error(`Cannot write tag type ${t}`);
    }
  }
  bytes(): Uint8Array { return this.buf.slice(0, this.n); }
}

export function writeTagged(name: string, root: Tag & { t: 10 }): Uint8Array {
  const w = new Writer();
  w.u8(10);
  w.string(name);
  w.tag(root);
  return w.bytes();
}

/** Small constructors for building typed tags. */
export const T = {
  byte: (v: number): Tag => ({ t: 1, v }),
  int: (v: number): Tag => ({ t: 3, v }),
  str: (v: string): Tag => ({ t: 8, v }),
  compound: (entries: [string, Tag][] = []): Tag & { t: 10 } => ({ t: 10, v: new Map(entries) }),
  list: (type: number, items: Tag[]): Tag => ({ t: 9, v: { type, items } }),
  longs: (words: Uint32Array): Tag => ({ t: 12, v: new NbtLongArray(words) }),
  num(tag: Tag | undefined): number {
    return tag && (tag.t <= 3 || tag.t === 5 || tag.t === 6) ? (tag.v as number) : tag?.t === 4 ? Number(tag.v) : NaN;
  },
};
