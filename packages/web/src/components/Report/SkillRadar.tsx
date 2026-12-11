import type { SkillScore } from "@r6coach/core";
import { motion } from "motion/react";
import { SKILL_SHORT } from "../../lib/format.ts";

export function SkillRadar({ skills, size = 320 }: { skills: SkillScore[]; size?: number }) {
  const n = skills.length;
  const cx = 160;
  const cy = 160;
  const R = 112;
  const angle = (i: number) => -Math.PI / 2 + (i * 2 * Math.PI) / n;
  const pt = (i: number, v: number) => [cx + Math.cos(angle(i)) * R * v, cy + Math.sin(angle(i)) * R * v] as const;
  const poly = skills.map((s, i) => pt(i, Math.max(0.04, s.score / 100)).join(",")).join(" ");
  return (
    <svg viewBox="0 0 320 320" width={size} height={size} className="max-w-full overflow-visible">
      <defs>
        <radialGradient id="radarFill">
          <stop offset="0" stopColor="#5ef0ff" stopOpacity="0.05" />
          <stop offset="1" stopColor="#5ef0ff" stopOpacity="0.35" />
        </radialGradient>
      </defs>
      {[0.25, 0.5, 0.75, 1].map((k) => (
        <polygon
          key={k}
          points={skills.map((_, i) => pt(i, k).join(",")).join(" ")}
          fill="none"
          stroke="rgba(139,151,177,0.16)"
          strokeDasharray={k === 1 ? undefined : "2 4"}
        />
      ))}
      {skills.map((_, i) => {
        const [x, y] = pt(i, 1);
        return <line key={i} x1={cx} y1={cy} x2={x} y2={y} stroke="rgba(139,151,177,0.14)" />;
      })}
      <motion.polygon
        points={poly}
        fill="url(#radarFill)"
        stroke="#5ef0ff"
        strokeWidth="2"
        strokeLinejoin="round"
        initial={{ opacity: 0, scale: 0.3 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.8, ease: "easeOut" }}
        style={{ transformOrigin: "160px 160px", filter: "drop-shadow(0 0 10px rgba(94,240,255,0.45))" }}
      />
      {skills.map((s, i) => {
        const [x, y] = pt(i, Math.max(0.04, s.score / 100));
        const [lx, ly] = pt(i, 1.24);
        return (
          <g key={s.key}>
            <circle cx={x} cy={y} r="3.5" fill="#05070b" stroke="#5ef0ff" strokeWidth="2" />
            <text x={lx} y={ly - 5} textAnchor="middle" className="fill-ink-300" style={{ font: "500 11px Inter Variable" }}>
              {SKILL_SHORT[s.key]}
            </text>
            <text x={lx} y={ly + 10} textAnchor="middle" className="fill-ink-100" style={{ font: "700 13px Oxanium Variable" }}>
              {s.score}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
