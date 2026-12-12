import type { FeedbackEvent, MatchData, ReplayPlayer, RoundData } from "../types.ts";
import { buildTracks, extractMapObjects, extractPawns, extractPawnsFieldMask, findPawnBindings, type Pawn } from "./movement.ts";
import { operatorName, parseRec, type RawRound } from "./parse.ts";

interface ClockModel {
  /** seconds since action start for a byte offset in the event stream */
  tAt(offset: number): number;
  roundEnd: number;
  prepDuration: number;
}

/**
 * The event stream carries the displayed round clock (counting down) once per second:
 * prep phase (45→0), action phase (180→…), a 0 marker at round end, then a short post-round timer.
 */
export function buildClock(raw: RawRound): ClockModel {
  const ticks = raw.clock.filter((c, i) => i > 0 || c.secs !== 0);
  if (ticks.length === 0) {
    return { tAt: () => 0, roundEnd: 180, prepDuration: 45 };
  }
  // Elapsed seconds per reading. A drop to 0 from >1 is the round-end marker (no time passes).
  const elapsed: number[] = [];
  let e = 0;
  for (let i = 0; i < ticks.length; i++) {
    const prev = ticks[i - 1]?.secs;
    const cur = ticks[i].secs;
    if (i > 0 && !(cur === 0 && prev > 1)) e += 1;
    elapsed.push(e);
  }
  // Phase starts are increases of the displayed clock; the action phase has the largest start value.
  let actionIdx = 0;
  for (let i = 0; i < ticks.length; i++) {
    const isPhaseStart = i === 0 || ticks[i].secs > ticks[i - 1].secs;
    if (isPhaseStart && ticks[i].secs > ticks[actionIdx].secs) actionIdx = i;
  }
  let endIdx = ticks.length - 1;
  for (let i = actionIdx + 1; i < ticks.length; i++) {
    if (ticks[i].secs > ticks[i - 1].secs) {
      endIdx = i - 1;
      if (ticks[endIdx].secs === 0 && endIdx > actionIdx && ticks[endIdx - 1].secs > 1) endIdx--;
      break;
    }
  }
  const ref = elapsed[actionIdx] - 1; // first action reading is 1s after the start
  const prepDuration = actionIdx > 0 ? Math.max(5, elapsed[actionIdx] - elapsed[0]) : 45;
  const roundEnd = Math.max(1, elapsed[endIdx] - ref);
  const lastTick = (offset: number) => {
    // binary search last tick with at <= offset
    let lo = 0;
    let hi = ticks.length - 1;
    let idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (ticks[mid].at <= offset) {
        idx = mid;
        lo = mid + 1;
      } else hi = mid - 1;
    }
    return idx;
  };
  const tAt = (offset: number) => {
    const idx = lastTick(offset);
    if (idx < 0) return -prepDuration;
    return elapsed[idx] - ref;
  };
  return { tAt, roundEnd, prepDuration };
}

const fmtClock = (secs: number) => `${Math.floor(secs / 60)}:${String(Math.max(0, Math.floor(secs % 60))).padStart(2, "0")}`;

