import { buildMatch, type RoundData } from "@r6coach/core";
import { ChevronRight, Crosshair, FileWarning, Skull, Video } from "lucide-react";
import { useMemo, useState } from "react";

export function PlayerPicker({
  matches,
  failed,
  onAnalyze,
  onBack,
}: {
  matches: RoundData[][];
  failed: { file: string; error?: string }[];
  onAnalyze: (rounds: RoundData[], focusKey: string) => void;
  onBack: () => void;
}) {
  const [mi, setMi] = useState(0);
  const rounds = matches[mi];
  const match = useMemo(() => buildMatch(rounds), [rounds]);
  const stats = useMemo(() => {
    const m = new Map<string, { kills: number; deaths: number; ops: Set<string> }>();
    for (const r of match.rounds) {
      for (const p of r.players) {
        const s = m.get(p.key) ?? { kills: 0, deaths: 0, ops: new Set<string>() };
        s.ops.add(p.operator);
        s.kills += r.feedback.filter((f) => f.type === "Kill" && f.username === p.username).length;
        s.deaths += r.feedback.some((f) => (f.type === "Kill" && f.target === p.username) || (f.type === "Death" && f.username === p.username)) ? 1 : 0;
        m.set(p.key, s);
      }
    }
    return m;
  }, [match]);
  const recording = match.players.find((p) => p.username === match.recordingPlayer);
  const [focus, setFocus] = useState<string | undefined>(recording?.key);
  const selected = focus ?? recording?.key ?? match.players[0]?.key;
  const last = match.rounds[match.rounds.length - 1];
  const tracked = match.rounds.filter((r) => r.tracks.length > 0).length;

  return (
    <div className="mx-auto max-w-5xl px-4 pb-24 pt-12 sm:px-6">
      {matches.length > 1 && (
        <div className="mb-6 flex flex-wrap gap-2">
          {matches.map((m, i) => (
            <button
              key={i}
              onClick={() => {
                setMi(i);
                setFocus(undefined);
              }}
              className={`rounded-lg border px-3 py-1.5 text-xs transition ${
                i === mi ? "border-signal/50 bg-signal/10 text-signal" : "hairline bg-ink-900 text-ink-300 hover:text-ink-100"
              }`}
            >
              {m[0].map} · {new Date(m[0].timestamp).toLocaleDateString()} · {m.length} round{m.length === 1 ? "" : "s"}
            </button>
          ))}
        </div>
      )}

      <div className="glass corner-frame rounded-2xl p-6 sm:p-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="text-xs uppercase tracking-[0.2em] text-ink-400">
              {match.matchType} · {match.gameMode} · {match.gameVersion}
            </div>
            <h2 className="mt-1 font-display text-3xl font-bold">{match.map}</h2>
            <div className="mt-1 text-sm text-ink-300">
              {match.rounds.length} round{match.rounds.length === 1 ? "" : "s"} loaded · movement rebuilt for {tracked}/{match.rounds.length}
            </div>
          </div>
          {last && (
            <div className="flex items-center gap-4 font-display text-3xl font-bold">
              <span className="text-attack">{last.teams[0].score}</span>
              <span className="text-ink-500">:</span>
              <span className="text-defense">{last.teams[1].score}</span>
            </div>
          )}
        </div>

        <h3 className="mt-8 text-sm font-semibold uppercase tracking-[0.18em] text-ink-300">Who should the coach review?</h3>
        <div className="mt-4 grid gap-6 md:grid-cols-2">
          {([0, 1] as const).map((team) => (
            <div key={team}>
              <div className={`mb-2 flex items-center gap-2 text-xs font-semibold ${team === 0 ? "text-attack" : "text-defense"}`}>
                <span className={`h-2 w-2 rounded-full ${team === 0 ? "bg-attack" : "bg-defense"}`} />
                {match.teamNames[team]}
              </div>
              <div className="space-y-2">
                {match.players
                  .filter((p) => p.teamIndex === team)
                  .map((p) => {
                    const s = stats.get(p.key);
                    const active = p.key === selected;
                    return (
                      <button
                        key={p.key}
                        onClick={() => setFocus(p.key)}
                        className={`flex w-full items-center gap-3 rounded-xl border px-4 py-3 text-left transition ${
                          active ? "border-signal/60 bg-signal/10 glow-signal" : "hairline bg-ink-900/60 hover:border-ink-500 hover:bg-ink-800/80"
                        }`}
                      >
                        <div
                          className={`flex h-9 w-9 items-center justify-center rounded-lg font-display text-sm font-bold ${
                            team === 0 ? "bg-attack/15 text-attack" : "bg-defense/15 text-defense"
                          }`}
                        >
                          {p.username.slice(0, 2).toUpperCase()}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 truncate font-medium">
                            {p.username}
                            {p.username === match.recordingPlayer && (
                              <span className="inline-flex items-center gap-1 rounded bg-ink-700 px-1.5 py-0.5 text-[10px] text-ink-200">
                                <Video className="h-3 w-3" /> recorder
                              </span>
                            )}
                          </div>
                          <div className="truncate text-xs text-ink-400">{[...(s?.ops ?? [])].join(", ")}</div>
                        </div>
                        <div className="flex shrink-0 items-center gap-3 font-mono text-xs text-ink-300">
                          <span className="flex items-center gap-1">
                            <Crosshair className="h-3.5 w-3.5 text-good" />
                            {s?.kills ?? 0}
                          </span>
                          <span className="flex items-center gap-1">
                            <Skull className="h-3.5 w-3.5 text-bad" />
                            {s?.deaths ?? 0}
                          </span>
                        </div>
                      </button>
                    );
                  })}
              </div>
            </div>
          ))}
        </div>

        <div className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t hairline pt-6">
          <button onClick={onBack} className="text-sm text-ink-300 hover:text-ink-100">
            ← Choose other files
          </button>
          <button
            disabled={!selected}
            onClick={() => selected && onAnalyze(rounds, selected)}
            className="inline-flex items-center gap-2 rounded-xl bg-signal px-6 py-3 font-semibold text-ink-950 shadow-[0_0_30px_-6px_rgba(94,240,255,0.8)] transition hover:brightness-110 disabled:opacity-40"
          >
            Analyze {match.players.find((p) => p.key === selected)?.username ?? "player"} <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      {failed.length > 0 && (
        <div className="mt-6 rounded-xl border border-warn/25 bg-warn/8 p-4 text-sm">
          <div className="mb-2 flex items-center gap-2 font-medium text-warn">
            <FileWarning className="h-4 w-4" /> {failed.length} file(s) couldn't be read
          </div>
          {failed.map((f) => (
            <div key={f.file} className="font-mono text-xs text-ink-300">
              {f.file}: {f.error}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
