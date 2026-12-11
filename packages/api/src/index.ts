import { DEFAULT_MODEL, runCoach, validateRequest, type AiBinding } from "./coach.ts";

/** Bindings are named after the SST components linked in sst.config.ts. */
export interface Env {
  CoachAi: AiBinding;
  Reports: R2Bucket;
  CoachLimit?: { limit(opts: { key: string }): Promise<{ success: boolean }> };
  COACH_MODEL?: string;
  ALLOWED_ORIGIN?: string;
}

const MAX_COACH_BODY = 96 * 1024;
const MAX_REPORT_BODY = 24 * 1024 * 1024;
const ID_RE = /^[a-z0-9]{10,32}$/;

function cors(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get("Origin") ?? "*";
  const allowed = env.ALLOWED_ORIGIN && env.ALLOWED_ORIGIN !== "*" ? env.ALLOWED_ORIGIN.split(",").map((s) => s.trim()) : null;
  return {
    "Access-Control-Allow-Origin": allowed ? (allowed.includes(origin) ? origin : allowed[0]) : "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function json(data: unknown, status: number, headers: Record<string, string>) {
  return new Response(JSON.stringify(data), { status, headers: { ...headers, "Content-Type": "application/json" } });
}

function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return [...bytes].map((b) => (b % 36).toString(36)).join("") + Date.now().toString(36).slice(-4);
}

async function readLimited(req: Request, max: number): Promise<ArrayBuffer | null> {
  const len = Number(req.headers.get("Content-Length") ?? 0);
  if (len > max) return null;
  const buf = await req.arrayBuffer();
  return buf.byteLength > max ? null : buf;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const h = cors(req, env);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
    const path = url.pathname.replace(/\/+$/, "") || "/";

    try {
      if (path === "/" || path === "/api/health") {
        return json({ ok: true, service: "r6-coach-api", model: env.COACH_MODEL || DEFAULT_MODEL, ai: !!env.CoachAi }, 200, h);
      }

      if (path === "/api/coach" && req.method === "POST") {
        if (!env.CoachAi) return json({ error: "Workers AI binding missing" }, 503, h);
        if (env.CoachLimit) {
          const ip = req.headers.get("CF-Connecting-IP") ?? "anon";
          const { success } = await env.CoachLimit.limit({ key: `coach:${ip}` });
          if (!success) return json({ error: "Too many coaching requests, try again in a minute." }, 429, h);
        }
        const buf = await readLimited(req, MAX_COACH_BODY);
        if (!buf) return json({ error: "Payload too large" }, 413, h);
        let body: unknown;
        try {
          body = JSON.parse(new TextDecoder().decode(buf));
        } catch {
          return json({ error: "Invalid JSON" }, 400, h);
        }
        const coachReq = validateRequest(body);
        if (!coachReq) return json({ error: "Invalid coach request" }, 400, h);
        const model = env.COACH_MODEL || DEFAULT_MODEL;
        const started = Date.now();
        const result = await runCoach(env.CoachAi, coachReq, model);
        return json({ ...result, model, ms: Date.now() - started }, 200, h);
      }

      if (path === "/api/reports" && req.method === "POST") {
        if (!env.Reports) return json({ error: "Storage unavailable" }, 503, h);
        const buf = await readLimited(req, MAX_REPORT_BODY);
        if (!buf) return json({ error: "Report too large" }, 413, h);
        const bytes = new Uint8Array(buf);
        // gzip magic: reports are compressed in the browser
        if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return json({ error: "Expected gzip-compressed report" }, 400, h);
        const id = newId();
        await env.Reports.put(`reports/${id}.json.gz`, bytes, {
          httpMetadata: { contentType: "application/gzip" },
          customMetadata: { createdAt: new Date().toISOString() },
        });
        return json({ id }, 201, h);
      }

      const m = path.match(/^\/api\/reports\/([a-z0-9]+)$/);
      if (m && req.method === "GET") {
        if (!ID_RE.test(m[1])) return json({ error: "Not found" }, 404, h);
        const obj = await env.Reports.get(`reports/${m[1]}.json.gz`);
        if (!obj) return json({ error: "Not found" }, 404, h);
        return new Response(obj.body, {
          status: 200,
          headers: { ...h, "Content-Type": "application/gzip", "Cache-Control": "public, max-age=3600" },
        });
      }

      return json({ error: "Not found" }, 404, h);
    } catch (err) {
      console.error(err);
      return json({ error: "Internal error", detail: err instanceof Error ? err.message : String(err) }, 500, h);
    }
  },
};
