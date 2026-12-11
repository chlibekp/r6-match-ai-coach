/**
 * TypeScript port of the Dissect (.rec) reader from r6-dissect
 * (https://github.com/redraskal/r6-dissect, MIT, (c) 2022 Benjamin Ryan),
 * extended with movement packet extraction.
 */
import { ByteCursor, EOFError, bytesEqual, hex, scanPatterns } from "./bytes.ts";
import { MAPS, OPERATORS } from "./constants.gen.ts";
import { InvalidReplayError, decompressFrames, decompressSingle, detectFormat } from "./decompress.ts";
import type { FeedbackEvent, FeedbackType, ReplayTeam, TeamRole, WinCondition } from "../types.ts";

export const V = {
  Y7S2: 7040830,
  Y7S4: 7338571,
  Y8S1: 7408213,
  Y8S2: 7601998,
  Y9S1: 8111697,
  Y9S1Update3: 8211379,
  Y9S3: 8506016,
  Y9S4: 8673114,
} as const;

const MATCH_TYPES: Record<number, string> = {
  1: "Quick Match",
  2: "Ranked",
  3: "Custom (local)",
  4: "Custom",
  8: "Standard",
  9: "Unranked",
};
const GAME_MODES: Record<number, string> = {
  327933806: "Bomb",
  1983085217: "Secure Area",
  2838806006: "Hostage",
  400168582901: "Bomb",
};

export interface RawPlayer {
  id: bigint;
  profileId: string;
  username: string;
  teamIndex: 0 | 1;
  operatorId: number;
  spawn: string;
  dissectId?: Uint8Array;
  uiId?: bigint;
}

export interface RawMovement {
  /** byte offset in decompressed stream (for ordering) */
  at: number;
  /** clock tick index at time of packet */
  tick: number;
  x: number;
  y: number;
  z: number;
  /** raw bytes preceding the packet marker (used to attribute the packet to an entity) */
  entity: number;
  kind: number;
  extra?: number[];
}

export interface RawRound {
  props: Record<string, string>;
  codeVersion: number;
  gameVersion: string;
  timestamp: string;
  matchType: string;
  gameMode: string;
  map: string;
  site: string;
  matchId: string;
  roundNumber: number;
  overtimeRoundNumber: number;
  roundsPerMatch: number;
  recordingPlayerId: bigint;
  recordingProfileId: string;
  teams: [ReplayTeam, ReplayTeam];
  players: RawPlayer[];
  feedback: (FeedbackEvent & { _offset: number })[];
  /** Ordered clock readings: [byte offset, clock seconds] */
  clock: { at: number; secs: number }[];
  movement: RawMovement[];
  /** decompressed stream (kept for movement extraction) */
  data?: Uint8Array;
}

const STR_SEP = [0, 0, 0, 0, 0, 0, 0];

function readHeaderMagic(c: ByteCursor) {
  const magic = new TextDecoder().decode(c.bytes(7));
  if (magic !== "dissect") throw new InvalidReplayError("Invalid replay header");
  let n = 0;
  let t = 0;
  while (t !== 2) {
    const b = c.u8();
    if (b === 0) {
      if (n !== 6) n++;
      else {
        n = 0;
        t++;
      }
    } else if (n > 0) n = 0;
  }
}

function readHeaderString(c: ByteCursor): string {
  const len = c.u8();
  const sep = c.bytes(7);
  if (!bytesEqual(sep, STR_SEP)) throw new InvalidReplayError("Invalid header string separator");
  return new TextDecoder().decode(c.bytes(len));
}

