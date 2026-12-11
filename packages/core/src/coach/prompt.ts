import { roundClock } from "../analysis/engine.ts";
import type { CoachReport, CoachText } from "../analysis/types.ts";

/** Compact payload sent from the browser to the coach API (no movement data). */
export interface CoachRequest {
  player: string;
  map: string;
  mode: string;
  matchType: string;
  score: string;
  overall: number;
  archetype: string;
  skills: { key: string; label: string; score: number; metrics: string }[];
  stats: Record<string, string | number>;
  rounds: string[];
  moments: { id: string; round: number; clock: string; tone: string; title: string; facts: string[] }[];
}

export interface CoachResponse {
  summary: string;
  strengths: string[];
  focusAreas: string[];
  plan: { title: string; detail: string }[];
  moments: { id: string; explanation: string; advice: string }[];
}

export function toCoachRequest(report: CoachReport): CoachRequest {
  const s = report.stats;
  const myTeam = report.focus.teamIndex;
  return {
    player: report.focus.username,
    map: report.match.map,
    mode: report.match.gameMode,
    matchType: report.match.matchType,
    score: `${report.match.finalScore[myTeam]}-${report.match.finalScore[myTeam ^ 1]} (player's team first)`,
    overall: report.overall,
    archetype: report.archetype,
    skills: report.skills.map((k) => ({
      key: k.key,
      label: k.label,
      score: k.score,
      metrics: k.metrics.map((m) => `${m.label}: ${m.value}`).join("; "),
    })),
    stats: {
      rounds: s.rounds,
      roundsWon: s.roundsWon,
      kills: s.kills,
      deaths: s.deaths,
      kd: s.kd,
      headshotPct: Math.round(s.headshotPct * 100),
      kost: Math.round(s.kostPct * 100),
      openingKills: s.openingKills,
      openingDeaths: s.openingDeaths,
      tradeKills: s.tradeKills,
      tradedDeaths: s.tradedDeaths,
      clutches: `${s.clutchesWon}/${s.clutchesPlayed}`,
    },
    rounds: report.rounds.map(
      (r) =>
        `R${r.roundNumber} ${r.role} as ${r.operator}: ${r.won ? "WON" : "lost"}, ${r.kills}K${r.died ? `, died at ${roundClock(r.deathT ?? 0)}${r.killedBy ? ` to ${r.killedBy}` : ""}` : ", survived"}${r.openingKill ? ", opening kill" : ""}${r.openingDeath ? ", opening death" : ""}${r.tradedDeath ? ", death traded" : ""}`,
    ),
    moments: report.moments.map((m) => ({
      id: m.id,
      round: report.rounds.find((r) => r.roundIndex === m.roundIndex)?.roundNumber ?? m.roundIndex + 1,
      clock: roundClock(m.t),
      tone: m.tone,
      title: m.title,
      facts: m.facts,
    })),
  };
}

export const COACH_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string" },
    strengths: { type: "array", items: { type: "string" } },
    focusAreas: { type: "array", items: { type: "string" } },
    plan: {
      type: "array",
      items: {
        type: "object",
        properties: { title: { type: "string" }, detail: { type: "string" } },
        required: ["title", "detail"],
      },
    },
    moments: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          explanation: { type: "string" },
          advice: { type: "string" },
        },
        required: ["id", "explanation", "advice"],
      },
    },
  },
  required: ["summary", "strengths", "focusAreas", "plan", "moments"],
} as const;

export const COACH_SYSTEM_PROMPT = `You are "Coach", a calm, direct Rainbow Six Siege coach who has coached at a high level.
You review a player's match using only the facts you are given. They come from replay data: kill feed, round results, and positions reconstructed from movement packets.
Rules:
- Never invent events, callouts, gadgets or positions that aren't in the facts. If something is uncertain, say "likely".
- Talk to the player directly ("you"). Be specific and practical. No filler, no emojis.
- For each moment, "explanation" says what went wrong or right and why it matters (1–2 sentences). "advice" is a concrete thing to do differently next time (1–2 sentences, imperative).
- Keep standard Siege terms (trade, crossfire, roam, anchor, entry, plant, refrag, droning, utility), but don't assume utility usage that isn't in the facts.
- The summary is 3–4 sentences. Give 2–3 strengths, 2–3 focus areas and a 3-step practice plan.
- Answer only with JSON that matches the schema.`;

export function buildCoachPrompt(req: CoachRequest) {
  const user = `Match review request.
PLAYER: ${req.player}
MATCH: ${req.matchType} ${req.mode} on ${req.map}, final score ${req.score}
OVERALL RATING: ${req.overall}/100 (${req.archetype})
SKILLS:
${req.skills.map((s) => `- ${s.label}: ${s.score}/100 (${s.metrics})`).join("\n")}
STATS: ${Object.entries(req.stats).map(([k, v]) => `${k}=${v}`).join(", ")}
ROUNDS:
${req.rounds.join("\n")}

MOMENTS TO COACH (return one entry per id, same ids):
${req.moments
  .map((m) => `[${m.id}] Round ${m.round} @ ${m.clock}, ${m.tone.toUpperCase()}: ${m.title}\n  facts: ${m.facts.join(" ")}`)
  .join("\n")}

Return JSON: {"summary": string, "strengths": string[], "focusAreas": string[], "plan": [{"title": string, "detail": string}], "moments": [{"id": string, "explanation": string, "advice": string}]}`;
  return [
    { role: "system" as const, content: COACH_SYSTEM_PROMPT },
    { role: "user" as const, content: user },
  ];
}

const str = (v: unknown, max = 600) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Validate the model output and fold it into the report (keeps heuristic text where the AI didn't answer). */
export function mergeCoachResponse(report: CoachReport, res: Partial<CoachResponse> | null | undefined, model?: string): CoachReport {
  if (!res || typeof res !== "object") return report;
  const byId = new Map<string, { explanation: string; advice: string }>();
  for (const m of Array.isArray(res.moments) ? res.moments : []) {
    if (m && typeof m.id === "string" && str(m.explanation) && str(m.advice)) byId.set(m.id, { explanation: str(m.explanation), advice: str(m.advice) });
  }
  const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => str(x, 300)).filter(Boolean).slice(0, 5) : []);
  const plan = Array.isArray(res.plan)
    ? res.plan.filter((p) => p && str(p.title) && str(p.detail)).slice(0, 5).map((p) => ({ title: str(p.title, 80), detail: str(p.detail, 500) }))
    : [];
  const coach: CoachText = {
    summary: str(res.summary, 1200) || report.coach.summary,
    strengths: list(res.strengths).length ? list(res.strengths) : report.coach.strengths,
    focusAreas: list(res.focusAreas).length ? list(res.focusAreas) : report.coach.focusAreas,
    plan: plan.length ? plan : report.coach.plan,
    source: "ai",
    model,
  };
  return {
    ...report,
    coach,
    moments: report.moments.map((m) => {
      const ai = byId.get(m.id);
      return ai ? { ...m, ...ai, aiEnhanced: true } : m;
    }),
  };
}
