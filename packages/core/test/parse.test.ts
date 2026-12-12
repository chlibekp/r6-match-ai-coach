import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { analyzeMatch, buildFloorPlan, buildMatch, detectFloors, parseRound, wallSegments } from "../src/index.ts";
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

test("wallSegments joins collinear objects and cuts doorways where players crossed", () => {
  // five panels along y = 2, x = 0..8 (gap of 2 m between x = 4 and 6)
  const objs = [0, 1, 2, 4, 6].map((x) => [x, 2, 0, 0, 0]);
  const solid = wallSegments(objs);
  assert.equal(solid.length, 4, "one joined wall");
  assert.ok(Math.abs(solid[0] - -0.45) < 0.01 && Math.abs(solid[2] - 6.45) < 0.01);
  // a player walks through x = 3
  const cut = wallSegments(objs, [3, 0, 3, 4]);
  assert.equal(cut.length, 8, "split in two by the doorway");
});

test("detectFloors finds storeys from standing heights", () => {
  const h = [...Array(300).fill(0), ...Array(200).fill(4.4), ...Array(80).fill(-3.6), 1.5, 2.2, 3.1];
  const f = detectFloors(h, []);
  assert.deepEqual(f.map((z) => Math.round(z * 10) / 10), [-3.6, 0, 4.4]);
});

for (const file of samples) {
  test(`rebuilds a floor plan from ${file}`, () => {
    const round = parseRound(new Uint8Array(readFileSync(join(samplesDir, file))), file);
    assert.ok((round.mapObjects?.length ?? 0) / 5 > 1000, "static map objects extracted");
    const match = buildMatch([round]);
    assert.ok(match.mapObjects && !("mapObjects" in match.rounds[0]), "objects kept once per match");
    const plan = buildFloorPlan(match)!;
    assert.ok(plan.floors.length >= 2, "several floors");
    for (const f of plan.floors) {
      assert.ok(f.top > f.z);
      assert.ok(f.footprint.some((v) => v === 1), `${f.label} has a footprint`);
    }
    assert.ok(plan.floors.some((f) => f.walls.length / 4 > 40), "walls found");
  });
}
