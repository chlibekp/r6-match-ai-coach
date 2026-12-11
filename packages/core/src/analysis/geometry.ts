import type { PlayerTrack, RoundData, TrackSample } from "../types.ts";
import type { Vec3 } from "./types.ts";

export function positionAt(track: PlayerTrack | undefined, t: number): (Vec3 & { yaw: number }) | undefined {
  if (!track || track.samples.length === 0) return undefined;
  const s = track.samples;
  if (t <= s[0].t) return { ...s[0], yaw: s[0].yaw ?? 0 };
  const last = s[s.length - 1];
  if (t >= last.t) return { ...last, yaw: last.yaw ?? 0 };
  let lo = 0;
  let hi = s.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (s[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = s[lo];
  const b = s[hi];
  const k = b.t === a.t ? 0 : (t - a.t) / (b.t - a.t);
  return {
    x: a.x + (b.x - a.x) * k,
    y: a.y + (b.y - a.y) * k,
    z: a.z + (b.z - a.z) * k,
    yaw: lerpAngle(a.yaw ?? 0, b.yaw ?? 0, k),
  };
}

export function lerpAngle(a: number, b: number, k: number) {
  let d = b - a;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return a + d * k;
}

export function dist(a: Vec3, b: Vec3) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

export function dist2d(a: Vec3, b: Vec3) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Average horizontal speed (m/s) in [t0, t1]. */
export function avgSpeed(track: PlayerTrack | undefined, t0: number, t1: number): number | undefined {
  if (!track) return undefined;
  const pts = samplesIn(track.samples, t0, t1);
  if (pts.length < 2) return undefined;
  let d = 0;
  for (let i = 1; i < pts.length; i++) d += dist2d(pts[i - 1], pts[i]);
  const dt = pts[pts.length - 1].t - pts[0].t;
  return dt > 0 ? d / dt : 0;
}

export function samplesIn(samples: TrackSample[], t0: number, t1: number) {
  return samples.filter((s) => s.t >= t0 && s.t <= t1);
}

export interface MovementProfile {
  distance: number;
  aliveTime: number;
  movingTime: number;
  longestStill: { from: number; to: number; at: Vec3 } | undefined;
  floors: number;
}

/** Movement over the action phase, from 0 to the player's death / round end. */
export function movementProfile(track: PlayerTrack | undefined, end: number): MovementProfile | undefined {
  if (!track) return undefined;
  const pts = samplesIn(track.samples, 0, end);
  if (pts.length < 4) return undefined;
  let distance = 0;
  let movingTime = 0;
  let stillStart = pts[0];
  let longest: MovementProfile["longestStill"];
  const floors = new Set<number>();
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const d = dist2d(a, b);
    const dt = b.t - a.t;
    distance += d;
    if (dt > 0 && d / dt > 0.8) movingTime += dt;
    floors.add(Math.round(b.z / 3));
    if (dist2d(stillStart, b) > 1.5) {
      const dur = a.t - stillStart.t;
      if (!longest || dur > longest.to - longest.from) longest = { from: stillStart.t, to: a.t, at: { x: stillStart.x, y: stillStart.y, z: stillStart.z } };
      stillStart = b;
    }
  }
  const lastPt = pts[pts.length - 1];
  const dur = lastPt.t - stillStart.t;
  if (!longest || dur > longest.to - longest.from) longest = { from: stillStart.t, to: lastPt.t, at: { x: stillStart.x, y: stillStart.y, z: stillStart.z } };
  return {
    distance,
    aliveTime: Math.max(0, lastPt.t - pts[0].t),
    movingTime,
    longestStill: longest,
    floors: floors.size,
  };
}

/** Estimated objective location: defenders' average position when the action phase starts. */
export function estimateObjective(round: RoundData): Vec3 | undefined {
  const defenders = round.players.filter((p) => p.role === "Defense").map((p) => p.username);
  const pts = round.tracks
    .filter((t) => defenders.includes(t.username))
    .map((t) => positionAt(t, -2))
    .filter((p): p is NonNullable<typeof p> => !!p);
  if (pts.length === 0) return undefined;
  // median-ish: drop the farthest point (roamer) when we have enough samples
  const c = centroid(pts);
  const sorted = [...pts].sort((a, b) => dist(a, c) - dist(b, c));
  return centroid(sorted.slice(0, Math.max(1, Math.ceil(sorted.length * 0.6))));
}

export function centroid(pts: Vec3[]): Vec3 {
  const n = pts.length || 1;
  return {
    x: pts.reduce((s, p) => s + p.x, 0) / n,
    y: pts.reduce((s, p) => s + p.y, 0) / n,
    z: pts.reduce((s, p) => s + p.z, 0) / n,
  };
}
