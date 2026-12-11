/**
 * Builds public/demo.json.gz from a sample replay (see scripts/fetch-samples.sh).
 * Player names are replaced with callsigns.
 *   npm run demo -w @r6coach/web -- ../../samples/custom_1.rec
 * The recording player is the focus unless DEMO_FOCUS names another username.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { analyzeMatch, buildMatch, parseRound, type RoundData } from "../../core/src/index.ts";

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("usage: make-demo <file.rec> [...]");
  process.exit(1);
}
const CALLSIGNS = ["Kestrel", "Onyx", "Vanta", "Mako", "Rook-7", "Halcyon", "Brisk", "Tundra", "Ember", "Quill", "Sable", "Wraith"];
const rounds: RoundData[] = files.map((f) => parseRound(new Uint8Array(readFileSync(f)), f.split("/").pop()!));
const names = new Map<string, string>();
const rec = process.env.DEMO_FOCUS || rounds[0].recordingPlayer;
if (rec) names.set(rec, CALLSIGNS[0]);
for (const r of rounds) for (const p of r.players) if (!names.has(p.username)) names.set(p.username, CALLSIGNS[names.size % CALLSIGNS.length]);
const n = (u?: string) => (u ? (names.get(u) ?? u) : u);
const anon: RoundData[] = rounds.map((r) => ({
  ...r,
  file: `round-${r.roundNumber + 1}.rec`,
  matchId: "demo-match",
  recordingPlayer: n(r.recordingPlayer),
  teams: [
    { ...r.teams[0], name: "ALPHA" },
    { ...r.teams[1], name: "BRAVO" },
  ],
  players: r.players.map((p) => ({ ...p, username: n(p.username)!, key: n(p.username)!, profileId: undefined })),
  feedback: r.feedback.map((f) => ({ ...f, username: n(f.username), target: n(f.target) })),
  tracks: r.tracks.map((t) => ({ ...t, username: n(t.username)! })),
}));
const match = buildMatch(anon);
const report = analyzeMatch(match, { focus: CALLSIGNS[0] });
const json = JSON.stringify({ v: 1, report, match });
writeFileSync(new URL("../public/demo.json.gz", import.meta.url), gzipSync(json, { level: 9 }));
console.log(`demo written: ${(json.length / 1024).toFixed(0)} KB raw, focus ${report.focus.username}, ${report.moments.length} moments`);