function readHeader(c: ByteCursor): { props: Record<string, string>; headerPlayers: Partial<RawPlayer>[] } {
  const props: Record<string, string> = {};
  const players: Partial<RawPlayer>[] = [];
  let current: Partial<RawPlayer> = {};
  let playerData = false;
  for (let guard = 0; guard < 5000; guard++) {
    const k = readHeaderString(c);
    const v = readHeaderString(c);
    if (k === "playerid") {
      if (playerData) players.push(current);
      playerData = true;
      current = {};
    }
    if ((k === "playlistcategory" || k === "id") && playerData) {
      players.push(current);
      playerData = false;
    }
    if (!playerData) {
      if (k !== "gmsetting") props[k] = v;
    } else {
      switch (k) {
        case "playerid":
          current.id = BigInt(v || "0");
          break;
        case "playername":
          current.username = v;
          break;
        case "team":
          current.teamIndex = (Number(v) === 1 ? 1 : 0) as 0 | 1;
          break;
        default:
          if (!(k in props)) props[k] = v;
      }
    }
    if ("teamscore1" in props) break;
  }
  return { props, headerPlayers: players };
}

function opRole(opId: number): TeamRole | "Recruit" | undefined {
  return OPERATORS[opId]?.role;
}

export function operatorName(opId: number): string {
  return OPERATORS[opId]?.name ?? (opId ? `Operator#${opId}` : "Unknown");
}

const P = {
  player: [0x22, 0x07, 0x94, 0x9b, 0xdc],
  atkOpSwap: [0x22, 0xa9, 0x26, 0x0b, 0xe4],
  spawn: [0xaf, 0x98, 0x99, 0xca],
  time: [0x1f, 0x07, 0xef, 0xc9],
  y7time: [0x1e, 0xf1, 0x11, 0xab],
  feedback: [0x59, 0x34, 0xe5, 0x8b, 0x04],
  defuser: [0x22, 0xa9, 0xc8, 0x58, 0xd9],
  movement: [0x60, 0x73, 0x85, 0xfe],
};

const KILL_INDICATOR = [0x22, 0xd9, 0x13, 0x3c, 0xba];
const ACTIVITY2 = [0x00, 0x00, 0x00, 0x22, 0xe3, 0x09, 0x00, 0x79];
const CURRENT_SITE = [0xfc, 0xc6, 0xa8, 0x60, 0x01];

export interface ParseOptions {
  /** Extract movement packets (more memory/CPU). Default true. */
  movement?: boolean;
}

