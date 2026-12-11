import type { CoachReport, SkillKey } from "@r6coach/core";
import { Brain, Crosshair, Dumbbell, Footprints, HeartPulse, Shield, Target, ThumbsUp, TrendingUp, Users } from "lucide-react";
import { motion } from "motion/react";
import { scoreColor } from "../../lib/format.ts";
import { SkillRadar } from "./SkillRadar.tsx";

const ICONS: Record<SkillKey, typeof Crosshair> = {
  aim: Crosshair,
  movement: Footprints,
  gameSense: Brain,
  teamplay: Users,
  survival: HeartPulse,
  clutch: Shield,
};

export function Scorecard({ report, coachLoading }: { report: CoachReport; coachLoading: boolean }) {
  const s = report.stats;
  const tiles = [
    { label: "K / D", value: `${s.kills} / ${s.deaths}`, sub: `${s.kd.toFixed(2)} ratio` },
    { label: "Headshots", value: `${Math.round(s.headshotPct * 100)}%`, sub: `${s.kpr.toFixed(2)} kills/round` },
    { label: "KOST", value: `${Math.round(s.kostPct * 100)}%`, sub: "Kill, objective, survive or traded" },
    { label: "Opening duels", value: `${s.openingKills}–${s.openingDeaths}`, sub: "won – lost" },
    { label: "Trades", value: `${s.tradeKills}`, sub: `${s.tradedDeaths} of your deaths traded` },
    { label: "Clutches", value: `${s.clutchesWon}/${s.clutchesPlayed}`, sub: "won / played" },
  ];
  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.25fr)]">
      <div className="space-y-5">
        <div className="glass flex flex-col items-center rounded-2xl p-6">
          <div className="self-start text-xs font-semibold uppercase tracking-[0.18em] text-ink-400">Skill profile</div>
          <SkillRadar skills={report.skills} size={340} />
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {tiles.map((t) => (
            <div key={t.label} className="glass rounded-xl p-4">
              <div className="text-[11px] uppercase tracking-[0.14em] text-ink-400">{t.label}</div>
              <div className="mt-1 font-display text-2xl font-bold">{t.value}</div>
              <div className="mt-0.5 text-xs text-ink-400">{t.sub}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-5">
        <CoachSummary report={report} loading={coachLoading} />
        <div className="grid gap-3 sm:grid-cols-2">
          {report.skills.map((k, i) => {
            const Icon = ICONS[k.key];
            const color = scoreColor(k.score);
            return (
              <motion.div
                key={k.key}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.05 }}
                className="glass rounded-xl p-4"
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg ring-1" style={{ background: `${color}14`, color, boxShadow: `inset 0 0 0 1px ${color}40` }}>
                    <Icon className="h-4.5 w-4.5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold">{k.label}</div>
                    {k.lowConfidence && <div className="text-[10px] uppercase tracking-wider text-ink-400">low sample</div>}
                  </div>
                  <div className="text-right">
                    <div className="font-display text-2xl font-bold leading-none" style={{ color }}>
                      {k.score}
                    </div>
                    <div className="text-[10px] font-bold text-ink-400">{k.grade}</div>
                  </div>
                </div>
                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-ink-800">
                  <motion.div
                    className="h-full rounded-full"
                    style={{ background: `linear-gradient(90deg, ${color}88, ${color})`, boxShadow: `0 0 12px ${color}` }}
                    initial={{ width: 0 }}
                    animate={{ width: `${k.score}%` }}
                    transition={{ duration: 0.9, delay: 0.1 + i * 0.05 }}
                  />
                </div>
                <p className="mt-3 text-sm leading-relaxed text-ink-300">{k.summary}</p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {k.metrics.map((m) => (
                    <span key={m.label} className="rounded-md border hairline bg-ink-900/70 px-2 py-1 text-[11px] text-ink-300">
                      {m.label}: <b className="font-mono text-ink-100">{m.value}</b>
                    </span>
                  ))}
                </div>
              </motion.div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function CoachSummary({ report, loading }: { report: CoachReport; loading: boolean }) {
  const c = report.coach;
  return (
    <div className="glass relative overflow-hidden rounded-2xl p-6">
      <div className="pointer-events-none absolute -right-20 -top-20 h-56 w-56 rounded-full bg-signal/10 blur-3xl" />
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-signal">
        <Target className="h-4 w-4" /> Coach's verdict
        {c.source === "ai" && <span className="rounded bg-signal/15 px-1.5 py-0.5 text-[10px] tracking-normal">AI</span>}
      </div>
      {loading ? (
        <div className="mt-4 space-y-2">
          {[100, 92, 70].map((w) => (
            <div key={w} className="shimmer h-4 rounded" style={{ width: `${w}%` }} />
          ))}
        </div>
      ) : (
        <p className="mt-3 text-[15px] leading-relaxed text-ink-100">{c.summary}</p>
      )}
      <div className="mt-5 grid gap-4 md:grid-cols-2">
        <List icon={ThumbsUp} title="Strengths" items={c.strengths} color="text-good" />
        <List icon={TrendingUp} title="Focus areas" items={c.focusAreas} color="text-warn" />
      </div>
      <div className="mt-5">
        <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] text-ink-300">
          <Dumbbell className="h-4 w-4 text-signal" /> Practice plan
        </div>
        <ol className="space-y-2">
          {c.plan.map((p, i) => (
            <li key={i} className="flex gap-3 rounded-lg border hairline bg-ink-900/50 p-3">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-signal/15 font-mono text-xs text-signal">{i + 1}</span>
              <div>
                <div className="text-sm font-semibold">{p.title}</div>
                <div className="mt-0.5 text-sm leading-relaxed text-ink-300">{p.detail}</div>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

function List({ icon: Icon, title, items, color }: { icon: typeof ThumbsUp; title: string; items: string[]; color: string }) {
  return (
    <div>
      <div className={`mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.16em] ${color}`}>
        <Icon className="h-4 w-4" /> {title}
      </div>
      <ul className="space-y-1.5">
        {items.map((s, i) => (
          <li key={i} className="flex gap-2 text-sm leading-relaxed text-ink-200">
            <span className={`mt-2 h-1 w-1 shrink-0 rounded-full ${color.replace("text-", "bg-")}`} />
            {s}
          </li>
        ))}
      </ul>
    </div>
  );
}
