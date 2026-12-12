import { buildFloorPlan, floorAt, positionAt, type CoachReport, type FloorPlan, type MatchData, type Moment } from "@r6coach/core";
import { AnimatePresence, motion } from "motion/react";
import {
  ChevronLeft,
  ChevronRight,
  Crosshair,
  Eye,
  FileImage,
  Layers,
  Map as MapIcon,
  Move,
  Pause,
  Play,
  RotateCcw,
  Skull,
  Sparkles,
  StepForward,
  TriangleAlert,
  Video,
  Zap,
} from "lucide-react";
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clock, FOCUS_COLOR, TEAM_COLORS, TONE } from "../../lib/format.ts";
import type { PlaybackRef, SceneProps } from "./Scene.tsx";
import { blueprintFloorIndex, useBlueprint } from "../../lib/blueprints.ts";
import { AlignBlueprint } from "./AlignBlueprint.tsx";
import { planBounds } from "../../lib/plan.ts";
import { BlueprintViewer } from "./BlueprintViewer.tsx";

const ReplayScene = lazy(() => import("./Scene.tsx").then((m) => ({ default: m.ReplayScene })));

const SPEEDS = [0.5, 1, 2, 4];

export function ReplayCoach({ match, report, coachLoading }: { match: MatchData; report: CoachReport; coachLoading: boolean }) {
  const firstWithMoment = report.moments[0]?.roundIndex ?? 0;
  const [roundIndex, setRoundIndex] = useState(firstWithMoment);
  const round = match.rounds[roundIndex];
  const playback = useRef<PlaybackRef>({ t: -3, playing: false, speed: 1 });
  const [t, setT] = useState(-3);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [autoStop, setAutoStop] = useState(true);
  const [follow, setFollow] = useState(false);
  const [active, setActive] = useState<Moment | null>(null);
  const [flyTo, setFlyTo] = useState<SceneProps["flyTo"]>(null);
  const dismissed = useRef(new Set<string>());
  const prevT = useRef(-3);
  const plan = useMemo(() => buildFloorPlan(match), [match]);
  const [floorMode, setFloorMode] = useState<"auto" | "all" | number>("auto");
  const [topDown, setTopDown] = useState(false);
  const blueprint = useBlueprint(match.map);
  const [showBlueprint, setShowBlueprint] = useState(false);
  const [aligning, setAligning] = useState(false);
  const worldBounds = useMemo(() => {
    if (!plan) return null;
    return planBounds(plan, null);
  }, [plan]);

  const focusKey = report.focus.key;
  const me = round?.players.find((p) => p.key === focusKey || p.username === report.focus.username);
  const roundMoments = useMemo(() => report.moments.filter((m) => m.roundIndex === roundIndex), [report.moments, roundIndex]);
  const roundLength = round && round.duration > 180 ? round.duration : 180;

  const seek = useCallback((nt: number) => {
    playback.current.t = nt;
    prevT.current = nt;
    setT(nt);
  }, []);

  const setPlay = useCallback((p: boolean) => {
    playback.current.playing = p;
    setPlaying(p);
  }, []);

  const openMoment = useCallback(
    (m: Moment) => {
      setPlay(false);
      seek(m.t);
      setActive(m);
      // the coach card covers the left of the viewport on wide screens: frame the subject right of centre
      if (m.focus) setFlyTo({ key: Date.now(), target: m.focus, screenX: window.innerWidth >= 768 ? 0.38 : 0 });
    },
    [seek, setPlay],
  );

  const selectRound = useCallback(
    (i: number) => {
      setActive(null);
      dismissed.current.clear();
      setRoundIndex(i);
      seek(-3);
      setPlay(false);
    },
    [seek, setPlay],
  );

  // Ticks from the render loop: update UI and fire coaching stops.
  const onTick = useCallback(
    (nt: number) => {
      const from = prevT.current;
      prevT.current = nt;
      setT(nt);
      if (!playback.current.playing) {
        if (nt >= (round?.duration ?? 0) + 1) setPlaying(false);
        return;
      }
      if (!autoStop) return;
      const hit = roundMoments.find((m) => m.t > from && m.t <= nt && !dismissed.current.has(m.id));
      if (hit) {
        dismissed.current.add(hit.id);
        openMoment(hit);
      }
    },
    [autoStop, roundMoments, openMoment, round],
  );

  useEffect(() => {
    playback.current.speed = speed;
  }, [speed]);

  // keyboard: space play/pause, arrows seek
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT" && (e.target as HTMLInputElement).type !== "range") return;
      if (e.code === "Space") {
        e.preventDefault();
        if (active) {
          setActive(null);
          setPlay(true);
        } else setPlay(!playback.current.playing);
      } else if (e.code === "ArrowRight") seek(Math.min(round.duration, playback.current.t + 5));
      else if (e.code === "ArrowLeft") seek(Math.max(-10, playback.current.t - 5));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active, round, seek, setPlay]);

  if (!round) return null;
  const hasTracks = round.tracks.length > 0;
  const myTrack = round.tracks.find((x) => x.username === me?.username);
  const myPos = myTrack ? positionAt(myTrack, t) : undefined;
  const autoFloor = plan && myPos ? floorAt(plan, myPos.z) : null;
  const activeFloor = !plan ? null : floorMode === "auto" ? autoFloor : floorMode === "all" ? null : floorMode;
  const nextMoment = report.moments.find((m) => m.roundIndex > roundIndex || (m.roundIndex === roundIndex && m.t > (active?.t ?? t) + 0.01));

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
      <div className="min-w-0">
        <div className="glass relative overflow-hidden rounded-2xl">
          <div className="relative h-[calc(100vh-470px)] min-h-[400px] w-full">
            <Suspense fallback={<div className="shimmer h-full w-full" />}>
              <ReplayScene
                match={match}
                round={round}
                focus={focusKey}
                playback={playback}
                activeMoment={active}
                follow={follow}
                flyTo={flyTo}
                onTick={onTick}
                plan={plan}
                activeFloor={activeFloor}
                topDown={topDown}
                aligning={aligning}
              />
            </Suspense>
            {plan && (
              <FloorPanel
                plan={plan}
                mode={floorMode}
                active={activeFloor}
                topDown={topDown}
                onMode={setFloorMode}
                onTopDown={setTopDown}
                onBlueprint={blueprint ? () => setShowBlueprint(true) : undefined}
                onAlign={
                  blueprint && !aligning
                    ? () => {
                        setTopDown(true);
                        setAligning(true);
                      }
                    : undefined
                }
                aligned={blueprint?.calibSource}
              />
            )}
            <AnimatePresence>
              {aligning && blueprint && worldBounds && <AlignBlueprint bp={blueprint} world={worldBounds} onClose={() => setAligning(false)} />}
            </AnimatePresence>
            <AnimatePresence>
              {showBlueprint && blueprint && (
                <BlueprintViewer
                  bp={blueprint}
                  initial={
                    plan && (activeFloor ?? autoFloor) !== null
                      ? blueprintFloorIndex(blueprint, plan.floors[(activeFloor ?? autoFloor)!], (activeFloor ?? autoFloor) === plan.floors.length - 1)
                      : undefined
                  }
                  onClose={() => setShowBlueprint(false)}
                />
              )}
            </AnimatePresence>
            <Hud round={round} t={t} focusName={me?.username} roundLength={roundLength} />
            {!hasTracks && (
              <div className="absolute inset-x-0 top-1/2 mx-auto w-fit -translate-y-1/2 rounded-xl border border-warn/30 bg-ink-950/85 px-4 py-3 text-center text-sm text-ink-200">
                <TriangleAlert className="mx-auto mb-1 h-5 w-5 text-warn" />
                Couldn't rebuild movement for this round. Coaching uses the kill feed only.
              </div>
            )}
            <AnimatePresence>
              {active && (
                <CoachCard
                  key={active.id}
                  moment={active}
                  report={report}
                  loading={coachLoading && !active.aiEnhanced}
                  onContinue={() => {
                    setActive(null);
                    setPlay(true);
                  }}
                  onReplay={() => {
                    dismissed.current.add(active.id);
                    setActive(null);
                    seek(Math.max(-5, active.t - 6));
                    setPlay(true);
                  }}
                  onNext={
                    nextMoment
                      ? () => {
                          if (nextMoment.roundIndex !== roundIndex) {
                            setRoundIndex(nextMoment.roundIndex);
                            dismissed.current.clear();
                          }
                          dismissed.current.add(nextMoment.id);
                          openMoment(nextMoment);
                        }
                      : undefined
                  }
                />
              )}
            </AnimatePresence>
          </div>
          <Timeline
            round={round}
            t={t}
            playing={playing}
            speed={speed}
            moments={roundMoments}
            focusName={me?.username}
            roundLength={roundLength}
            onSeek={(nt) => {
              setActive(null);
              seek(nt);
            }}
            onToggle={() => {
              if (active) setActive(null);
              if (t >= round.duration + 0.5) seek(-3);
              setPlay(!playing);
            }}
            onSpeed={setSpeed}
            onMoment={openMoment}
          />
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <RoundSelector match={match} report={report} current={roundIndex} onSelect={selectRound} />
          <div className="ml-auto flex items-center gap-2">
            <Toggle on={autoStop} onClick={() => setAutoStop(!autoStop)} icon={Sparkles} label="Coach stops" />
            <Toggle
              on={follow}
              onClick={() => {
                setFollow(!follow);
                const tr = round.tracks.find((x) => x.username === me?.username);
                const p = tr ? positionAt(tr, t) : undefined;
                if (!follow && p) setFlyTo({ key: Date.now(), target: p });
              }}
              icon={Video}
              label="Follow me"
            />
          </div>
        </div>
      </div>

      <MomentList report={report} currentRound={roundIndex} active={active} loading={coachLoading} onOpen={(m) => {
        if (m.roundIndex !== roundIndex) {
          setRoundIndex(m.roundIndex);
          dismissed.current.clear();
        }
        dismissed.current.add(m.id);
        openMoment(m);
      }} />
    </div>
  );
}

