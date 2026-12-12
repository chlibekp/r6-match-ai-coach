export type TeamRole = "Attack" | "Defense";

export interface ReplayTeam {
  name: string;
  score: number;
  startingScore: number;
  won: boolean;
  winCondition?: WinCondition;
  role?: TeamRole;
}

export type WinCondition = "KilledOpponents" | "DisabledDefuser" | "DefusedBomb" | "Time" | "Unknown";

export interface ReplayPlayer {
  /** Stable identifier for this player across rounds (profile id or username). */
  key: string;
  username: string;
  profileId?: string;
  teamIndex: 0 | 1;
  operator: string;
  role: TeamRole | "Recruit";
  spawn?: string;
  /** dissect per-round entity id (hex) */
  dissectId?: string;
}

export type FeedbackType =
  | "Kill"
  | "Death"
  | "PlantStart"
  | "PlantComplete"
  | "DefuseStart"
  | "DefuseComplete"
  | "LocateObjective"
  | "OperatorSwap"
  | "Battleye"
  | "PlayerLeave"
  | "Other";

export interface FeedbackEvent {
  type: FeedbackType;
  username?: string;
  target?: string;
  headshot?: boolean;
  /** Seconds since the action phase started (monotonic, used for the replay timeline). */
  t: number;
  /** Round clock as displayed in game, e.g. "2:14". */
  clock: string;
  message?: string;
  operator?: string;
}

export interface TrackSample {
  /** seconds since action phase start */
  t: number;
  x: number;
  y: number;
  z: number;
  /** yaw in radians, when known */
  yaw?: number;
}

export interface PlayerTrack {
  username: string;
  samples: TrackSample[];
}

export interface RoundData {
  file: string;
  matchId: string;
  gameVersion: string;
  codeVersion: number;
  timestamp: string;
  matchType: string;
  gameMode: string;
  map: string;
  site?: string;
  roundNumber: number;
  overtimeRoundNumber: number;
  roundsPerMatch: number;
  recordingPlayer?: string;
  teams: [ReplayTeam, ReplayTeam];
  players: ReplayPlayer[];
  feedback: FeedbackEvent[];
  /** Duration of the action phase in seconds (as observed). */
  duration: number;
  tracks: PlayerTrack[];
  /** Diagnostic info about how movement was reconstructed. */
  trackQuality: "none" | "inferred" | "identified";
  /** Static map objects (walls, doors, windows…) as flat [x, y, z, yaw, tilted] tuples. Same for every round on a map. */
  mapObjects?: number[];
}

export interface MatchData {
  matchId: string;
  map: string;
  gameMode: string;
  matchType: string;
  gameVersion: string;
  timestamp: string;
  recordingPlayer?: string;
  teamNames: [string, string];
  rounds: RoundData[];
  players: { key: string; username: string; teamIndex: 0 | 1 }[];
  /** Static map objects shared by all rounds, see RoundData.mapObjects. */
  mapObjects?: number[];
}
