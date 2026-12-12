import { AlertTriangle, Box, Brain, FolderOpen, Gauge, Lock, Play, Sparkles, Upload } from "lucide-react";
import { motion } from "motion/react";
import { useRef, useState } from "react";
import { filesFromDrop } from "../lib/files.ts";

const FEATURES = [
  {
    icon: Box,
    title: "3D tactical replay",
    text: "The map's floor plan and every operator's path rebuilt from the replay itself, in 3D or as a top-down 2D plan, floor by floor.",
  },
  {
    icon: Brain,
    title: "Coach stops the tape",
    text: "Playback pauses at the moments that decided your rounds. The AI explains what went wrong and what to do instead.",
  },
  {
    icon: Gauge,
    title: "Skill rating",
    text: "Aim, movement, game sense, teamplay, survival and clutch, each scored from your own data.",
  },
];

export function Landing({ onFiles, onDemo, error }: { onFiles: (f: File[]) => void; onDemo: () => void; error?: string }) {
  const [drag, setDrag] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);

  return (
    <div className="mx-auto max-w-[1200px] px-4 pb-24 pt-14 sm:px-6 sm:pt-20">
      <div className="grid items-center gap-12 lg:grid-cols-[1.05fr_1fr]">
        <div>
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            className="mb-5 inline-flex items-center gap-2 rounded-full border border-signal/25 bg-signal/8 px-3 py-1 text-xs text-signal"
          >
            <Sparkles className="h-3.5 w-3.5" /> AI match review for Rainbow Six Siege
          </motion.div>
          <h1 className="font-display text-4xl font-bold leading-[1.05] sm:text-5xl xl:text-[3.5rem]">
            <span className="text-gradient">Review your match</span>
            <br />
            like a pro coach would.
          </h1>
          <p className="mt-6 max-w-xl text-base leading-relaxed text-ink-300 sm:text-lg">
            Drop in your <code className="rounded bg-ink-800 px-1.5 py-0.5 font-mono text-[0.85em] text-ink-100">.rec</code> replays. We rebuild the
            match in 3D, find the moments that cost or won you rounds, and an AI coach explains what to do differently.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <button
              onClick={() => folderInput.current?.click()}
              className="inline-flex items-center gap-2 rounded-xl bg-signal px-5 py-3 font-semibold text-ink-950 shadow-[0_0_30px_-6px_rgba(94,240,255,0.8)] transition hover:brightness-110 active:scale-[0.98]"
            >
              <FolderOpen className="h-4.5 w-4.5" /> Upload match folder
            </button>
            <button
              onClick={onDemo}
              className="inline-flex items-center gap-2 rounded-xl border hairline bg-ink-800/80 px-5 py-3 font-medium text-ink-100 transition hover:bg-ink-700"
            >
              <Play className="h-4 w-4 text-signal" /> Try the demo
            </button>
          </div>
          <div className="mt-6 flex items-center gap-2 text-xs text-ink-400">
            <Lock className="h-3.5 w-3.5" />
            Replays are parsed in your browser. Only a short stats summary is sent to the AI coach.
          </div>
        </div>

        <motion.div initial={{ opacity: 0, scale: 0.98 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: 0.1 }}>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={async (e) => {
              e.preventDefault();
              setDrag(false);
              onFiles(await filesFromDrop(e.dataTransfer));
            }}
            onClick={() => fileInput.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => e.key === "Enter" && fileInput.current?.click()}
            className={`glass corner-frame group relative flex aspect-[5/4] cursor-pointer flex-col items-center justify-center rounded-2xl p-8 text-center transition ${
              drag ? "glow-signal scale-[1.01]" : "hover:border-signal/30"
            }`}
          >
            <span className="scan-line" aria-hidden />
            <DropArt active={drag} />
            <div className="relative mt-6 font-display text-xl font-semibold">Drop replay files or a match folder</div>
            <div className="relative mt-2 max-w-sm text-sm text-ink-300">
              One <span className="font-mono text-ink-100">.rec</span> file per round. Drop the whole{" "}
              <span className="font-mono text-ink-100">Match-…</span> folder to review the full match.
            </div>
            <div className="relative mt-6 inline-flex items-center gap-2 rounded-lg border hairline bg-ink-900/80 px-3 py-2 text-xs text-ink-300">
              <Upload className="h-3.5 w-3.5" /> or click to choose files
            </div>
            <input
              ref={fileInput}
              type="file"
              accept=".rec"
              multiple
              hidden
              onChange={(e) => e.target.files && onFiles([...e.target.files])}
            />
            <input
              ref={folderInput}
              type="file"
              hidden
              multiple
              {...{ webkitdirectory: "", directory: "" }}
              onChange={(e) => e.target.files && onFiles([...e.target.files])}
            />
          </div>
          <p className="mt-3 text-center text-[11px] text-ink-400">
            Windows: <span className="font-mono">Documents\My Games\Rainbow Six - Siege\&lt;id&gt;\MatchReplay</span>
          </p>
        </motion.div>
      </div>

      {error && (
        <div className="mt-10 flex items-start gap-3 rounded-xl border border-bad/30 bg-bad/10 p-4 text-sm text-ink-100">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-bad" />
          <div>{error}</div>
        </div>
      )}

      <div className="mt-20 grid gap-4 sm:grid-cols-3">
        {FEATURES.map((f, i) => (
          <motion.div
            key={f.title}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.15 + i * 0.07 }}
            className="glass rounded-2xl p-5"
          >
            <div className="mb-4 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-signal/10 text-signal ring-1 ring-signal/25">
              <f.icon className="h-5 w-5" />
            </div>
            <div className="font-display text-lg font-semibold">{f.title}</div>
            <div className="mt-1.5 text-sm leading-relaxed text-ink-300">{f.text}</div>
          </motion.div>
        ))}
      </div>

      <div className="mt-16 grid gap-6 rounded-2xl border hairline bg-ink-900/40 p-6 text-sm text-ink-300 sm:grid-cols-3">
        <Step n={1} title="Upload">Pick the MatchReplay folder. Each round's .rec is decompressed and decoded in a background worker.</Step>
        <Step n={2} title="Pick your player">Choose who to coach. It defaults to whoever recorded the replay.</Step>
        <Step n={3} title="Get coached">Watch the 3D replay. It stops at key moments with AI feedback, then shows your rating.</Step>
      </div>
    </div>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3">
      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-signal/40 font-mono text-xs text-signal">{n}</div>
      <div>
        <div className="font-semibold text-ink-100">{title}</div>
        <div className="mt-1 leading-relaxed">{children}</div>
      </div>
    </div>
  );
}