function FloorPanel({
  plan,
  mode,
  active,
  topDown,
  onMode,
  onTopDown,
  onBlueprint,
  onAlign,
  aligned,
}: {
  plan: FloorPlan;
  mode: "auto" | "all" | number;
  active: number | null;
  topDown: boolean;
  onMode: (m: "auto" | "all" | number) => void;
  onTopDown: (v: boolean) => void;
  onBlueprint?: () => void;
  onAlign?: () => void;
  aligned?: "builtin" | "user";
}) {
  const btn = (on: boolean) =>
    `w-full rounded-md px-2 py-1 text-left font-mono text-[11px] transition ${on ? "bg-signal/15 text-signal" : "text-ink-300 hover:bg-ink-700/70 hover:text-ink-100"}`;
  return (
    <div className="absolute right-3 top-3 z-10 w-[104px] space-y-2 sm:right-4 sm:top-4">
      <div className="flex overflow-hidden rounded-lg border hairline bg-ink-950/80 backdrop-blur">
        {[false, true].map((v) => (
          <button
            key={String(v)}
            onClick={() => onTopDown(v)}
            className={`flex flex-1 items-center justify-center gap-1 py-1.5 text-[11px] font-semibold transition ${topDown === v ? "bg-ink-600 text-ink-100" : "text-ink-400 hover:text-ink-100"}`}
            aria-pressed={topDown === v}
          >
            {v ? <MapIcon className="h-3 w-3" /> : <Layers className="h-3 w-3" />}
            {v ? "2D" : "3D"}
          </button>
        ))}
      </div>
      <div className="rounded-lg border hairline bg-ink-950/80 p-1 backdrop-blur">
        <div className="px-2 pb-1 pt-0.5 text-[9px] uppercase tracking-[0.18em] text-ink-400">Floor</div>
        <button className={btn(mode === "auto")} onClick={() => onMode("auto")} title="Show the floor you are on">
          Auto{mode === "auto" && active !== null ? <span className="text-ink-400"> · {plan.floors[active].label}</span> : null}
        </button>
        {[...plan.floors].reverse().map((f) => (
          <button key={f.index} className={btn(mode === f.index)} onClick={() => onMode(f.index)}>
            {f.label}
          </button>
        ))}
        <button className={btn(mode === "all")} onClick={() => onMode("all")}>
          All
        </button>
      </div>
      {onBlueprint && (
        <button
          onClick={onBlueprint}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border hairline bg-ink-950/80 py-1.5 text-[11px] font-semibold text-ink-300 backdrop-blur transition hover:text-ink-100"
          title="Ubisoft's official blueprint for this map"
        >
          <FileImage className="h-3 w-3" /> Blueprint
        </button>
      )}
      {onAlign && (
        <button
          onClick={onAlign}
          className={`flex w-full items-center justify-center gap-1.5 rounded-lg border py-1.5 text-[11px] font-semibold backdrop-blur transition ${
            aligned ? "hairline bg-ink-950/80 text-ink-300 hover:text-ink-100" : "border-signal/40 bg-signal/10 text-signal hover:bg-signal/20"
          }`}
          title={aligned ? "Adjust how the blueprint sits on the replay" : "Overlay the official blueprint on the replay"}
        >
          <Move className="h-3 w-3" /> {aligned ? "Adjust" : "Align map"}
        </button>
      )}
    </div>
  );
}

