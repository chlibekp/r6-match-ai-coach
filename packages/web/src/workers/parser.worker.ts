/// <reference lib="webworker" />
import { parseRound } from "@r6coach/core";

export type ParseIn = { id: number; file: File };
export type ParseOut =
  | { id: number; ok: true; round: ReturnType<typeof parseRound> }
  | { id: number; ok: false; error: string };

self.onmessage = async (ev: MessageEvent<ParseIn>) => {
  const { id, file } = ev.data;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const round = parseRound(bytes, file.name);
    (self as unknown as Worker).postMessage({ id, ok: true, round } satisfies ParseOut);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, ok: false, error: err instanceof Error ? err.message : String(err) } satisfies ParseOut);
  }
};
