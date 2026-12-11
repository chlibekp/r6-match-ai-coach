import {
  COACH_RESPONSE_SCHEMA,
  COACH_SYSTEM_PROMPT,
  type CoachRequest,
  type CoachResponse,
} from "@r6coach/core";

export const DEFAULT_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

export interface AiBinding {
  run(model: string, inputs: Record<string, unknown>): Promise<unknown>;
}

type Msg = { role: "system" | "user"; content: string };

/** Pull a JSON object out of a model answer (object, JSON string, or text with a JSON block). */
export function extractJson(out: unknown): any {
  const r = (out as any)?.response ?? out;
  if (r && typeof r === "object") return r;
  if (typeof r !== "string") return null;
  try {
    return JSON.parse(r);
  } catch {
    const start = r.indexOf("{");
    const end = r.lastIndexOf("}");
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(r.slice(start, end + 1));
      } catch {
        return null;
      }
    }
    return null;
  }
}

async function runJson(ai: AiBinding, model: string, messages: Msg[], schema: object, maxTokens: number) {
  const inputs = {
    messages,
    max_tokens: maxTokens,
    temperature: 0.4,
    response_format: { type: "json_schema", json_schema: schema },
  };
  try {
    return extractJson(await ai.run(model, inputs));
  } catch (err) {
    // Some models reject response_format; retry with plain prompting.
    const { response_format: _rf, ...plain } = inputs;
    void _rf;
    try {
      return extractJson(await ai.run(model, plain));
    } catch {
      throw err;
    }
  }
}

const MOMENTS_SCHEMA = {
  type: "object",
  properties: { moments: COACH_RESPONSE_SCHEMA.properties.moments },
  required: ["moments"],
};

const SUMMARY_SCHEMA = {
  type: "object",
  properties: {
    summary: COACH_RESPONSE_SCHEMA.properties.summary,
    strengths: COACH_RESPONSE_SCHEMA.properties.strengths,
    focusAreas: COACH_RESPONSE_SCHEMA.properties.focusAreas,
    plan: COACH_RESPONSE_SCHEMA.properties.plan,
  },
  required: ["summary", "strengths", "focusAreas", "plan"],
};

function header(req: CoachRequest) {
  return `PLAYER: ${req.player}
MATCH: ${req.matchType} ${req.mode} on ${req.map}, final score ${req.score}
OVERALL RATING: ${req.overall}/100 (${req.archetype})
SKILLS:
${req.skills.map((s) => `- ${s.label}: ${s.score}/100 (${s.metrics})`).join("\n")}
STATS: ${Object.entries(req.stats)
    .map(([k, v]) => `${k}=${v}`)
    .join(", ")}`;
}

/**
 * Two-step coaching agent:
 *  1. Review the key moments in parallel batches: explain each one and say what to do instead.
 *  2. Write the match summary and practice plan, using the stats and the conclusions from step 1.
 */
export async function runCoach(ai: AiBinding, req: CoachRequest, model = DEFAULT_MODEL): Promise<CoachResponse> {
  const batches: CoachRequest["moments"][] = [];
  for (let i = 0; i < req.moments.length; i += 6) batches.push(req.moments.slice(i, i + 6));

  const momentResults = await Promise.all(
    batches.map(async (batch) => {
      const user = `${header(req)}

Review these moments from the player's replay. Return one entry per id, using the same ids.
${batch
  .map((m) => `[${m.id}] Round ${m.round} @ ${m.clock}, ${m.tone.toUpperCase()}: ${m.title}\n  facts: ${m.facts.join(" ")}`)
  .join("\n")}

Return JSON: {"moments": [{"id": string, "explanation": string, "advice": string}]}`;
      try {
        const out = await runJson(ai, model, [{ role: "system", content: COACH_SYSTEM_PROMPT }, { role: "user", content: user }], MOMENTS_SCHEMA, 1800);
        return Array.isArray(out?.moments) ? (out.moments as CoachResponse["moments"]) : [];
      } catch {
        return [];
      }
    }),
  );
  const moments = momentResults.flat().filter((m) => m && typeof m.id === "string");

  const digest = req.moments
    .map((m) => {
      const ai = moments.find((x) => x.id === m.id);
      return `- R${m.round} ${m.clock} ${m.tone}: ${m.title}${ai ? ` → ${ai.advice}` : ""}`;
    })
    .join("\n");

  const summaryUser = `${header(req)}
ROUNDS:
${req.rounds.join("\n")}

KEY MOMENTS (already reviewed):
${digest}

Write the overall coaching verdict: a 3–4 sentence summary, 2–3 strengths, 2–3 focus areas, and a 3-step practice plan aimed at the weakest skills.
Return JSON: {"summary": string, "strengths": string[], "focusAreas": string[], "plan": [{"title": string, "detail": string}]}`;
  const summary = await runJson(
    ai,
    model,
    [
      { role: "system", content: COACH_SYSTEM_PROMPT },
      { role: "user", content: summaryUser },
    ],
    SUMMARY_SCHEMA,
    1400,
  );

  return {
    summary: typeof summary?.summary === "string" ? summary.summary : "",
    strengths: Array.isArray(summary?.strengths) ? summary.strengths : [],
    focusAreas: Array.isArray(summary?.focusAreas) ? summary.focusAreas : [],
    plan: Array.isArray(summary?.plan) ? summary.plan : [],
    moments,
  };
}

/** Basic shape validation of the browser payload. */
export function validateRequest(body: any): CoachRequest | null {
  if (!body || typeof body !== "object") return null;
  if (typeof body.player !== "string" || !Array.isArray(body.skills) || !Array.isArray(body.moments)) return null;
  if (body.moments.length > 30 || body.skills.length > 10) return null;
  const s = (v: unknown, max = 200) => String(v ?? "").slice(0, max);
  return {
    player: s(body.player, 64),
    map: s(body.map, 64),
    mode: s(body.mode, 32),
    matchType: s(body.matchType, 32),
    score: s(body.score, 64),
    overall: Number(body.overall) || 0,
    archetype: s(body.archetype, 64),
    skills: body.skills.map((k: any) => ({ key: s(k?.key, 32), label: s(k?.label, 64), score: Number(k?.score) || 0, metrics: s(k?.metrics, 400) })),
    stats: Object.fromEntries(
      Object.entries(body.stats ?? {})
        .slice(0, 30)
        .map(([k, v]) => [s(k, 32), typeof v === "number" ? v : s(v, 64)]),
    ),
    rounds: (Array.isArray(body.rounds) ? body.rounds : []).slice(0, 30).map((r: unknown) => s(r, 300)),
    moments: body.moments.map((m: any) => ({
      id: s(m?.id, 64),
      round: Number(m?.round) || 0,
      clock: s(m?.clock, 8),
      tone: s(m?.tone, 16),
      title: s(m?.title, 120),
      facts: (Array.isArray(m?.facts) ? m.facts : []).slice(0, 14).map((f: unknown) => s(f, 300)),
    })),
  };
}
