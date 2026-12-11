import { decompress } from "fzstd";

const ZSTD_MAGIC = [0x28, 0xb5, 0x2f, 0xfd];
const DISSECT_MAGIC = [0x64, 0x69, 0x73, 0x73]; // "diss"

export class InvalidReplayError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InvalidReplayError";
  }
}

function startsWith(b: Uint8Array, magic: number[], at = 0) {
  for (let i = 0; i < magic.length; i++) if (b[at + i] !== magic[i]) return false;
  return true;
}

function concat(parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/**
 * Siege replays are either one zstd stream (<= Y8S3) or an uncompressed
 * "dissect" header followed by a sequence of zstd frames (>= Y8S4).
 */
export function detectFormat(raw: Uint8Array): "chunked" | "single" {
  if (startsWith(raw, ZSTD_MAGIC)) return "single";
  if (startsWith(raw, DISSECT_MAGIC)) return "chunked";
  throw new InvalidReplayError("Not a Rainbow Six Siege replay (.rec) file");
}

/**
 * Returns the compressed length of the zstd frame starting at `at`
 * by walking the frame header and block headers, or -1 if malformed.
 */
export function zstdFrameLength(b: Uint8Array, at: number): number {
  let p = at + 4;
  if (p >= b.length) return -1;
  const fhd = b[p++];
  const fcsFlag = fhd >> 6;
  const singleSegment = (fhd >> 5) & 1;
  const checksum = (fhd >> 2) & 1;
  const dictFlag = fhd & 3;
  if (!singleSegment) p += 1; // window descriptor
  p += [0, 1, 2, 4][dictFlag];
  p += fcsFlag === 0 ? (singleSegment ? 1 : 0) : [0, 2, 4, 8][fcsFlag];
  for (;;) {
    if (p + 3 > b.length) return -1;
    const h = b[p] | (b[p + 1] << 8) | (b[p + 2] << 16);
    p += 3;
    const last = h & 1;
    const type = (h >> 1) & 3;
    const size = h >>> 3;
    if (type === 3) return -1;
    p += type === 1 ? 1 : size;
    if (last) break;
  }
  if (checksum) p += 4;
  return p > b.length ? -1 : p - at;
}

/** Decompress every zstd frame found after `from`. Tolerates data between frames. */
export function decompressFrames(raw: Uint8Array, from: number): Uint8Array {
  const parts: Uint8Array[] = [];
  let pos = from;
  const end = raw.length - 3;
  while (pos < end) {
    if (!(raw[pos] === 0x28 && raw[pos + 1] === 0xb5 && raw[pos + 2] === 0x2f && raw[pos + 3] === 0xfd)) {
      pos++;
      continue;
    }
    const len = zstdFrameLength(raw, pos);
    if (len <= 0) {
      pos++;
      continue;
    }
    try {
      parts.push(decompress(raw.subarray(pos, pos + len)));
      pos += len;
    } catch {
      pos++;
    }
  }
  if (parts.length === 0) throw new InvalidReplayError("No readable replay data found (corrupted file?)");
  return concat(parts);
}

export function decompressSingle(raw: Uint8Array): Uint8Array {
  return decompressFrames(raw, 0);
}