export function parseRound(bytes: Uint8Array, file = "round.rec", opts: { movement?: boolean } = {}): RoundData {
  const raw = parseRec(bytes, { movement: false });
  const clock = buildClock(raw);

  const recording = raw.players.find((p) => p.id === raw.recordingPlayerId && p.id !== 0n) ??
    raw.players.find((p) => /[1-9a-f]/i.test(p.profileId) && p.profileId === raw.recordingProfileId);

  // LAN / local builds (pro league) store an all-zero profile id for everyone: key by name then.
  const validProfile = (id: string) => !!id && /[1-9a-f]/i.test(id) && raw.players.filter((q) => q.profileId === id).length === 1;
  const players: ReplayPlayer[] = raw.players.map((p) => {
    const op = operatorName(p.operatorId);
    const teamRole = raw.teams[p.teamIndex].role;
    return {
      key: validProfile(p.profileId) ? p.profileId : p.username,
      username: p.username,
      profileId: validProfile(p.profileId) ? p.profileId : undefined,
      teamIndex: p.teamIndex,
      operator: op,
      role: teamRole ?? "Recruit",
      spawn: p.spawn || undefined,
    };
  });

  const feedback: FeedbackEvent[] = raw.feedback.map(({ _offset, ...f }) => {
    const t = clock.tAt(_offset);
    return { ...f, t, clock: f.clock };
  });
  feedback.sort((a, b) => a.t - b.t);

  let tracks: RoundData["tracks"] = [];
  let trackQuality: RoundData["trackQuality"] = "none";
  let mapObjects: number[] | undefined;
  if (opts.movement !== false) {
    try {
      mapObjects = extractMapObjects(raw.data!);
      if (mapObjects.length === 0) mapObjects = undefined;
    } catch {
      mapObjects = undefined;
    }
    try {
      const data = raw.data!;
      const deaths = feedback
        .filter((f) => f.type === "Kill" || f.type === "Death")
        .map((f) => ({
          username: (f.type === "Kill" ? f.target : f.username) ?? "",
          killer: f.type === "Kill" ? f.username : undefined,
          t: f.t,
        }))
        .filter((d) => d.username);
      const trackPlayers = players
        .filter((p) => p.role === "Attack" || p.role === "Defense")
        .map((p) => ({
          username: p.username,
          teamIndex: p.teamIndex,
          role: p.role as "Attack" | "Defense",
        }));
      // The replication section precedes the event stream's clock. Newer builds emit one stray
      // clock reading at the very start, so use the first reading of the dense clock run.
      const ticks = raw.clock.filter((c) => c.secs > 0);
      const mainClock = ticks.find((c, i) => ticks[i + 1] && ticks[i + 1].at - c.at < 1_000_000)?.at ?? data.length;
      const limit = Math.min(data.length, mainClock);
      let pawns = extractPawns(data, limit);
      const bound = new Map<string, Pawn>();
      if (pawns.length < 2) {
        pawns = extractPawnsFieldMask(data, limit) ?? [];
        const byEntity = new Map(pawns.map((p) => [p.entity, p]));
        const bindings = findPawnBindings(data, raw.players.map((p) => p.id), pawns.map((p) => p.entity));
        for (const p of raw.players) {
          const pawn = byEntity.get(bindings.get(p.id) ?? -1);
          if (pawn && trackPlayers.some((t) => t.username === p.username)) bound.set(p.username, pawn);
        }
      }
      const built = buildTracks(pawns, trackPlayers, deaths, clock.roundEnd, clock.prepDuration, bound);
      tracks = built.tracks;
      trackQuality = built.quality;
    } catch {
      tracks = [];
    }
  }

  raw.data = undefined;
  const recordingPlayer = recording?.username;
  return {
    file,
    matchId: raw.matchId,
    gameVersion: raw.gameVersion,
    codeVersion: raw.codeVersion,
    timestamp: raw.timestamp,
    matchType: raw.matchType,
    gameMode: raw.gameMode,
    map: raw.map,
    site: raw.site || undefined,
    roundNumber: raw.roundNumber,
    overtimeRoundNumber: raw.overtimeRoundNumber,
    roundsPerMatch: raw.roundsPerMatch,
    recordingPlayer,
    teams: raw.teams,
    players,
    feedback,
    duration: clock.roundEnd,
    tracks,
    trackQuality,
    mapObjects,
  };
}

/** Combine rounds (one .rec per round) into a match. */
export function buildMatch(rounds: RoundData[]): MatchData {
  const sorted = [...rounds].sort((a, b) => a.roundNumber - b.roundNumber || a.file.localeCompare(b.file));
  const first = sorted[0];
  const players = new Map<string, { key: string; username: string; teamIndex: 0 | 1 }>();
  for (const r of sorted) {
    for (const p of r.players) {
      const prev = players.get(p.key);
      // keep latest username (names can change between rounds only for nameless accounts)
      players.set(p.key, { key: p.key, username: p.username, teamIndex: prev?.teamIndex ?? p.teamIndex });
    }
  }
  // Map objects repeat in every round of a map (older builds send the whole set each round,
  // newer ones a varying subset): keep one deduplicated union on the match.
  let mapObjects: number[] | undefined;
  const seenObj = new Set<string>();
  for (const r of sorted) {
    const o = r.mapObjects;
    if (!o) continue;
    mapObjects ??= [];
    for (let i = 0; i + 4 < o.length; i += 5) {
      const key = `${Math.round(o[i] * 10)},${Math.round(o[i + 1] * 10)},${Math.round(o[i + 2] * 10)}`;
      if (seenObj.has(key)) continue;
      seenObj.add(key);
      mapObjects.push(o[i], o[i + 1], o[i + 2], o[i + 3], o[i + 4]);
    }
  }
  return {
    mapObjects,
    matchId: first?.matchId ?? "",
    map: first?.map ?? "Unknown",
    gameMode: first?.gameMode ?? "Bomb",
    matchType: first?.matchType ?? "Match",
    gameVersion: first?.gameVersion ?? "",
    timestamp: first?.timestamp ?? "",
    recordingPlayer: first?.recordingPlayer,
    teamNames: [first?.teams[0].name ?? "Team A", first?.teams[1].name ?? "Team B"],
    rounds: sorted.map(({ mapObjects: _drop, ...r }) => r),
    players: [...players.values()],
  };
}

export { fmtClock };
