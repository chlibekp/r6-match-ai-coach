import type { CoachReport, MatchData } from "@r6coach/core";
import { BarChart3, Check, Clapperboard, Copy, ListOrdered, Loader2, RefreshCw, Share2, Sparkles, WifiOff } from "lucide-react";
import { useState } from "react";
import { ReplayCoach } from "../Replay/ReplayCoach.tsx";
import { RoundsTab } from "./RoundsTab.tsx";
import { Scorecard } from "./Scorecard.tsx";
import { ScoreRing } from "./ScoreRing.tsx";

export type CoachState = "loading" | "ai" | "offline";

const TABS = [
  { key: "replay", label: "Replay Coach", icon: Clapperboard },
  { key: "score", label: "Scorecard", icon: BarChart3 },
  { key: "rounds", label: "Rounds", icon: ListOrdered },
] as const;

export function ReportView({
  match,
  report,
  coach,
  shareId,
  demo,
  onShare,
  onRetryCoach,
}: {
  match: MatchData;
  report: CoachReport;
  coach: CoachState;
  shareId?: string;
  demo?: boolean;
  onShare: () => Promise<string | undefined>;
  onRetryCoach: () => void;
}) {
  const [tab, setTab] = useState<(typeof TABS)[number]["key"]>("replay");
  const myTeam = report.focus.teamIndex;
  const [mine, theirs] = [report.match.finalScore[myTeam], report.match.finalScore[myTeam ^ 1]];

  return (
    <div className="mx-auto max-w-[1600px] px-4 pb-16 pt-6 sm:px-6">
      {/* Header */}
      <div className="glass corner-frame flex flex-wrap items-center gap-6 rounded-2xl p-5 sm:p-6">
        <ScoreRing score={report.overall} grade={report.grade} size={118} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2 text-[11px] uppercase tracking-[0.2em] text-ink-400">
            <span>{report.match.matchType}</span>·<span>{report.match.gameMode}</span>·<span>{report.match.map}</span>
            {demo && <span className="rounded bg-signal/15 px-1.5 py-0.5 tracking-normal text-signal normal-case">Demo · names anonymized</span>}
          </div>
          <h1 className="mt-1 truncate font-display text-3xl font-bold sm:text-4xl">{report.focus.username}</h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-300">
            <span className="font-semibold text-signal">{report.archetype}</span>
            <span>
              {report.stats.kills}K / {report.stats.deaths}D · {Math.round(report.stats.headshotPct * 100)}% HS · KOST {Math.round(report.stats.kostPct * 100)}%
            </span>
            <span>
              Score{" "}
              <b className={mine > theirs ? "text-good" : mine < theirs ? "text-bad" : "text-ink-100"}>
                {mine}–{theirs}
              </b>
            </span>
          </div>
        </div>
        <div className="flex flex-col items-end gap-2">
          <CoachBadge state={coach} model={report.coach.model} onRetry={onRetryCoach} />
          {!demo && <ShareButton shareId={shareId} onShare={onShare} disabled={coach === "loading"} />}
        </div>
      </div>

      {/* Tabs */}
      <div className="mt-5 flex items-center gap-1 rounded-xl border hairline bg-ink-900/60 p-1 sm:w-fit">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`flex flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-lg px-2.5 py-2 text-sm transition sm:flex-none sm:px-4 ${
              tab === t.key ? "bg-ink-700 text-ink-100 shadow" : "text-ink-400 hover:text-ink-100"
            }`}
          >
            <t.icon className={`hidden h-4 w-4 sm:block ${tab === t.key ? "text-signal" : ""}`} />
            {t.label}
          </button>
        ))}
      </div>

      <div className="mt-5">
        {tab === "replay" && <ReplayCoach match={match} report={report} coachLoading={coach === "loading"} />}
        {tab === "score" && <Scorecard report={report} coachLoading={coach === "loading"} />}
        {tab === "rounds" && <RoundsTab report={report} match={match} />}
      </div>
    </div>
  );
}

function CoachBadge({ state, model, onRetry }: { state: CoachState; model?: string; onRetry: () => void }) {
  if (state === "loading")
    return (
      <div className="inline-flex items-center gap-2 rounded-full border border-signal/30 bg-signal/10 px-3 py-1.5 text-xs text-signal">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> AI coach is reviewing your match…
      </div>
    );
  if (state === "ai")
    return (
      <div className="inline-flex items-center gap-2 rounded-full border border-good/30 bg-good/10 px-3 py-1.5 text-xs text-good" title={model}>
        <Sparkles className="h-3.5 w-3.5" /> AI coach review ready
      </div>
    );
  return (
    <button
      onClick={onRetry}
      className="inline-flex items-center gap-2 rounded-full border border-warn/30 bg-warn/10 px-3 py-1.5 text-xs text-warn hover:bg-warn/15"
      title="The AI coach API could not be reached. Showing the built-in analysis."
    >
      <WifiOff className="h-3.5 w-3.5" /> AI offline, showing built-in analysis <RefreshCw className="h-3 w-3" />
    </button>
  );
}

function ShareButton({ shareId, onShare, disabled }: { shareId?: string; onShare: () => Promise<string | undefined>; disabled?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState<string>();
  const url = shareId ? `${window.location.origin}/r/${shareId}` : undefined;
  return (
    <div className="flex items-center gap-2">
      {err && <span className="text-xs text-bad">{err}</span>}
      <button
        disabled={busy || disabled}
        onClick={async () => {
          setErr(undefined);
          setBusy(true);
          try {
            const id = shareId ?? (await onShare());
            if (id) {
              await navigator.clipboard?.writeText(`${window.location.origin}/r/${id}`).catch(() => {});
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }
          } catch (e) {
            setErr((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
        className="inline-flex items-center gap-2 rounded-lg border hairline bg-ink-800 px-3 py-1.5 text-xs text-ink-100 transition hover:bg-ink-700 disabled:opacity-50"
        title={url}
      >
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : copied ? <Check className="h-3.5 w-3.5 text-good" /> : url ? <Copy className="h-3.5 w-3.5" /> : <Share2 className="h-3.5 w-3.5" />}
        {copied ? "Link copied" : url ? "Copy share link" : "Share report"}
      </button>
    </div>
  );
}
