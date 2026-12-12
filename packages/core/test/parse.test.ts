import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { analyzeMatch, buildFloorPlan, buildMatch, detectFloors, parseRound, wallSegments } from "../src/index.ts";
import { TimeMap, extractPawns, extractPawnsFieldMask, findPawnBindings } from "../src/rec/movement.ts";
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

test("reads pawns and player bindings in the Y11 field-mask layout", () => {
  const out: number[] = new Array(32).fill(0);
  const u32 = (v: number) => {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setUint32(0, v, true);
    out.push(...b);
  };
  const f32 = (...vs: number[]) => {
    for (const v of vs) {
      const b = new Uint8Array(4);
      new DataView(b.buffer).setFloat32(0, v, true);
      out.push(...b);
    }
  };
  const header = (id: number) => {
    u32(id);
    out.push(0, 0, 0, 0, 0x12, 0x34, 0, 0, 0x60, 0x73, 0x85, 0xfe);
  };
  const pawns = [0xf026a53d, 0xf026806a];
  pawns.forEach((id, k) => {
    header(id);
    out.push(0xfc, 0x1f);
    f32(k * 10, 5, 0.1);
    out.push(0, 0, 0, 0);
    f32(0, 0, 0, 1);
  });
  for (let i = 0; i < 40; i++)
    pawns.forEach((id, k) => {
      header(id);
      if (i % 3 === 2) {
        out.push(0xb8, 0x02); // rotation only
        f32(0, 0, Math.sin(0.4), Math.cos(0.4));
      } else {
        out.push(0xb0, i % 3 === 0 ? 0x03 : 0x01);
        f32(k * 10 + i * 0.1, 5, 0.1);
        if (i % 3 === 0) {
          out.push(0, 0, 0, 0);
          f32(0, 0, 0, 1);
        }
      }
      out.push(0x30, 0x30, 0x30, 0x30);
    });
  // roster: player id followed by `21 02 FF <pawn>`
  const playerId = 0x446f89d3f4f16457n;
  const pid = new Uint8Array(8);
  new DataView(pid.buffer).setBigUint64(0, playerId, true);
  out.push(...pid, 0x21, 0x02, 0xff);
  u32(pawns[1]);
  out.push(...new Array(32).fill(0));
  const data = new Uint8Array(out);

  assert.equal(extractPawns(data).length, 0, "old extractor ignores the new layout");
  const found = extractPawnsFieldMask(data);
  assert.ok(found);
  assert.equal(found.length, 2);
  const second = found.find((p) => p.entity === pawns[1])!;
  assert.equal(second.packets.length, 41);
  assert.ok(Math.abs(second.packets[40].x - 13.9) < 1e-3);
  assert.ok(second.packets.some((p) => Math.abs(p.yaw - (0.8 + Math.PI / 2)) < 1e-3), "rotation-only packets update the heading");
  assert.equal(findPawnBindings(data, [playerId], pawns).get(playerId), pawns[1]);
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
