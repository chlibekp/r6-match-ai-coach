import { CheckCircle2, FileWarning, Loader2 } from "lucide-react";
import { motion } from "motion/react";
import { bytes } from "../lib/format.ts";
import type { ParseProgress } from "../lib/files.ts";
import { Logo } from "./TopBar.tsx";

export function Parsing({ progress, message }: { progress: ParseProgress[]; message?: string }) {
  const done = progress.filter((p) => p.status === "done" || p.status === "error").length;
  const pct = progress.length ? Math.round((done / progress.length) * 100) : 0;
  return (
    <div className="mx-auto flex max-w-2xl flex-col items-center px-4 pb-20 pt-20">
      <div className="relative">
        <div className="absolute inset-0 animate-ping rounded-full bg-signal/20" />
        <Logo className="relative h-16 w-16 animate-[spin_6s_linear_infinite]" />
      </div>
      <h2 className="mt-8 font-display text-2xl font-semibold">{message ?? "Decoding replays"}</h2>
      {progress.length > 0 && (
        <>
          <p className="mt-2 text-sm text-ink-300">
            Decompressing replay streams, reading the kill feed and rebuilding player movement… {done}/{progress.length}
          </p>
          <div className="mt-6 h-1.5 w-full overflow-hidden rounded-full bg-ink-800">
            <motion.div className="h-full rounded-full bg-gradient-to-r from-signal to-defense" animate={{ width: `${Math.max(4, pct)}%` }} />
          </div>
          <div className="glass mt-8 w-full divide-y divide-ink-700/60 overflow-hidden rounded-xl">
            {progress.map((p) => (
              <div key={p.file} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                {p.status === "done" ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-good" />
                ) : p.status === "error" ? (
                  <FileWarning className="h-4 w-4 shrink-0 text-bad" />
                ) : p.status === "parsing" ? (
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-signal" />
                ) : (
                  <div className="h-4 w-4 shrink-0 rounded-full border border-ink-500" />
                )}
                <span className="truncate font-mono text-xs text-ink-200">{p.file}</span>
                <span className="ml-auto shrink-0 text-xs text-ink-400">{p.summary ?? p.error ?? bytes(p.size)}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