export function parseRec(raw: Uint8Array, opts: ParseOptions = {}): RawRound {
  const format = detectFormat(raw);
  let data: Uint8Array;
  let props: Record<string, string>;
  let headerPlayers: Partial<RawPlayer>[];
  if (format === "chunked") {
    const hc = new ByteCursor(raw);
    readHeaderMagic(hc);
    ({ props, headerPlayers } = readHeader(hc));
    data = decompressFrames(raw, hc.offset);
  } else {
    data = decompressSingle(raw);
    const hc = new ByteCursor(data);
    readHeaderMagic(hc);
    ({ props, headerPlayers } = readHeader(hc));
  }

  const codeVersion = Number(props["code"] ?? 0);
  const num = (k: string) => Number(props[k] ?? 0) || 0;
  const dt = props["datetime"] ?? "";
  const m = dt.match(/^(\d{4})-(\d{2})-(\d{2})-(\d{2})-(\d{2})-(\d{2})$/);
  const timestamp = m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : new Date(0).toISOString();

  const r: RawRound = {
    props,
    codeVersion,
    gameVersion: props["version"] ?? "unknown",
    timestamp,
    matchType: MATCH_TYPES[num("matchtype")] ?? "Match",
    gameMode: GAME_MODES[num("gamemodeid")] ?? "Bomb",
    map: MAPS[num("worldid")] ?? "Unknown map",
    site: "",
    matchId: props["id"] ?? "",
    roundNumber: num("roundnumber"),
    overtimeRoundNumber: num("overtimeroundnumber"),
    roundsPerMatch: num("roundspermatch"),
    recordingPlayerId: BigInt(props["recordingplayerid"] || "0"),
    recordingProfileId: props["recordingprofileid"] ?? "",
    teams: [
      { name: props["teamname0"] || "Team A", score: num("teamscore0"), startingScore: num("startingteamscore0"), won: false },
      { name: props["teamname1"] || "Team B", score: num("teamscore1"), startingScore: num("startingteamscore1"), won: false },
    ],
    players: headerPlayers
      .filter((p) => p.username)
      .map((p) => ({
        id: p.id ?? 0n,
        profileId: "",
        username: p.username!,
        teamIndex: p.teamIndex ?? 0,
        operatorId: 0,
        spawn: "",
      })),
    feedback: [],
    clock: [],
    movement: [],
  };

  const state = {
    time: 0,
    timeRaw: "0:00",
    tick: 0,
    playersRead: 0,
    planted: false,
    lastDefuser: -1,
    rolesDerived: false,
  };

  const c = new ByteCursor(data);
  const push = (type: FeedbackType, extra: Partial<FeedbackEvent> = {}) => {
    r.feedback.push({ type, t: state.time, clock: state.timeRaw, ...extra, _offset: c.offset });
  };
  const indexById = (id: Uint8Array) => r.players.findIndex((p) => p.dissectId && bytesEqual(p.dissectId, id));
  const indexByName = (name: string) => r.players.findIndex((p) => p.username === name);

  const deriveTeamRoles = () => {
    if (state.rolesDerived) return;
    state.rolesDerived = true;
    r.players = r.players.filter((p) => p.operatorId !== 0);
    for (const p of r.players) {
      const role = opRole(p.operatorId);
      if (!role || role === "Recruit") continue;
      const other = (p.teamIndex ^ 1) as 0 | 1;
      r.teams[p.teamIndex].role = role;
      r.teams[other].role = role === "Attack" ? "Defense" : "Attack";
      break;
    }
  };

  const readPlayer = () => {
    const idIndicator = codeVersion <= V.Y7S2 ? [0xe6, 0xf9, 0x7d, 0x86] : [0x33, 0xd8, 0x3d, 0x4f, 0x23];
    state.playersRead++;
    try {
      const username = c.string();
      if (codeVersion >= V.Y7S4) {
        c.seek([0x40, 0xf2, 0x15, 0x04]);
        c.skip(8);
        if (c.u8() === 0x9d) return;
      } else {
        c.seek(P.atkOpSwap);
      }
      const op = Number(c.sizedU64());
      if (op === 0) return;
      if (c.u8() !== 0x22) return;
      c.seek(idIndicator);
      const id = c.bytes(4).slice();
      c.seek(P.spawn);
      const spawn = c.string();
      if (spawn === "") {
        c.skip(10);
        if (c.u8() !== 0x1b) return;
      }
      const teamIndex = (state.playersRead > 5 ? 1 : 0) as 0 | 1;
      let uiId: bigint | undefined;
      if (codeVersion >= V.Y9S3) {
        c.seek([0x38, 0xdf, 0xee, 0x88]);
        c.skip(13);
        uiId = c.sizedU64();
      }
      let profileId = "";
      let unknownId = 0n;
      if (r.recordingProfileId.length > 0) {
        c.seek([0x8a, 0x50, 0x9b, 0xd0]);
        profileId = c.string();
        c.skip(5);
        unknownId = c.sizedU64();
      }
      let pSpawn = spawn;
      if (opRole(op) === "Defense") pSpawn = r.site;
      const existing = r.players.findIndex(
        (e) =>
          e.username === username ||
          (codeVersion < V.Y8S2 && e.id === unknownId && unknownId !== 0n) ||
          (codeVersion >= V.Y8S2 && e.dissectId && bytesEqual(e.dissectId, id)) ||
          (codeVersion <= V.Y7S2 && username.startsWith(e.username)),
      );
      if (existing >= 0) {
        Object.assign(r.players[existing], { profileId, username, operatorId: op, spawn: pSpawn, dissectId: id, uiId });
      } else if (username.length > 0) {
        r.players.push({ id: unknownId, profileId, username, teamIndex, operatorId: op, spawn: pSpawn, dissectId: id, uiId });
      }
    } finally {
      if (state.playersRead === 10) deriveTeamRoles();
    }
  };

  const readAtkOpSwap = () => {
    const op = Number(c.sizedU64());
    if (codeVersion < V.Y9S3) {
      c.skip(5);
      const id = c.bytes(4);
      const i = indexById(id);
      if (i > -1) {
        r.players[i].operatorId = op;
        push("OperatorSwap", { username: r.players[i].username, operator: operatorName(op) });
      }
      return;
    }
    c.skip(402);
    const id = c.sizedU64();
    const i = r.players.findIndex((p) => p.uiId === id);
    if (i > -1) {
      r.players[i].operatorId = op;
      push("OperatorSwap", { username: r.players[i].username, operator: operatorName(op) });
    }
  };

  const readSpawn = () => {
    const location = c.string();
    c.skip(150);
    const pattern = c.bytes(5);
    if (!location.includes("<br/>")) return;
    if (r.site === "" || bytesEqual(pattern, CURRENT_SITE)) {
      const formatted = location.replace("<br/>", ", ");
      for (const p of r.players) {
        const defenseTeam = r.teams[p.teamIndex].role === "Defense";
        const defenseRole = opRole(p.operatorId) === "Defense";
        if (defenseTeam || defenseRole) p.spawn = formatted;
      }
      r.site = formatted;
    }
  };

  const setTime = (secs: number, raw: string) => {
    if (secs !== state.time || r.clock.length === 0) {
      state.tick++;
      r.clock.push({ at: c.offset, secs });
    }
    state.time = secs;
    state.timeRaw = raw;
  };

  const readTime = () => {
    const t = c.sizedU32();
    setTime(t, `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`);
  };

  const readY7Time = () => {
    const s = c.string();
    const parts = s.split(":");
    if (parts.length === 1) setTime(Number(parts[0]) || 0, parts[0]);
    else setTime(Number(parts[0]) * 60 + Number(parts[1]), s);
  };

  const readMatchFeedback = () => {
    if (codeVersion >= V.Y9S1Update3) c.skip(38);
    else if (codeVersion >= V.Y9S1) {
      c.skip(9);
      if (c.u8() !== 4) return;
      c.skip(24);
    } else {
      c.skip(1);
      c.seek(ACTIVITY2);
    }
    const size = c.u8();
    if (size === 0) {
      if (!bytesEqual(c.bytes(5), KILL_INDICATOR)) return;
      const username = c.string();
      c.skip(15);
      const target = c.string();
      if (!username && target) {
        push("Death", { username: target });
        return;
      } else if (!username) return;
      c.skip(56);
      const headshot = c.u8() === 1;
      if (r.feedback.some((f) => f.type === "Kill" && f.username === username && f.target === target)) return;
      push("Kill", { username, target, headshot });
      return;
    }
    if (codeVersion >= V.Y9S1) return;
    const msg = new TextDecoder().decode(c.bytes(size));
    let type: FeedbackType = "Other";
    if (msg.includes("bombs") || msg.includes("objective")) type = "LocateObjective";
    if (msg.includes("BattlEye")) type = "Battleye";
    if (msg.includes("left")) type = "PlayerLeave";
    const username = type === "Other" ? undefined : msg.split(" ")[0];
    push(type, { username, message: type === "Other" ? msg : undefined });
  };

  const readDefuserTimer = () => {
    const timer = c.string();
    c.skip(34);
    const id = c.bytes(4);
    const i = indexById(id);
    if (i > -1) {
      push(state.planted ? "DefuseStart" : "PlantStart", { username: r.players[i].username });
      state.lastDefuser = i;
    }
    if (!timer.startsWith("0.00")) return;
    const who = state.lastDefuser > -1 ? r.players[state.lastDefuser].username : undefined;
    if (!state.planted) {
      state.planted = true;
      push("PlantComplete", { username: who });
    } else {
      push("DefuseComplete", { username: who });
    }
  };

  const readMovement = (markerEnd: number) => {
    const at = markerEnd;
    const kind = (data[at] << 8) | data[at + 1];
    if (kind !== 0xc03f) return;
    if (at + 14 > data.length) return;
    const x = c.f32At(at + 2);
    const y = c.f32At(at + 6);
    const z = c.f32At(at + 10);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return;
    if (Math.abs(x) > 2000 || Math.abs(y) > 2000 || Math.abs(z) > 500) return;
    // The 4 bytes before the marker identify the replicated entity.
    const entity = markerEnd >= 8 ? c.u32At(markerEnd - 8) : 0;
    r.movement.push({ at, tick: state.tick, x, y, z, entity, kind });
  };

  const patterns: number[][] = [
    P.player,
    P.atkOpSwap,
    P.spawn,
    codeVersion >= V.Y8S1 ? P.time : P.y7time,
    P.feedback,
    P.defuser,
  ];
  const handlers: (() => void)[] = [
    readPlayer,
    readAtkOpSwap,
    readSpawn,
    codeVersion >= V.Y8S1 ? readTime : readY7Time,
    readMatchFeedback,
    readDefuserTimer,
  ];
  const wantMovement = opts.movement !== false;
  if (wantMovement) patterns.push(P.movement);

  const matches = scanPatterns(data, patterns);
  for (const mt of matches) {
    c.offset = mt.end;
    if (mt.pattern === 6) {
      readMovement(mt.end);
      continue;
    }
    try {
      handlers[mt.pattern]();
    } catch (err) {
      if (!(err instanceof EOFError)) throw err;
    }
  }
  if (!state.rolesDerived) deriveTeamRoles();
  roundEnd(r);
  r.data = data;
  return r;
}