function Toggle({ on, onClick, icon: Icon, label }: { on: boolean; onClick: () => void; icon: typeof Eye; label: string }) {
  return (
    <button
      onClick={onClick}
      className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs transition ${
        on ? "border-signal/40 bg-signal/10 text-signal" : "hairline bg-ink-900 text-ink-400 hover:text-ink-100"
      }`}
    >
      <Icon className="h-3.5 w-3.5" /> {label}
      <span className={`ml-1 h-3.5 w-6 rounded-full p-0.5 transition ${on ? "bg-signal/70" : "bg-ink-600"}`}>
        <span className={`block h-2.5 w-2.5 rounded-full bg-white transition ${on ? "translate-x-2.5" : ""}`} />
      </span>
    </button>
  );
}

function Hud({ round, t, focusName, roundLength }: { round: MatchData["rounds"][number]; t: number; focusName?: string; roundLength: number }) {
  const deaths = round.feedback.filter((f) => (f.type === "Kill" || f.type === "Death") && f.t <= t);
  const dead = new Set(deaths.map((f) => (f.type === "Kill" ? f.target : f.username)));
  const teamAlive = (i: 0 | 1) => round.players.filter((p) => p.teamIndex === i && !dead.has(p.username)).length;
  const me = round.players.find((p) => p.username === focusName);
  const feed = round.feedback.filter((f) => f.t <= t && t - f.t < 9 && (f.type === "Kill" || f.type === "PlantComplete" || f.type === "DefuseComplete" || f.type === "PlantStart")).slice(-5);
  const roleColor = (i: 0 | 1) => TEAM_COLORS[round.teams[i].role ?? "Unknown"];
  const planted = round.feedback.some((f) => f.type === "PlantComplete" && f.t <= t);
  return (
    <>
      <div className="pointer-events-none absolute left-4 top-4 hidden rounded-xl border hairline bg-ink-950/75 px-3 py-2 backdrop-blur md:block">
        <div className="text-[10px] uppercase tracking-[0.2em] text-ink-400">
          {round.map} · Round {round.roundNumber + 1}
        </div>
        {me && (
          <div className="mt-0.5 flex items-center gap-2 text-sm font-semibold">
            <span className="h-2 w-2 rounded-full" style={{ background: FOCUS_COLOR, boxShadow: `0 0 8px ${FOCUS_COLOR}` }} />
            {me.username}
            <span className="font-normal text-ink-300">
              · {me.operator} · <span style={{ color: TEAM_COLORS[me.role === "Recruit" ? "Unknown" : me.role] }}>{me.role}</span>
            </span>
          </div>
        )}
      </div>
      <div className="pointer-events-none absolute left-1/2 top-4 flex -translate-x-1/2 items-center gap-3 rounded-xl border hairline bg-ink-950/75 px-4 py-2 backdrop-blur">
        <TeamPips n={teamAlive(0)} total={round.players.filter((p) => p.teamIndex === 0).length} color={roleColor(0)} />
        <div className="min-w-[72px] text-center">
          <div className={`font-mono text-xl font-bold tabular-nums ${planted ? "text-bad" : t < 0 ? "text-ink-300" : "text-ink-100"}`}>{clock(t, roundLength)}</div>
          <div className="text-[9px] uppercase tracking-[0.2em] text-ink-400">{planted ? "defuser planted" : t < 0 ? "prep phase" : "action phase"}</div>
        </div>
        <TeamPips n={teamAlive(1)} total={round.players.filter((p) => p.teamIndex === 1).length} color={roleColor(1)} />
      </div>
      <div className="pointer-events-none absolute right-4 top-4 flex w-64 flex-col items-end gap-1.5">
        <AnimatePresence initial={false}>
          {feed.map((f, i) => {
            const killer = round.players.find((p) => p.username === f.username);
            const victim = round.players.find((p) => p.username === f.target);
            const color = (p?: typeof killer) => (p?.username === focusName ? FOCUS_COLOR : TEAM_COLORS[p?.role === "Recruit" || !p ? "Unknown" : p.role]);
            return (
              <motion.div
                key={`${f.type}-${f.t}-${f.username}-${f.target}-${i}`}
                initial={{ opacity: 0, x: 20 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0 }}
                className="flex max-w-full items-center gap-1.5 rounded-md border hairline bg-ink-950/80 px-2 py-1 text-[11px] backdrop-blur"
              >
                {f.type === "Kill" ? (
                  <>
                    <span className="truncate font-semibold" style={{ color: color(killer) }}>
                      {f.username}
                    </span>
                    {f.headshot ? <Crosshair className="h-3 w-3 shrink-0 text-bad" /> : <Zap className="h-3 w-3 shrink-0 text-ink-300" />}
                    <span className="truncate font-semibold" style={{ color: color(victim) }}>
                      {f.target}
                    </span>
                  </>
                ) : (
                  <span className="text-warn">
                    {f.username} {f.type === "PlantComplete" ? "planted the defuser" : f.type === "PlantStart" ? "is planting" : "disabled the defuser"}
                  </span>
                )}
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </>
  );
}

function TeamPips({ n, total, color }: { n: number; total: number; color: string }) {
  return (
    <div className="flex gap-1">
      {Array.from({ length: total }).map((_, i) => (
        <span
          key={i}
          className="h-4 w-1.5 rounded-sm transition"
          style={{ background: i < n ? color : "rgba(139,151,177,0.18)", boxShadow: i < n ? `0 0 6px ${color}` : undefined }}
        />
      ))}
    </div>
  );
}

function Timeline({
  round,
  t,
  playing,
  speed,
  moments,
  focusName,
  roundLength,
  onSeek,
  onToggle,
  onSpeed,
  onMoment,
}: {
  round: MatchData["rounds"][number];
  t: number;
  playing: boolean;
  speed: number;
  moments: Moment[];
  focusName?: string;
  roundLength: number;
  onSeek: (t: number) => void;
  onToggle: () => void;
  onSpeed: (s: number) => void;
  onMoment: (m: Moment) => void;
}) {
  const start = -10;
  const end = round.duration + 1;
  const pct = (x: number) => `${((x - start) / (end - start)) * 100}%`;
  const kills = round.feedback.filter((f) => f.type === "Kill");
  return (
    <div className="border-t hairline bg-ink-950/60 px-4 pb-3 pt-2">
      <div className="flex items-center gap-3">
        <button
          onClick={onToggle}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-signal text-ink-950 shadow-[0_0_20px_-4px_rgba(94,240,255,0.8)] transition hover:brightness-110"
          aria-label={playing ? "Pause" : "Play"}
        >
          {playing ? <Pause className="h-4.5 w-4.5" /> : <Play className="ml-0.5 h-4.5 w-4.5" />}
        </button>
        <div className="relative flex-1">
          <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-ink-700" />
          <div className="absolute left-0 top-1/2 h-1 -translate-y-1/2 rounded-full bg-gradient-to-r from-signal/60 to-signal" style={{ width: pct(Math.max(start, Math.min(end, t))) }} />
          <div className="absolute top-1/2 h-3 w-px -translate-y-1/2 bg-ink-400" style={{ left: pct(0) }} title="Action phase starts" />
          {kills.map((k, i) => {
            const mine = k.username === focusName || k.target === focusName;
            return (
              <div
                key={i}
                className="pointer-events-none absolute top-1/2 h-2.5 w-0.5 -translate-y-1/2 rounded"
                style={{ left: pct(k.t), background: mine ? (k.target === focusName ? "#ff4d63" : "#3ee08f") : "rgba(227,232,242,0.45)" }}
              />
            );
          })}
          <input
            type="range"
            className="scrubber relative z-10"
            min={start}
            max={end}
            step={0.1}
            value={Math.max(start, Math.min(end, t))}
            onChange={(e) => onSeek(Number(e.target.value))}
            aria-label="Replay time"
          />
          {moments.map((m) => (
            <button
              key={m.id}
              onClick={() => onMoment(m)}
              className="absolute -top-3.5 z-20 -translate-x-1/2"
              style={{ left: pct(m.t) }}
              title={m.title}
            >
              <span
                className="block h-3 w-3 rotate-45 rounded-[3px] border-2 border-ink-950 transition hover:scale-125"
                style={{ background: TONE[m.tone].color, boxShadow: `0 0 10px ${TONE[m.tone].color}` }}
              />
            </button>
          ))}
        </div>
        <div className="hidden w-16 shrink-0 text-right font-mono text-sm tabular-nums text-ink-200 sm:block">{clock(t, roundLength)}</div>
        <div className="flex shrink-0 overflow-hidden rounded-lg border hairline [&>button:nth-child(1)]:hidden [&>button:nth-child(3)]:hidden sm:[&>button]:block">
          {SPEEDS.map((s) => (
            <button
              key={s}
              onClick={() => onSpeed(s)}
              className={`px-2 py-1 font-mono text-[11px] transition ${s === speed ? "bg-ink-600 text-ink-100" : "bg-ink-900 text-ink-400 hover:text-ink-100"}`}
            >
              {s}×
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function RoundSelector({ match, report, current, onSelect }: { match: MatchData; report: CoachReport; current: number; onSelect: (i: number) => void }) {
  return (
    <div className="flex items-center gap-1">
      <button
        className="rounded-md p-1 text-ink-400 hover:bg-ink-800 hover:text-ink-100 disabled:opacity-30"
        disabled={current === 0}
        onClick={() => onSelect(current - 1)}
        aria-label="Previous round"
      >
        <ChevronLeft className="h-4 w-4" />
      </button>
      <div className="flex max-w-[60vw] gap-1 overflow-x-auto">
        {match.rounds.map((r, i) => {
          const sum = report.rounds.find((x) => x.roundIndex === i);
          const n = report.moments.filter((m) => m.roundIndex === i);
          const worst = n.find((m) => m.tone === "mistake") ?? n.find((m) => m.tone === "warning") ?? n[0];
          return (
            <button
              key={i}
              onClick={() => onSelect(i)}
              className={`relative flex h-9 min-w-9 flex-col items-center justify-center rounded-lg border px-2 text-xs transition ${
                i === current ? "border-signal/60 bg-signal/10 text-signal" : "hairline bg-ink-900 text-ink-300 hover:text-ink-100"
              }`}
              title={`Round ${r.roundNumber + 1}${sum ? ` · ${sum.role} · ${sum.won ? "won" : "lost"}` : ""}`}
            >
              <span className="font-display font-bold leading-none">{r.roundNumber + 1}</span>
              <span className={`mt-0.5 h-0.5 w-4 rounded ${sum?.won ? "bg-good" : "bg-bad/70"}`} />
              {worst && <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full" style={{ background: TONE[worst.tone].color }} />}
            </button>
          );
        })}
      </div>
      <button
        className="rounded-md p-1 text-ink-400 hover:bg-ink-800 hover:text-ink-100 disabled:opacity-30"
        disabled={current >= match.rounds.length - 1}
        onClick={() => onSelect(current + 1)}
        aria-label="Next round"
      >
        <ChevronRight className="h-4 w-4" />
      </button>
    </div>
  );
}

function CoachCard({
  moment,
  report,
  loading,
  onContinue,
  onReplay,
  onNext,
}: {
  moment: Moment;
  report: CoachReport;
  loading: boolean;
  onContinue: () => void;
  onReplay: () => void;
  onNext?: () => void;
}) {
  const tone = TONE[moment.tone];
  const round = report.rounds.find((r) => r.roundIndex === moment.roundIndex);
  return (
    <motion.div
      initial={{ opacity: 0, y: 24, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 12 }}
      transition={{ type: "spring", stiffness: 260, damping: 26 }}
      className="absolute bottom-4 left-4 right-4 z-30 mx-auto max-w-xl overflow-hidden rounded-2xl border bg-ink-950/90 shadow-2xl backdrop-blur-xl sm:right-auto"
      style={{ borderColor: `${tone.color}55`, boxShadow: `0 0 0 1px ${tone.color}22, 0 30px 60px -20px rgba(0,0,0,0.8), 0 0 50px -20px ${tone.color}` }}
    >
      <div className="h-1 w-full" style={{ background: `linear-gradient(90deg, ${tone.color}, transparent)` }} />
      <div className="p-5">
        <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em]" style={{ color: tone.color }}>
          {moment.tone === "good" ? <Sparkles className="h-3.5 w-3.5" /> : moment.tone === "mistake" ? <Skull className="h-3.5 w-3.5" /> : <TriangleAlert className="h-3.5 w-3.5" />}
          {tone.label}
          <span className="text-ink-500">·</span>
          <span className="text-ink-400">
            Round {round?.roundNumber ?? moment.roundIndex + 1} · {clock(moment.t)}
          </span>
          {moment.aiEnhanced && <span className="ml-auto rounded bg-signal/15 px-1.5 py-0.5 text-[10px] tracking-normal text-signal">AI coach</span>}
        </div>
        <h3 className="mt-2 font-display text-xl font-bold">{moment.title}</h3>
        {loading ? (
          <div className="mt-3 space-y-2">
            <div className="shimmer h-3.5 w-full rounded" />
            <div className="shimmer h-3.5 w-4/5 rounded" />
          </div>
        ) : (
          <p className="mt-2 text-sm leading-relaxed text-ink-200">{moment.explanation}</p>
        )}
        <div className="mt-3 rounded-xl border border-signal/20 bg-signal/5 p-3">
          <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.2em] text-signal">{moment.tone === "good" ? "Keep doing" : "Do this instead"}</div>
          {loading ? <div className="shimmer h-3.5 w-11/12 rounded" /> : <p className="text-sm leading-relaxed text-ink-100">{moment.advice}</p>}
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button onClick={onContinue} className="inline-flex items-center gap-1.5 rounded-lg bg-signal px-3.5 py-2 text-sm font-semibold text-ink-950 hover:brightness-110">
            <Play className="h-3.5 w-3.5" /> Continue
          </button>
          <button onClick={onReplay} className="inline-flex items-center gap-1.5 rounded-lg border hairline bg-ink-800 px-3 py-2 text-sm text-ink-100 hover:bg-ink-700">
            <RotateCcw className="h-3.5 w-3.5" /> Watch it again
          </button>
          {onNext && (
            <button onClick={onNext} className="ml-auto inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-sm text-ink-300 hover:text-ink-100">
              Next moment <StepForward className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
    </motion.div>
  );
}

function MomentList({
  report,
  currentRound,
  active,
  loading,
  onOpen,
}: {
  report: CoachReport;
  currentRound: number;
  active: Moment | null;
  loading: boolean;
  onOpen: (m: Moment) => void;
}) {
  const counts = { mistake: 0, warning: 0, good: 0 };
  for (const m of report.moments) counts[m.tone]++;
  return (
    <aside className="glass flex max-h-[max(calc(100vh-330px),540px)] min-h-[420px] flex-col overflow-hidden rounded-2xl">
      <div className="border-b hairline p-4">
        <div className="flex items-center justify-between">
          <div className="font-display text-lg font-semibold">Coaching stops</div>
          {loading && <span className="text-[11px] text-signal">AI writing…</span>}
        </div>
        <div className="mt-2 flex gap-2 text-[11px]">
          {(["mistake", "warning", "good"] as const).map((k) => (
            <span key={k} className={`rounded-md px-2 py-0.5 ${TONE[k].bg} ${TONE[k].text}`}>
              {counts[k]} {TONE[k].label.toLowerCase()}
              {counts[k] === 1 ? "" : "s"}
            </span>
          ))}
        </div>
      </div>
      <div className="flex-1 space-y-1.5 overflow-y-auto p-2">
        {report.moments.length === 0 && <div className="p-4 text-sm text-ink-400">Nothing stood out. Play more rounds to get coaching.</div>}
        {report.moments.map((m) => {
          const tone = TONE[m.tone];
          const isActive = active?.id === m.id;
          const round = report.rounds.find((r) => r.roundIndex === m.roundIndex);
          return (
            <button
              key={m.id}
              onClick={() => onOpen(m)}
              className={`group w-full rounded-xl border p-3 text-left transition ${
                isActive ? "bg-ink-700/70" : m.roundIndex === currentRound ? "hairline bg-ink-800/50 hover:bg-ink-700/50" : "border-transparent hover:bg-ink-800/50"
              }`}
              style={isActive ? { borderColor: `${tone.color}66` } : undefined}
            >
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rotate-45 rounded-[2px]" style={{ background: tone.color, boxShadow: `0 0 8px ${tone.color}` }} />
                <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-ink-400">
                  R{round?.roundNumber ?? m.roundIndex + 1} · {clock(m.t)}
                </span>
                <span className={`ml-auto text-[10px] font-semibold uppercase tracking-wider ${tone.text}`}>{tone.label}</span>
              </div>
              <div className="mt-1 text-sm font-semibold text-ink-100">{m.title}</div>
              <div className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-ink-400">{m.advice}</div>
            </button>
          );
        })}
      </div>
    </aside>
  );
}
