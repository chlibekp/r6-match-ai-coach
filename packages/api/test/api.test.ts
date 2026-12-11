import { test } from "node:test";
import assert from "node:assert/strict";
import worker, { type Env } from "../src/index.ts";
import { extractJson } from "../src/coach.ts";

const coachBody = {
  player: "Tester",
  map: "Chalet",
  mode: "Bomb",
  matchType: "Ranked",
  score: "4-2",
  overall: 64,
  archetype: "Duelist",
  skills: [{ key: "aim", label: "Aim", score: 70, metrics: "HS 50%" }],
  stats: { kills: 8, deaths: 5 },
  rounds: ["R1 Attack as Ash: WON, 2K, survived"],
  moments: [
    { id: "r0-opening-death-30", round: 1, clock: "2:30", tone: "mistake", title: "Opening death", facts: ["Died first."] },
    { id: "r1-multi-kill-50", round: 2, clock: "2:10", tone: "good", title: "Double kill", facts: ["Two kills."] },
  ],
};

function mockEnv(): Env & { calls: any[] } {
  const calls: any[] = [];
  const store = new Map<string, Uint8Array>();
  return {
    calls,
    CoachAi: {
      async run(model: string, inputs: any) {
        calls.push({ model, inputs });
        const user = inputs.messages[1].content as string;
        if (user.includes('{"moments"')) {
          const ids = [...user.matchAll(/\[(r\d+-[a-z-]+-\d+)\]/g)].map((m) => m[1]);
          return { response: { moments: ids.map((id) => ({ id, explanation: `why ${id}`, advice: `do ${id}` })) } };
        }
        return { response: JSON.stringify({ summary: "Solid.", strengths: ["Aim"], focusAreas: ["Trading"], plan: [{ title: "Drill", detail: "Do it" }] }) };
      },
    },
    Reports: {
      async put(key: string, value: Uint8Array) {
        store.set(key, value);
        return {} as any;
      },
      async get(key: string) {
        const v = store.get(key);
        return v ? ({ body: new Blob([v]).stream() } as any) : null;
      },
    } as any,
  };
}

test("health", async () => {
  const res = await worker.fetch(new Request("https://x/api/health"), mockEnv());
  assert.equal(res.status, 200);
  assert.equal(((await res.json()) as any).ok, true);
});

test("coach runs moment batches then a summary", async () => {
  const env = mockEnv();
  const res = await worker.fetch(new Request("https://x/api/coach", { method: "POST", body: JSON.stringify(coachBody) }), env);
  assert.equal(res.status, 200);
  const data: any = await res.json();
  assert.equal(data.summary, "Solid.");
  assert.equal(data.moments.length, 2);
  assert.equal(data.moments[0].advice, "do r0-opening-death-30");
  assert.equal(env.calls.length, 2);
  assert.ok(env.calls[0].inputs.max_tokens >= 1000);
});

test("coach rejects garbage", async () => {
  const res = await worker.fetch(new Request("https://x/api/coach", { method: "POST", body: "{}" }), mockEnv());
  assert.equal(res.status, 400);
});

test("reports round-trip through R2", async () => {
  const env = mockEnv();
  const gz = new Uint8Array(await new Response(new Blob(['{"a":1}']).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer());
  const put = await worker.fetch(new Request("https://x/api/reports", { method: "POST", body: gz }), env);
  assert.equal(put.status, 201);
  const { id } = (await put.json()) as any;
  const get = await worker.fetch(new Request(`https://x/api/reports/${id}`), env);
  assert.equal(get.status, 200);
  const text = await new Response(get.body!.pipeThrough(new DecompressionStream("gzip"))).text();
  assert.equal(text, '{"a":1}');
  const missing = await worker.fetch(new Request("https://x/api/reports/zzzzzzzzzzzz"), env);
  assert.equal(missing.status, 404);
});

test("extractJson handles text answers", () => {
  assert.deepEqual(extractJson({ response: 'Sure! ```json\n{"a": 2}\n```' }), { a: 2 });
  assert.equal(extractJson({ response: "nope" }), null);
});
