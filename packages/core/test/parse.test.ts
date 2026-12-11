import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { analyzeMatch, buildMatch, parseRound } from "../src/index.ts";
import { TimeMap } from "../src/rec/movement.ts";
import { zstdFrameLength } from "../src/rec/decompress.ts";

const samplesDir = join(import.meta.dirname, "../../../samples");
const samples = existsSync(samplesDir) ? readdirSync(samplesDir).filter((f) => f.endsWith(".rec")) : [];

test("TimeMap interpolates and stays monotone", () => {
  const tm = new TimeMap([
    [0, -45],
    [100, 0],
    [200, 50],
    [150, 60], // violates monotonicity, dropped
    [300, 100],
  ]);
  assert.equal(tm.at(100), 0);
  assert.equal(tm.at(150), 60);
  assert.equal(tm.at(225), 80);
});

test("zstdFrameLength walks a raw block frame", () => {
  // magic, FHD (single segment, 1-byte FCS), FCS=3, block header: last=1, raw, size=3, payload
  const frame = new Uint8Array([0x28, 0xb5, 0x2f, 0xfd, 0x20, 0x03, 0x19, 0x00, 0x00, 1, 2, 3, 0xaa]);
  assert.equal(zstdFrameLength(frame, 0), 12);
});

for (const file of samples) {
  const expectedPath = join(samplesDir, `${file}.json`);
  test(`parses ${file} like r6-dissect`, { skip: !existsSync(expectedPath) }, () => {
    const round = parseRound(new Uint8Array(readFileSync(join(samplesDir, file))), file);
    const expected = JSON.parse(readFileSync(expectedPath, "utf8"));
    assert.equal(round.map.replace(/\s/g, "").toLowerCase(), expected.header.map.name.toLowerCase().replace(/y\d+$/, ""));
    const kills = round.feedback.filter((f) => f.type === "Kill").map((f) => `${f.username}>${f.target}`);
    const expectedKills = expected.matchFeedback.filter((f: any) => f.type.name === "Kill").map((f: any) => `${f.username}>${f.target}`);
    assert.deepEqual(kills.sort(), expectedKills.sort());
    assert.equal(round.players.length, expected.header.players.length);
    const winner = round.teams.findIndex((t) => t.won);
    const expectedWinner = expected.header.teams.findIndex((t: any) => t.won);
    assert.equal(winner, expectedWinner);
    assert.ok(round.duration > 0 && round.duration <= 240, `duration ${round.duration}`);
    assert.ok(round.tracks.length >= 8, `tracks ${round.tracks.length}`);
    for (const k of round.feedback.filter((f) => f.type === "Kill")) assert.ok(k.t >= 0 && k.t <= round.duration + 1);
  });
}

test("analysis produces scores and moments", { skip: samples.length === 0 }, () => {
  const round = parseRound(new Uint8Array(readFileSync(join(samplesDir, samples[0]))), samples[0]);
  for (const p of round.players) {
    const report = analyzeMatch(buildMatch([round]), { focus: p.username });
    assert.equal(report.focus.username, p.username);
    assert.equal(report.skills.length, 6);
    for (const s of report.skills) assert.ok(s.score >= 0 && s.score <= 100);
    assert.ok(report.overall >= 0 && report.overall <= 100);
  }
});
