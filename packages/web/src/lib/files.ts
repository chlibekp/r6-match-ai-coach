import type { RoundData } from "@r6coach/core";
import type { ParseIn, ParseOut } from "../workers/parser.worker.ts";

/** Recursively collect .rec files from a drag & drop (supports folders). */
export async function filesFromDrop(dt: DataTransfer): Promise<File[]> {
  const items = [...dt.items];
  const entries = items.map((i) => i.webkitGetAsEntry?.()).filter((e): e is FileSystemEntry => !!e);
  if (entries.length === 0) return [...dt.files];
  const out: File[] = [];
  const walk = async (entry: FileSystemEntry): Promise<void> => {
    if (entry.isFile) {
      const file = await new Promise<File>((res, rej) => (entry as FileSystemFileEntry).file(res, rej));
      out.push(file);
    } else if (entry.isDirectory) {
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
        if (batch.length === 0) break;
        await Promise.all(batch.map(walk));
      }
    }
  };
  await Promise.all(entries.map(walk));
  return out;
}

export const isRec = (f: File) => f.name.toLowerCase().endsWith(".rec");

export interface ParseProgress {
  file: string;
  size: number;
  status: "queued" | "parsing" | "done" | "error";
  error?: string;
  summary?: string;
}

/** Parse replays in a small pool of web workers (each round decompresses to 100+ MB). */
export function parseFiles(
  files: File[],
  onProgress: (p: ParseProgress[]) => void,
): Promise<RoundData[]> {
  const progress: ParseProgress[] = files.map((f) => ({ file: f.name, size: f.size, status: "queued" }));
  onProgress([...progress]);
  const poolSize = Math.max(1, Math.min(files.length, Math.min(3, (navigator.hardwareConcurrency || 4) - 1)));
  const rounds: RoundData[] = [];
  let next = 0;
  return new Promise((resolve) => {
    let active = 0;
    const workers: Worker[] = [];
    const finish = () => {
      workers.forEach((w) => w.terminate());
      resolve(rounds);
    };
    const pump = (w: Worker) => {
      if (next >= files.length) {
        if (active === 0) finish();
        return;
      }
      const id = next++;
      active++;
      progress[id].status = "parsing";
      onProgress([...progress]);
      w.onmessage = (ev: MessageEvent<ParseOut>) => {
        active--;
        const res = ev.data;
        if (res.ok) {
          rounds.push(res.round);
          const r = res.round;
          progress[res.id] = {
            ...progress[res.id],
            status: "done",
            summary: `${r.map} · Round ${r.roundNumber + 1} · ${r.feedback.filter((f) => f.type === "Kill").length} kills`,
          };
        } else {
          progress[res.id] = { ...progress[res.id], status: "error", error: res.error };
        }
        onProgress([...progress]);
        pump(w);
      };
      w.onerror = (e) => {
        active--;
        progress[id] = { ...progress[id], status: "error", error: e.message || "Parser crashed (out of memory?)" };
        onProgress([...progress]);
        pump(w);
      };
      w.postMessage({ id, file: files[id] } satisfies ParseIn);
    };
    for (let i = 0; i < poolSize; i++) {
      const w = new Worker(new URL("../workers/parser.worker.ts", import.meta.url), { type: "module" });
      workers.push(w);
      pump(w);
    }
  });
}

/** Group rounds by match id (a folder may contain several matches). */
export function groupByMatch(rounds: RoundData[]): RoundData[][] {
  const groups = new Map<string, RoundData[]>();
  for (const r of rounds) {
    const key = r.matchId || "unknown";
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups.values()].sort((a, b) => (b[0]?.timestamp ?? "").localeCompare(a[0]?.timestamp ?? ""));
}