function DropArt({ active }: { active: boolean }) {
  return (
    <svg viewBox="0 0 220 140" className="relative h-36 w-56">
      <defs>
        <linearGradient id="dg" x1="0" x2="1">
          <stop offset="0" stopColor="#5ef0ff" stopOpacity="0.9" />
          <stop offset="1" stopColor="#4aa3ff" stopOpacity="0.6" />
        </linearGradient>
      </defs>
      {/* isometric floor */}
      <g transform="translate(110 78)">
        {[0, 1, 2].map((k) => (
          <path
            key={k}
            d="M0 -44 L80 0 L0 44 L-80 0 Z"
            transform={`translate(0 ${-k * 16})`}
            fill={k === 2 ? "rgba(94,240,255,0.06)" : "none"}
            stroke="url(#dg)"
            strokeOpacity={0.25 + k * 0.25}
            strokeWidth={1.2}
            className="transition-transform duration-500"
            style={{ transform: `translate(0px, ${-k * (active ? 22 : 16)}px)` }}
          />
        ))}
        <path d="M-50 -10 C -20 -40, 10 10, 40 -22" fill="none" stroke="#ff8a3d" strokeWidth="2" strokeDasharray="4 4" transform="translate(0 -32)" />
        <circle cx="40" cy="-54" r="5" fill="#ff8a3d" />
        <circle cx="-50" cy="-42" r="4" fill="#4aa3ff" />
        <circle cx="0" cy="-34" r="6" fill="#5ef0ff">
          <animate attributeName="r" values="5;8;5" dur="1.6s" repeatCount="indefinite" />
        </circle>
      </g>
    </svg>
  );
}
