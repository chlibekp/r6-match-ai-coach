import type { CoachReport, MatchData } from "@r6coach/core";
import { Bomb, Crosshair, Footprints, Skull, Trophy, Zap } from "lucide-react";
import { clock, TEAM_COLORS, TONE } from "../../lib/format.ts";

export function RoundsTab({ report, match }: { report: CoachReport; match: MatchData }) {
  return (
    <div className="glass overflow-hidden rounded-2xl">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] text-sm">
          <thead>
            <tr className="border-b hairline text-left text-[11px] uppercase tracking-[0.14em] text-ink-400">
              <th className="px-5 py-3">Round</th>
              <th className="px-3 py-3">Side</th>
              <th className="px-3 py-3">Operator</th>
              <th className="px-3 py-3">Result</th>
              <th className="px-3 py-3">Kills</th>
              <th className="px-3 py-3">Death</th>
              <th className="px-3 py-3">Impact</th>
              <th className="px-3 py-3">Coach notes</th>
            </tr>
          </thead>
          <tbody>
            {report.rounds.map((r) => {
              const moments = report.moments.filter((m) => m.roundIndex === r.roundIndex);
              const round = match.rounds[r.roundIndex];
              return (
                <tr key={r.roundIndex} className="border-b hairline last:border-0 hover:bg-ink-800/40">
                  <td className="px-5 py-3 font-display text-base font-bold">{r.roundNumber}</td>
                  <td className="px-3 py-3">
                    <span className="rounded-md px-2 py-0.5 text-xs font-semibold" style={{ color: TEAM_COLORS[r.role], background: `${TEAM_COLORS[r.role]}1c` }}>
                      {r.role}
                    </span>
                  </td>
                  <td className="px-3 py-3 font-medium">{r.operator}</td>
                  <td className="px-3 py-3">
                    <span className={`inline-flex items-center gap-1.5 font-semibold ${r.won ? "text-good" : "text-bad"}`}>
                      {r.won ? <Trophy className="h-3.5 w-3.5" /> : null}
                      {r.won ? "Won" : "Lost"}
                    </span>
                    <div className="text-[11px] text-ink-400">{r.winCondition?.replace(/([A-Z])/g, " $1").trim()}</div>
                  </td>
                  <td className="px-3 py-3 font-mono">
                    <span className="inline-flex items-center gap-1">
                      <Crosshair className="h-3.5 w-3.5 text-good" />
                      {r.kills}
                      {r.headshots > 0 && <span className="text-ink-400"> ({r.headshots} HS)</span>}
                    </span>
                  </td>
                  <td className="px-3 py-3 text-xs">
                    {r.died ? (
                      <span className="inline-flex items-center gap-1 text-ink-200">
                        <Skull className="h-3.5 w-3.5 text-bad" /> {clock(r.deathT ?? 0, round?.duration && round.duration > 180 ? round.duration : 180)}
                        {r.killedBy && <span className="text-ink-400">by {r.killedBy}</span>}
                      </span>
                    ) : (
                      <span className="text-good">Survived</span>
                    )}
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex flex-wrap gap-1">
                      {r.openingKill && <Tag icon={Zap} text="Entry" color="text-good" />}
                      {r.openingDeath && <Tag icon={Skull} text="First blood" color="text-bad" />}
                      {r.tradeKills > 0 && <Tag icon={Crosshair} text={`${r.tradeKills} trade`} color="text-signal" />}
                      {r.tradedDeath && <Tag icon={Crosshair} text="Traded" color="text-ink-200" />}
                      {r.planted && <Tag icon={Bomb} text="Plant" color="text-attack" />}
                      {r.clutch && <Tag icon={Trophy} text={`1v${r.clutch.vs} ${r.clutch.won ? "won" : "lost"}`} color={r.clutch.won ? "text-good" : "text-warn"} />}
                      {r.distance !== undefined && <Tag icon={Footprints} text={`${r.distance} m`} color="text-ink-300" />}
                    </div>
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex flex-col gap-1">
                      {moments.length === 0 && <span className="text-xs text-ink-500">–</span>}
                      {moments.map((m) => (
                        <span key={m.id} className={`text-xs ${TONE[m.tone].text}`}>
                          ● {m.title}
                        </span>
                      ))}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Tag({ icon: Icon, text, color }: { icon: typeof Zap; text: string; color: string }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-md border hairline bg-ink-900/70 px-1.5 py-0.5 text-[11px] ${color}`}>
      <Icon className="h-3 w-3" /> {text}
    </span>
  );
}
