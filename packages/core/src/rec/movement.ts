/**
 * Player movement reconstruction.
 *
 * Findings from reverse engineering the Dissect stream (Y8S1 – Y9S1):
 *  - The decompressed stream holds a replication section (entity state) followed by
 *    a UI/event section (round clock, kill feed). The two are not interleaved.
 *  - Entity updates are tagged with the marker `60 73 85 FE`. The 4 bytes at
 *    marker-10 identify the entity; the 2 bytes after the marker are a field mask.
 *  - Operator pawns are created with mask FC xx and updated with D4/94 xx. Their
 *    payload is: position (3×f32, metres, z-up), 4 zero bytes, rotation quaternion
 *    (4×f32, yaw only).
 *  - Drones use F8/D0/90 masks; thrown gadgets use 80 xx.
 *
 * The replication section has no clock, so packets are aligned to the round timeline
 * with anchors: the attackers' simultaneous spawn (= action phase start), the last
 * update of each eliminated player's pawn (= their death time), and the end of the
 * section (= round end).
 */
import type { PlayerTrack, TrackSample } from "../types.ts";
import { scanPatterns } from "./bytes.ts";

export interface PawnPacket {
  at: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface Pawn {
  entity: number;
  packets: PawnPacket[];
  first: number;
  last: number;
}

const MARKER = [0x60, 0x73, 0x85, 0xfe];

export function extractPawns(data: Uint8Array, limit = data.length): Pawn[] {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const matches = scanPatterns(data, [MARKER], 14, limit);
  const byEntity = new Map<number, { pawnVotes: number; packets: PawnPacket[] }>();
  for (const m of matches) {
    const p = m.end;
    if (p + 34 > data.length) break;
    const mask = data[p];
    const isPawnMask = mask === 0xfc || mask === 0xd4 || mask === 0x94 || mask === 0xf4;
    if (!isPawnMask) continue;
    const x = dv.getFloat32(p + 2, true);
    const y = dv.getFloat32(p + 6, true);
    const z = dv.getFloat32(p + 10, true);
    if (!(Math.abs(x) < 400 && Math.abs(y) < 400 && Math.abs(z) < 80)) continue;
    if (x === 0 && y === 0 && z === 0) continue;
    if (dv.getUint32(p + 14, true) !== 0) continue;
    const qx = dv.getFloat32(p + 18, true);
    const qy = dv.getFloat32(p + 22, true);
    const qz = dv.getFloat32(p + 26, true);
    const qw = dv.getFloat32(p + 30, true);
    const norm = qx * qx + qy * qy + qz * qz + qw * qw;
    if (!(Math.abs(norm - 1) < 0.03)) continue;
    if (Math.abs(qx) > 0.05 || Math.abs(qy) > 0.05) continue; // pawns only yaw
    const entity = dv.getUint32(p - 14, true);
    let e = byEntity.get(entity);
    if (!e) byEntity.set(entity, (e = { pawnVotes: 0, packets: [] }));
    if (mask === 0xfc) e.pawnVotes += 10;
    e.pawnVotes++;
    // Pawn forward axis is +Y: heading (angle from +X, counter-clockwise) = rotation + 90°.
    let yaw = 2 * Math.atan2(qz, qw) + Math.PI / 2;
    if (yaw > Math.PI) yaw -= 2 * Math.PI;
    e.packets.push({ at: p, x, y, z, yaw });
  }
  const pawns: Pawn[] = [];
  for (const [entity, e] of byEntity) {
    if (e.packets.length < 25) continue;
    pawns.push({ entity, packets: e.packets, first: e.packets[0].at, last: e.packets[e.packets.length - 1].at });
  }
  // Keep the most active entities; a round has at most 10 operators (+ reconnect duplicates).
  pawns.sort((a, b) => b.packets.length - a.packets.length);
  return pawns.slice(0, 14);
}

/**
 * Newer builds (seen in Y11S1 pro league replays) use field-selector masks: byte 0 is a group
 * (pawn updates have the high bit set), byte 1 selects fields — 0x01 = position (3×f32 at +2),
 * 0x02 = rotation quaternion (after the position and 4 zero bytes, or at +2 when no position is
 * sent). Pawns are created with mask `FC 1F` in the old layout, and the entity id sits 16 bytes
 * before the end of the marker (14 in older builds). Returns null when the stream does not look
 * like this format. Packet `at` values are byte offsets, as with extractPawns.
 */
export function extractPawnsFieldMask(data: Uint8Array, limit = data.length): Pawn[] | null {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const matches = scanPatterns(data, [MARKER], 16, limit);
  const readQuat = (o: number) => {
    if (o + 16 > data.length) return undefined;
    const qx = dv.getFloat32(o, true);
    const qy = dv.getFloat32(o + 4, true);
    const qz = dv.getFloat32(o + 8, true);
    const qw = dv.getFloat32(o + 12, true);
    const norm = qx * qx + qy * qy + qz * qz + qw * qw;
    if (!(Math.abs(norm - 1) < 0.03) || Math.abs(qx) > 0.05 || Math.abs(qy) > 0.05) return undefined;
    let yaw = 2 * Math.atan2(qz, qw) + Math.PI / 2;
    if (yaw > Math.PI) yaw -= 2 * Math.PI;
    return yaw;
  };
  const readPos = (o: number) => {
    if (o + 12 > data.length) return undefined;
    const x = dv.getFloat32(o, true);
    const y = dv.getFloat32(o + 4, true);
    const z = dv.getFloat32(o + 8, true);
    if (!(Math.abs(x) < 400 && Math.abs(y) < 400 && Math.abs(z) < 80)) return undefined;
    if (x === 0 && y === 0 && z === 0) return undefined;
    return { x, y, z };
  };

  // Pass 1: pawn creations.
  const created = new Map<number, number>();
  for (const m of matches) {
    const p = m.end;
    if (data[p] !== 0xfc || data[p + 1] !== 0x1f) continue;
    if (dv.getUint32(p - 12, true) !== 0) continue;
    if (!readPos(p + 2) || p + 34 > data.length || dv.getUint32(p + 14, true) !== 0) continue;
    if (readQuat(p + 18) === undefined) continue;
    const id = dv.getUint32(p - 16, true);
    if (!created.has(id)) created.set(id, p);
  }
  if (created.size < 2 || created.size > 24) return null;

  // Pass 2: updates of those entities.
  const byEntity = new Map<number, PawnPacket[]>();
  for (const m of matches) {
    const p = m.end;
    if (p + 18 > data.length) break;
    const entity = dv.getUint32(p - 16, true);
    const born = created.get(entity);
    if (born === undefined || p < born) continue;
    const m0 = data[p];
    const m1 = data[p + 1];
    if (!(m0 & 0x80)) continue;
    let list = byEntity.get(entity);
    const prev = list?.[list.length - 1];
    let pos: { x: number; y: number; z: number } | undefined;
    let yaw: number | undefined;
    if (m0 === 0xfc || (m1 & 0x03) === 0x03) {
      pos = readPos(p + 2);
      if (pos && p + 34 <= data.length && dv.getUint32(p + 14, true) === 0) yaw = readQuat(p + 18);
    } else if (m1 & 0x01) {
      pos = readPos(p + 2);
    } else if (m1 & 0x02) {
      yaw = readQuat(p + 2);
    }
    if (!pos && (yaw === undefined || !prev)) continue;
    // Single-packet glitches far away from the last position.
    if (pos && prev && Math.hypot(pos.x - prev.x, pos.y - prev.y) > 30) continue;
    const base = pos ?? prev!;
    if (!list) byEntity.set(entity, (list = []));
    list.push({ at: p, x: base.x, y: base.y, z: base.z, yaw: yaw ?? prev?.yaw ?? 0 });
  }
  const pawns: Pawn[] = [];
  for (const [entity, packets] of byEntity) {
    if (packets.length < 25) continue;
    pawns.push({ entity, packets, first: packets[0].at, last: packets[packets.length - 1].at });
  }
  pawns.sort((a, b) => b.packets.length - a.packets.length);
  return pawns.length >= 2 ? pawns.slice(0, 14) : null;
}

/**
 * Newer builds also bind player ids to their pawn entity: the player's 8-byte id is
 * followed by a short header and the pawn's entity id (`21 02 FF <pawn>`, `39 02 xx 00 FF <pawn>`
 * or `39 0A xx 00 FF <8 bytes> <pawn>`). Returns player id → pawn entity, by majority vote.
 */
export function findPawnBindings(data: Uint8Array, playerIds: bigint[], pawnIds: number[]): Map<bigint, number> {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const pawnSet = new Set(pawnIds);
  const out = new Map<bigint, number>();
  for (const pid of playerIds) {
    if (pid === 0n) continue;
    const pat = new Uint8Array(8);
    new DataView(pat.buffer).setBigUint64(0, pid, true);
    if (pat.filter((b) => b === 0).length > 3) continue; // too weak a pattern
    const votes = new Map<number, number>();
    for (const h of scanPatterns(data, [Array.from(pat)])) {
      const o = h.end;
      if (o + 21 > data.length) continue;
      const cands: number[] = [];
      if (data[o] === 0x21 && data[o + 1] === 0x02 && data[o + 2] === 0xff) cands.push(o + 3);
      if (data[o] === 0x39 && data[o + 3] === 0x00 && data[o + 4] === 0xff) {
        if (data[o + 1] === 0x02) cands.push(o + 5);
        if (data[o + 1] === 0x0a) cands.push(o + 13);
      }
      for (const c of cands) {
        const v = dv.getUint32(c, true);
        if (pawnSet.has(v)) votes.set(v, (votes.get(v) ?? 0) + 1);
      }
    }
    let best: number | undefined;
    let bestN = 0;
    for (const [v, n] of votes) if (n > bestN) [best, bestN] = [v, n];
    if (best !== undefined) out.set(pid, best);
  }
  // One pawn per player: drop contested bindings.
  const count = new Map<number, number>();
  for (const v of out.values()) count.set(v, (count.get(v) ?? 0) + 1);
  for (const [k, v] of out) if (count.get(v)! > 1) out.delete(k);
  return out;
}

const CREATE_MARKER = [0x62, 0x73, 0x85, 0xfe];

/**
 * Static map objects. The stream starts with one creation packet per replicated map actor
 * (destructible wall panels, doors, windows, hatches, props): marker `62 73 85 FE`, entity id,
 * position (3×f32) at +16 and a rotation quaternion at +28. They carry no class info, but
 * they trace the building's walls floor by floor, which is enough to draw a floor plan.
 * Returns flat [x, y, z, yaw, tilted] tuples (yaw in radians, tilted = 1 when not upright).
 */
export function extractMapObjects(data: Uint8Array, limit?: number): number[] {
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  // Old builds: 8-byte id + 8 zero bytes, position at +16. Newer builds drop 4 of the zero
  // bytes (position at +12) and spread creations through the whole interleaved stream.
  const head = scanPatterns(data, [CREATE_MARKER], 0, Math.min(data.length, 8_000_000)).slice(0, 200);
  const zeroAt12 = head.filter((m) => m.end + 16 <= data.length && dv.getUint32(m.end + 12, true) === 0).length;
  const legacy = head.length === 0 || zeroAt12 / head.length > 0.8;
  const posAt = legacy ? 16 : 12;
  const stop = limit ?? (legacy ? Math.min(data.length, 8_000_000) : data.length);
  const out: number[] = [];
  const seen = new Set<string>();
  for (const m of scanPatterns(data, [CREATE_MARKER], 0, stop)) {
    const p = m.end + posAt;
    if (p + 28 > data.length) break;
    const x = dv.getFloat32(p, true);
    const y = dv.getFloat32(p + 4, true);
    const z = dv.getFloat32(p + 8, true);
    if (!(Math.abs(x) < 500 && Math.abs(y) < 500 && Math.abs(z) < 100)) continue;
    if (x === 0 && y === 0 && z === 0) continue;
    const qx = dv.getFloat32(p + 12, true);
    const qy = dv.getFloat32(p + 16, true);
    const qz = dv.getFloat32(p + 20, true);
    const qw = dv.getFloat32(p + 24, true);
    if (!(Math.abs(qx * qx + qy * qy + qz * qz + qw * qw - 1) < 0.03)) continue;
    const key = `${x.toFixed(2)},${y.toFixed(2)},${z.toFixed(2)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const tilted = Math.abs(qx) > 0.03 || Math.abs(qy) > 0.03 ? 1 : 0;
    const yaw = 2 * Math.atan2(qz, qw);
    out.push(round2(x), round2(y), round2(z), Math.round(yaw * 1000) / 1000, tilted);
  }
  return out;
}


/** Offset → seconds mapping through monotonic anchors (piecewise linear). */
export class TimeMap {
  private pts: [number, number][];
  constructor(anchors: [number, number][]) {
    const sorted = [...anchors].sort((a, b) => a[0] - b[0]);
    const pts: [number, number][] = [];
    for (const a of sorted) {
      const prev = pts[pts.length - 1];
      if (prev && (a[0] <= prev[0] || a[1] <= prev[1])) continue; // keep strictly monotone
      pts.push(a);
    }
    this.pts = pts;
  }
  at(offset: number): number {
    const p = this.pts;
    if (p.length === 0) return 0;
    if (p.length === 1) return p[0][1];
    let i = 0;
    while (i < p.length - 2 && offset > p[i + 1][0]) i++;
    const [o0, t0] = p[i];
    const [o1, t1] = p[i + 1];
    return t0 + ((offset - o0) / (o1 - o0)) * (t1 - t0);
  }
}

export interface TrackPlayer {
  username: string;
  teamIndex: 0 | 1;
  role: "Attack" | "Defense";
}

export interface TrackDeath {
  username: string;
  killer?: string;
  t: number;
}

function dist(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) {
  return Math.hypot(a.x - b.x, a.y - b.y, (a.z - b.z) * 1.5);
}

function permutations<T>(arr: T[]): T[][] {
  if (arr.length <= 1) return [arr];
  const out: T[][] = [];
  arr.forEach((v, i) => {
    for (const rest of permutations([...arr.slice(0, i), ...arr.slice(i + 1)])) out.push([v, ...rest]);
  });
  return out;
}

/**
 * Turn pawns into per-player tracks on the round timeline.
 * @param roundEnd seconds after action start at which the round ended
 */
export function buildTracks(
  pawns: Pawn[],
  players: TrackPlayer[],
  deaths: TrackDeath[],
  roundEnd: number,
  prepDuration = 45,
  /** pawns already known to belong to a player (username → pawn) */
  bound: Map<string, Pawn> = new Map(),
): { tracks: PlayerTrack[]; quality: "none" | "inferred" | "identified" } {
  if (pawns.length < 2 || players.length === 0) return { tracks: [], quality: "none" };

  // 1. Attackers spawn together when the action phase starts: find the densest burst of first appearances.
  const firsts = pawns.map((p) => p.first).sort((a, b) => a - b);
  const span = Math.max(1, Math.max(...pawns.map((p) => p.last)) - firsts[0]);
  const win = span * 0.01;
  let burstStart = firsts[0];
  let bestCount = 0;
  // The prep phase (defenders + drones only) comes first, so the spawn burst is never at the very start.
  const minBurst = firsts[0] + span * 0.08;
  for (let i = 0; i < firsts.length; i++) {
    if (firsts[i] < minBurst) continue;
    let n = 0;
    for (let j = i; j < firsts.length && firsts[j] - firsts[i] <= win; j++) n++;
    if (n > bestCount) {
      bestCount = n;
      burstStart = firsts[i];
    }
  }
  const actionStart = bestCount >= 2 ? burstStart : firsts[0];
  const streamStart = Math.min(...pawns.map((p) => p.first));
  const streamEnd = Math.max(...pawns.map((p) => p.last));

  const boundEntities = new Set([...bound.values()].map((p) => p.entity));
  const attackers = players.filter((p) => p.role === "Attack" && !bound.has(p.username));
  const defenders = players.filter((p) => p.role === "Defense" && !bound.has(p.username));
  const free = pawns.filter((p) => !boundEntities.has(p.entity));

  // 2. Split pawns by team: burst members are attackers; earlier ones are defenders.
  const isBurst = (p: Pawn) => p.first >= actionStart && p.first <= actionStart + win;
  let atkPawns = free.filter(isBurst);
  let defPawns = free.filter((p) => !isBurst(p));
  // Defenders are inside the building from the start; prefer the longest-lived early pawns.
  defPawns.sort((a, b) => a.first - b.first || b.packets.length - a.packets.length);
  if (atkPawns.length > attackers.length) {
    atkPawns.sort((a, b) => b.packets.length - a.packets.length);
    defPawns.push(...atkPawns.splice(attackers.length));
  }
  defPawns = defPawns.slice(0, Math.max(defenders.length, 0));
  atkPawns = atkPawns.slice(0, attackers.length);

  // 3. Assign eliminated players: in each team, the k earliest-ending pawns, in death order.
  const assignment = new Map<string, Pawn>(bound);
  const assignTeam = (teamPlayers: TrackPlayer[], teamPawns: Pawn[]) => {
    const names = new Set(teamPlayers.map((p) => p.username));
    const victims = deaths.filter((d) => names.has(d.username)).sort((a, b) => a.t - b.t);
    const byEnd = [...teamPawns].sort((a, b) => a.last - b.last);
    victims.forEach((v, i) => {
      if (byEnd[i]) assignment.set(v.username, byEnd[i]);
    });
    return { rest: byEnd.slice(victims.length), survivors: teamPlayers.filter((p) => !victims.some((v) => v.username === p.username)) };
  };
  const atk = assignTeam(attackers, atkPawns);
  const def = assignTeam(defenders, defPawns);

  // 4. Time map from anchors.
  const anchors: [number, number][] = [
    [streamStart, -prepDuration],
    [actionStart, 0],
  ];
  for (const d of deaths) {
    const pawn = assignment.get(d.username);
    if (pawn && d.t > 0) anchors.push([pawn.last, d.t]);
  }
  anchors.push([streamEnd, Math.max(roundEnd, ...deaths.map((d) => d.t + 0.5))]);
  const tm = new TimeMap(anchors);

  const positionAt = (pawn: Pawn, t: number) => {
    let best = pawn.packets[0];
    for (const pk of pawn.packets) {
      if (tm.at(pk.at) > t) break;
      best = pk;
    }
    return best;
  };

  // 5. Survivors: choose the permutation that keeps their kills at plausible ranges.
  const resolveSurvivors = (survivors: TrackPlayer[], rest: Pawn[]) => {
    if (survivors.length === 0 || rest.length === 0) return;
    const n = Math.min(survivors.length, rest.length);
    const kills = deaths.filter((d) => survivors.some((s) => s.username === d.killer));
    let best: Pawn[] = rest.slice(0, n);
    let bestScore = Infinity;
    for (const perm of permutations(rest).slice(0, 720)) {
      let score = 0;
      for (const k of kills) {
        const si = survivors.findIndex((s) => s.username === k.killer);
        const kp = perm[si];
        const vp = assignment.get(k.username);
        if (!kp || !vp) continue;
        score += dist(positionAt(kp, k.t), positionAt(vp, k.t));
      }
      if (score < bestScore) {
        bestScore = score;
        best = perm;
      }
    }
    survivors.slice(0, n).forEach((s, i) => best[i] && assignment.set(s.username, best[i]));
  };
  resolveSurvivors(atk.survivors, atk.rest);
  resolveSurvivors(def.survivors, def.rest);

  // 6. Resample each track at 4 Hz.
  const tracks: PlayerTrack[] = [];
  for (const [username, pawn] of assignment) {
    const samples: TrackSample[] = [];
    let nextT = -Infinity;
    const death = deaths.find((d) => d.username === username);
    for (const pk of pawn.packets) {
      const t = tm.at(pk.at);
      if (death && t > death.t + 0.25) break;
      if (t < nextT) continue;
      samples.push({ t: Math.round(t * 100) / 100, x: round2(pk.x), y: round2(pk.y), z: round2(pk.z), yaw: round2(pk.yaw) });
      nextT = t + 0.25;
    }
    if (samples.length > 0) tracks.push({ username, samples });
  }
  const identified = players.every((p) => bound.has(p.username));
  return { tracks, quality: tracks.length === 0 ? "none" : identified ? "identified" : "inferred" };
}

function round2(v: number) {
  return Math.round(v * 100) / 100;
}
