import type { MomentTone, SkillKey } from "@r6coach/core";

export const TEAM_COLORS = { Attack: "#ff8a3d", Defense: "#4aa3ff", Unknown: "#8b97b1" } as const;
export const FOCUS_COLOR = "#5ef0ff";

export const TONE = {
  mistake: { color: "#ff4d63", label: "Mistake", bg: "bg-bad/12", text: "text-bad", ring: "ring-bad/40" },
  warning: { color: "#ffb547", label: "Improve", bg: "bg-warn/12", text: "text-warn", ring: "ring-warn/40" },
  good: { color: "#3ee08f", label: "Highlight", bg: "bg-good/12", text: "text-good", ring: "ring-good/40" },
} satisfies Record<MomentTone, unknown>;

export function scoreColor(score: number) {
  if (score >= 80) return "#5ef0ff";
  if (score >= 68) return "#3ee08f";
  if (score >= 55) return "#ffd166";
  if (score >= 42) return "#ffb547";
  return "#ff4d63";
}

export const SKILL_SHORT: Record<SkillKey, string> = {
  aim: "Aim",
  movement: "Movement",
  gameSense: "Game Sense",
  teamplay: "Teamplay",
  survival: "Survival",
  clutch: "Clutch",
};

export function clock(t: number, roundLength = 180) {
  if (t < 0) return `PREP ${Math.ceil(-t)}`;
  const left = Math.max(0, Math.round(roundLength - t));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
}

export function bytes(n: number) {
  return n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} KB`;
}
