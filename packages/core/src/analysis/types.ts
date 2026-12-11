export type SkillKey = "aim" | "movement" | "gameSense" | "teamplay" | "survival" | "clutch";

export const SKILL_LABELS: Record<SkillKey, string> = {
  aim: "Aim & Gunfights",
  movement: "Movement",
  gameSense: "Game Sense",
  teamplay: "Teamplay & Trading",
  survival: "Survival",
  clutch: "Clutch",
};

export interface SkillScore {
  key: SkillKey;
  label: string;
  score: number;
  grade: string;
  summary: string;
  metrics: { label: string; value: string }[];
  /** true when the score is based on very little evidence */
  lowConfidence?: boolean;
}

export type MomentTone = "mistake" | "warning" | "good";

export type MomentKind =
  | "opening-death"
  | "crossfire-death"
  | "isolated-death"
  | "untraded-death"
  | "overextended-roam"
  | "objective-death"
  | "static-death"
  | "running-death"
  | "passive-attack"
  | "no-plant"
  | "opening-kill"
  | "trade-kill"
  | "multi-kill"
  | "clutch-won"
  | "clutch-lost"
  | "traded-death";

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Moment {
  id: string;
  roundIndex: number;
  /** Seconds since action start where the replay pauses. */
  t: number;
  kind: MomentKind;
  tone: MomentTone;
  skill: SkillKey;
  title: string;
  /** Plain facts handed to the AI coach. */
  facts: string[];
  explanation: string;
  advice: string;
  focus?: Vec3;
  players: string[];
  /** Impact on rating, used for ranking (-10 … +10). */
  weight: number;
  aiEnhanced?: boolean;
}

export interface PlayerRoundSummary {
  roundIndex: number;
  roundNumber: number;
  role: "Attack" | "Defense" | "Unknown";
  operator: string;
  site?: string;
  won: boolean;
  winCondition?: string;
  kills: number;
  headshots: number;
  died: boolean;
  deathT?: number;
  killedBy?: string;
  openingKill: boolean;
  openingDeath: boolean;
  tradedDeath: boolean;
  tradeKills: number;
  survived: boolean;
  kost: boolean;
  clutch?: { vs: number; won: boolean };
  planted: boolean;
  defused: boolean;
  distance?: number;
  movingPct?: number;
  hasTrack: boolean;
}

export interface MatchStats {
  rounds: number;
  roundsWon: number;
  kills: number;
  deaths: number;
  kd: number;
  headshotPct: number;
  kpr: number;
  survivalPct: number;
  kostPct: number;
  openingKills: number;
  openingDeaths: number;
  tradeKills: number;
  tradedDeaths: number;
  clutchesWon: number;
  clutchesPlayed: number;
  plants: number;
  avgDistancePerRound?: number;
}

export interface CoachText {
  summary: string;
  strengths: string[];
  focusAreas: string[];
  plan: { title: string; detail: string }[];
  source: "ai" | "heuristic";
  model?: string;
}

export interface CoachReport {
  version: 1;
  createdAt: string;
  match: {
    matchId: string;
    map: string;
    gameMode: string;
    matchType: string;
    gameVersion: string;
    timestamp: string;
    teamNames: [string, string];
    finalScore: [number, number];
    rounds: number;
  };
  focus: { key: string; username: string; teamIndex: 0 | 1 };
  overall: number;
  grade: string;
  archetype: string;
  skills: SkillScore[];
  stats: MatchStats;
  rounds: PlayerRoundSummary[];
  moments: Moment[];
  coach: CoachText;
}
