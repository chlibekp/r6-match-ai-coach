import { motion } from "motion/react";
import { scoreColor } from "../../lib/format.ts";

export function ScoreRing({ score, grade, size = 132 }: { score: number; grade: string; size?: number }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  const color = scoreColor(score);
  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg viewBox="0 0 120 120" className="h-full w-full -rotate-90">
        <circle cx="60" cy="60" r={r} fill="none" stroke="rgba(139,151,177,0.14)" strokeWidth="8" />
        {Array.from({ length: 40 }).map((_, i) => (
          <line
            key={i}
            x1="60"
            y1="2"
            x2="60"
            y2="5"
            stroke="rgba(139,151,177,0.25)"
            strokeWidth="1"
            transform={`rotate(${i * 9} 60 60)`}
          />
        ))}
        <motion.circle
          cx="60"
          cy="60"
          r={r}
          fill="none"
          stroke={color}
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={c}
          initial={{ strokeDashoffset: c }}
          animate={{ strokeDashoffset: c * (1 - score / 100) }}
          transition={{ duration: 1.2, ease: "easeOut" }}
          style={{ filter: `drop-shadow(0 0 8px ${color})` }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <div className="font-display text-4xl font-bold leading-none" style={{ color }}>
          {score}
        </div>
        <div className="mt-1 text-[10px] uppercase tracking-[0.25em] text-ink-400">Rating</div>
        <div className="mt-1 rounded-md border px-2 font-display text-sm font-bold" style={{ borderColor: `${color}66`, color }}>
          {grade}
        </div>
      </div>
    </div>
  );
}