function roundEnd(r: RawRound) {
  if (r.codeVersion >= V.Y9S4) {
    const team0Won = r.teams[0].startingScore < r.teams[0].score;
    r.teams[0].won = team0Won;
    r.teams[1].won = !team0Won;
  }
  const deaths = [0, 0];
  const sizes = [0, 0];
  for (const p of r.players) sizes[p.teamIndex]++;
  const teamOf = (name?: string) => r.players.find((p) => p.username === name)?.teamIndex;
  let planterTeam: 0 | 1 | undefined;
  const setWin = (i: 0 | 1, cond: WinCondition) => {
    r.teams[i].won = true;
    r.teams[i ^ 1].won = false;
    r.teams[i].winCondition = cond;
  };
  for (const u of r.feedback) {
    if (u.type === "Kill") {
      const t = teamOf(u.target);
      if (t !== undefined) deaths[t]++;
    } else if (u.type === "Death") {
      const t = teamOf(u.username);
      if (t !== undefined) deaths[t]++;
    } else if (u.type === "PlantComplete") {
      planterTeam = teamOf(u.username);
    } else if (u.type === "DefuseComplete") {
      const t = teamOf(u.username);
      if (t !== undefined) {
        setWin(t, "DisabledDefuser");
        return;
      }
    }
  }
  if (planterTeam !== undefined) {
    setWin(planterTeam, "DefusedBomb");
    return;
  }
  for (const i of [0, 1] as const) {
    if (sizes[i] > 0 && deaths[i] === sizes[i]) {
      const winner = (i ^ 1) as 0 | 1;
      if (r.codeVersion >= V.Y9S4 && !r.teams[winner].won) break;
      setWin(winner, "KilledOpponents");
      return;
    }
  }
  if (r.codeVersion >= V.Y9S4) {
    const w = r.teams[0].won ? 0 : 1;
    r.teams[w].winCondition = r.teams[w].role === "Defense" ? "Time" : "Unknown";
    return;
  }
  const defIdx = r.teams[1].role === "Defense" ? 1 : 0;
  setWin(defIdx as 0 | 1, "Time");
}

export { hex };
