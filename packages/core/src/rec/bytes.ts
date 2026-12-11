export class EOFError extends Error {
  constructor() {
    super("unexpected end of replay data");
    this.name = "EOFError";
  }
}

const decoder = new TextDecoder("utf-8", { fatal: false });

/** Little-endian cursor over the decompressed replay stream. */
export class ByteCursor {
  offset = 0;
  private view: DataView;
  readonly b: Uint8Array;
  constructor(b: Uint8Array) {
    this.b = b;
    this.view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }

  get length() {
    return this.b.length;
  }

  skip(n: number) {
    this.offset += n;
    if (this.offset >= this.b.length) throw new EOFError();
  }

  bytes(n: number): Uint8Array {
    this.skip(n);
    return this.b.subarray(this.offset - n, this.offset);
  }

  u8(): number {
    this.skip(1);
    return this.b[this.offset - 1];
  }

  /** Length-prefixed (1 byte) string. */
  string(): string {
    const n = this.u8();
    return decoder.decode(this.bytes(n));
  }

  /** Siege encodes sized ints as <size byte><value>. */
  sizedU32(): number {
    this.skip(1);
    this.skip(4);
    return this.view.getUint32(this.offset - 4, true);
  }

  sizedU64(): bigint {
    this.skip(1);
    this.skip(8);
    return this.view.getBigUint64(this.offset - 8, true);
  }

  f32(): number {
    this.skip(4);
    return this.view.getFloat32(this.offset - 4, true);
  }

  f32At(at: number): number {
    return this.view.getFloat32(at, true);
  }

  u32At(at: number): number {
    return this.view.getUint32(at, true);
  }

  /** Advance until `pattern` has been consumed. */
  seek(pattern: ArrayLike<number>) {
    const b = this.b;
    const first = pattern[0];
    const len = pattern.length;
    let i = this.offset;
    const end = b.length - len;
    outer: for (; i <= end; i++) {
      if (b[i] !== first) continue;
      for (let k = 1; k < len; k++) if (b[i + k] !== pattern[k]) continue outer;
      this.offset = i + len;
      return;
    }
    this.offset = b.length;
    throw new EOFError();
  }
}

export function bytesEqual(a: ArrayLike<number>, b: ArrayLike<number>) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export function hex(b: ArrayLike<number>) {
  let s = "";
  for (let i = 0; i < b.length; i++) s += b[i].toString(16).padStart(2, "0");
  return s;
}

/**
 * Find all occurrences of several byte patterns in one pass.
 * Returns matches sorted by offset; `end` is the offset just past the pattern.
 */
export function scanPatterns(
  b: Uint8Array,
  patterns: number[][],
  start = 0,
  stop = b.length,
): { end: number; pattern: number }[] {
  const byFirst = new Map<number, number[]>();
  patterns.forEach((p, idx) => {
    const list = byFirst.get(p[0]) ?? [];
    list.push(idx);
    byFirst.set(p[0], list);
  });
  const firstSet = new Uint8Array(256);
  for (const k of byFirst.keys()) firstSet[k] = 1;
  const out: { end: number; pattern: number }[] = [];
  for (let i = start; i < stop; i++) {
    if (!firstSet[b[i]]) continue;
    const candidates = byFirst.get(b[i])!;
    for (const idx of candidates) {
      const p = patterns[idx];
      if (i + p.length > stop) continue;
      let ok = true;
      for (let k = 1; k < p.length; k++) {
        if (b[i + k] !== p[k]) {
          ok = false;
          break;
        }
      }
      if (ok) out.push({ end: i + p.length, pattern: idx });
    }
  }
  return out;
}
