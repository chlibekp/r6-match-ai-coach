import type { FeedbackEvent, MatchData, RoundData } from "../types.ts";
import { avgSpeed, dist, estimateObjective, movementProfile, positionAt } from "./geometry.ts";
import {
  SKILL_LABELS,
  type CoachReport,
  type MatchStats,
  type Moment,
  type PlayerRoundSummary,
  type SkillKey,
  type SkillScore,
} from "./types.ts";

const TRADE_WINDOW = 5;
/** Rough chance to win a 1vN (index N), used so a lost 1v4 doesn't count like a lost 1v1. */
const CLUTCH_ODDS = [1, 0.5, 0.22, 0.08, 0.03, 0.01];

interface Death {
  victim: string;
  killer?: string;
  t: number;
  headshot?: boolean;
}

function deathsOf(round: RoundData): Death[] {
  const out: Death[] = [];
  for (const f of round.feedback) {
    if (f.type === "Kill" && f.target) out.push({ victim: f.target, killer: f.username, t: f.t, headshot: f.headshot });
    else if (f.type === "Death" && f.username) out.push({ victim: f.username, t: f.t });
  }
  return out.sort((a, b) => a.t - b.t);
}

const clamp = (v: number, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, v));
/** Map value from [lo, hi] to [0, 1]. */
const norm = (v: number, lo: number, hi: number) => clamp((v - lo) / (hi - lo), 0, 1);
const pct = (v: number) => `${Math.round(v * 100)}%`;
const secs = (t: number) => `${Math.max(0, Math.round(t))}s`;

export function grade(score: number) {
  if (score >= 90) return "S";
  if (score >= 80) return "A";
  if (score >= 70) return "B";
  if (score >= 58) return "C";
  if (score >= 45) return "D";
  return "E";
}

/** Displayed round clock for a time since action start (3:00 rounds). */
export function roundClock(t: number, roundLength = 180) {
  const left = Math.max(0, Math.round(roundLength - t));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
}

export interface AnalyzeOptions {
  /** Player key (profile id or username). Defaults to the recording player. */
  focus?: string;
  maxMoments?: number;
}

export function findPlayer(match: MatchData, focus?: string) {
  if (focus) {
    const p = match.players.find((x) => x.key === focus || x.username.toLowerCase() === focus.toLowerCase());
    if (p) return p;
  }
  if (match.recordingPlayer) {
    const p = match.players.find((x) => x.username === match.recordingPlayer);
    if (p) return p;
  }
  return match.players[0];
}

export function analyzeMatch(match: MatchData, opts: AnalyzeOptions = {}): CoachReport {
  const focusPlayer = findPlayer(match, opts.focus);
  if (!focusPlayer) throw new Error("No players found in replay");
  const moments: Moment[] = [];
  const rounds: PlayerRoundSummary[] = [];
  const movement = { distance: 0, alive: 0, moving: 0, rounds: 0, runningDeaths: 0, staticDeaths: 0, floorsSum: 0 };
  const teamplay = { nearestSum: 0, nearestN: 0 };
  const aliveShare = { sum: 0, n: 0 };
  const clutchDelta: number[] = [];
  let crossfireDeaths = 0;
  let isolatedDeaths = 0;
  let roamDeaths = 0;

  match.rounds.forEach((round, roundIndex) => {
    const me = round.players.find((p) => p.key === focusPlayer.key) ?? round.players.find((p) => p.username === focusPlayer.username);
    if (!me) return;
    const name = me.username;
    const myTeam = me.teamIndex;
    const teammates = round.players.filter((p) => p.teamIndex === myTeam && p.username !== name).map((p) => p.username);
    const enemies = round.players.filter((p) => p.teamIndex !== myTeam).map((p) => p.username);
    const role = round.teams[myTeam].role ?? "Unknown";
    const deaths = deathsOf(round);
    const deathTime = new Map(deaths.map((d) => [d.victim, d.t]));
    const alive = (u: string, t: number) => !deathTime.has(u) || deathTime.get(u)! > t;
    const track = (u: string) => round.tracks.find((tr) => tr.username === u);
    const myTrack = track(name);
    const objective = estimateObjective(round);
    const roundEnd = round.duration;
    const won = round.teams[myTeam].won;

    const myDeath = deaths.find((d) => d.victim === name);
    const myKills = round.feedback.filter((f) => f.type === "Kill" && f.username === name && f.target && enemies.includes(f.target));
    const firstDeath = deaths[0];
    const openingDeath = !!myDeath && firstDeath?.victim === name;
    const openingKill = !!firstDeath && firstDeath.killer === name && enemies.includes(firstDeath.victim);

    const tradedDeath =
      !!myDeath &&
      !!myDeath.killer &&
      deaths.some((d) => d.victim === myDeath.killer && d.t >= myDeath.t && d.t - myDeath.t <= TRADE_WINDOW && d.killer && teammates.includes(d.killer));

    const tradeKillEvents = myKills.filter((k) =>
      deaths.some((d) => d.killer === k.target && teammates.includes(d.victim) && k.t >= d.t && k.t - d.t <= TRADE_WINDOW),
    );

    // clutch: I am the last one alive on my team while enemies are alive
    let clutch: PlayerRoundSummary["clutch"];
    for (const d of deaths) {
      if (!teammates.includes(d.victim)) continue;
      const aliveMates = teammates.filter((u) => alive(u, d.t));
      if (aliveMates.length === 0 && alive(name, d.t)) {
        const vs = enemies.filter((u) => alive(u, d.t)).length;
        if (vs > 0) {
          clutch = { vs, won };
          clutchDelta.push((won ? 1 : 0) - CLUTCH_ODDS[Math.min(vs, 5)]);
        }
        break;
      }
    }

    const planted = round.feedback.some((f) => f.type === "PlantComplete" && f.username === name);
    const defused = round.feedback.some((f) => f.type === "DefuseComplete" && f.username === name);
    const survived = !myDeath;
    const kost = myKills.length > 0 || survived || tradedDeath || planted || defused;
    const prof = movementProfile(myTrack, myDeath ? myDeath.t : roundEnd);

    aliveShare.sum += roundEnd > 0 ? Math.min(1, Math.max(0, (myDeath ? myDeath.t : roundEnd) / roundEnd)) : 1;
    aliveShare.n++;
    if (prof) {
      movement.distance += prof.distance;
      movement.alive += prof.aliveTime;
      movement.moving += prof.movingTime;
      movement.floorsSum += prof.floors;
      movement.rounds++;
    }

    rounds.push({
      roundIndex,
      roundNumber: round.roundNumber + 1,
      role: role as PlayerRoundSummary["role"],
      operator: me.operator,
      site: round.site,
      won,
      winCondition: round.teams[myTeam].winCondition ?? round.teams[myTeam ^ 1].winCondition,
      kills: myKills.length,
      headshots: myKills.filter((k) => k.headshot).length,
      died: !!myDeath,
      deathT: myDeath?.t,
      killedBy: myDeath?.killer,
      openingKill,
      openingDeath,
      tradedDeath,
      tradeKills: tradeKillEvents.length,
      survived,
      kost,
      clutch,
      planted,
      defused,
      distance: prof ? Math.round(prof.distance) : undefined,
      movingPct: prof && prof.aliveTime > 0 ? prof.movingTime / prof.aliveTime : undefined,
      hasTrack: !!myTrack,
    });

    const base = (t: number) => ({
      roundIndex,
      t: Math.max(0, Math.min(t, roundEnd)),
      focus: positionAt(myTrack, t),
    });
    const id = (kind: string, t: number) => `r${roundIndex}-${kind}-${Math.round(t)}`;
    const roundFacts = [
      `Round ${round.roundNumber + 1} on ${round.map}, ${me.operator} on ${role.toLowerCase()}${round.site ? `, site ${round.site}` : ""}.`,
    ];

    // ---- death analysis
    if (myDeath) {
      const t = myDeath.t;
      const facts = [...roundFacts, `Died at ${roundClock(t)} (${secs(t)} into the round)${myDeath.killer ? ` to ${myDeath.killer}` : ""}${myDeath.headshot ? " by a headshot" : ""}.`];
      const myPos = positionAt(myTrack, t);
      const aliveMates = teammates.filter((u) => alive(u, t - 0.01));
      const aliveEnemies = enemies.filter((u) => alive(u, t - 0.01));
      facts.push(`At that moment: ${aliveMates.length} teammate(s) alive vs ${aliveEnemies.length} enemies.`);
      let nearestMate: number | undefined;
      let enemiesNear = 0;
      if (myPos) {
        for (const u of aliveMates) {
          const p = positionAt(track(u), t);
          if (p) nearestMate = Math.min(nearestMate ?? Infinity, dist(p, myPos));
        }
        for (const u of aliveEnemies) {
          const p = positionAt(track(u), t);
          // close and on the same floor: enemies through a wall or a floor away don't make a crossfire
          if (p && dist(p, myPos) < 9 && Math.abs(p.z - myPos.z) < 2.2) enemiesNear++;
        }
        if (nearestMate !== undefined) {
          facts.push(`Nearest teammate was ${Math.round(nearestMate)} m away.`);
          teamplay.nearestSum += Math.min(nearestMate, 40);
          teamplay.nearestN++;
        }
        if (enemiesNear > 0) facts.push(`${enemiesNear} enemy operator(s) were within 9 m on your floor.`);
        if (objective && role === "Defense") facts.push(`You were ${Math.round(dist(myPos, objective))} m from your objective.`);
      }
      const speed = avgSpeed(myTrack, t - 2, t);
      if (speed !== undefined) facts.push(`Your speed in the last 2 s: ${speed.toFixed(1)} m/s (sprint ≈ 5.5 m/s).`);
      const still = prof?.longestStill;
      const heldFor = still && Math.abs(still.to - t) < 3 ? still.to - still.from : 0;
      if (heldFor > 6) facts.push(`You had held the same spot for ${Math.round(heldFor)} s before dying.`);
      if (tradedDeath) facts.push("A teammate traded your death within 5 s.");
      else facts.push("Your death was not traded.");
      const killerPos = myDeath.killer ? positionAt(track(myDeath.killer), t) : undefined;
      if (myPos && killerPos) facts.push(`Killer distance: ${Math.round(dist(myPos, killerPos))} m.`);

      // Stats count every death that fits, whichever moment is shown for it.
      const crossfire = enemiesNear >= 2 && !tradedDeath;
      const isolated = !tradedDeath && nearestMate !== undefined && nearestMate > 15;
      if (crossfire) crossfireDeaths++;
      if (isolated) isolatedDeaths++;
      if (speed !== undefined && speed > 4.2) movement.runningDeaths++;
      else if (heldFor > 20) movement.staticDeaths++;

      const onObjective = round.feedback.some(
        (f) => (f.type === "PlantStart" || f.type === "DefuseStart") && f.username === name && t - f.t >= 0 && t - f.t <= 8,
      );
      const players = [name, ...(myDeath.killer ? [myDeath.killer] : [])];
      const pushDeath = (m: Omit<Moment, "id" | "roundIndex" | "t" | "facts" | "players" | "focus">) =>
        moments.push({ ...base(t - 1.5), id: id(m.kind, t), facts, players, ...m });

      if (onObjective) {
        pushDeath({
          kind: "objective-death",
          tone: "warning",
          skill: "gameSense",
          weight: -4,
          title: "Caught on the objective",
          explanation: `You committed to the ${role === "Attack" ? "plant" : "defuse"} while ${aliveEnemies.length} enemies were still alive, and were shot before it completed.`,
          advice: "Clear or smoke/deny the angles that see the plant spot first, and plant while a teammate is watching the most likely re-take path.",
        });
      } else if (openingDeath && !tradedDeath) {
        pushDeath({
          kind: "opening-death",
          tone: "mistake",
          skill: "gameSense",
          weight: -8,
          title: "Opening death, untraded",
          explanation: `You were the first player to die (${roundClock(t)}), putting your team in a 4v5 without getting anything back.`,
          advice:
            role === "Attack"
              ? "Don't take the first duel alone. Clear with a drone first, swing with a teammate ready to trade, or use utility to isolate the angle."
              : "Avoid giving the entry pick: play an angle where the attacker must swing into you, and fall back after you've been droned instead of re-peeking.",
        });
      } else if (crossfire) {
        pushDeath({
          kind: "crossfire-death",
          tone: "mistake",
          skill: "gameSense",
          weight: -6,
          title: "Pushed into a crossfire",
          explanation: `${enemiesNear} enemies were within close range when you died, so you were fighting more than one angle at once.`,
          advice: "Isolate one angle at a time: slice the pie from cover, use utility to deny the second angle, or wait for a teammate so you can trade.",
        });
      } else if (isolated) {
        pushDeath({
          kind: "isolated-death",
          tone: "mistake",
          skill: "teamplay",
          weight: -6,
          title: "Isolated, nobody could trade",
          explanation: `Your closest teammate was ${Math.round(nearestMate ?? 0)} m away, too far to punish the enemy who killed you.`,
          advice: "Stay within trade distance (roughly one room or 10 m) of a teammate when you take fights, or tell your team before you play alone.",
        });
      } else if (
        role === "Defense" &&
        t < 75 &&
        objective &&
        myPos &&
        dist(myPos, objective) > 22 &&
        !tradedDeath
      ) {
        roamDeaths++;
        pushDeath({
          kind: "overextended-roam",
          tone: "warning",
          skill: "gameSense",
          weight: -5,
          title: "Roam went too long",
          explanation: `You died ${Math.round(dist(myPos, objective))} m from the objective at ${roundClock(t)}, so your team defended the site a player short.`,
          advice: "Roam to buy time, not frags: take one engagement, then rotate back toward site before the attackers can collapse on you.",
        });
      } else if (speed !== undefined && speed > 4.2) {
        pushDeath({
          kind: "running-death",
          tone: "warning",
          skill: "movement",
          weight: -4,
          title: "Caught while running",
          explanation: `You were moving at ${speed.toFixed(1)} m/s when you were shot. Sprinting makes noise and slows your aim when an enemy appears.`,
          advice: "Slow down and walk through doorways or hallways that might be watched. Sprint only through space you know is clear.",
        });
      } else if (heldFor > 20) {
        pushDeath({
          kind: "static-death",
          tone: "warning",
          skill: "movement",
          weight: -4,
          title: "Predictable position",
          explanation: `You held the same spot for ${Math.round(heldFor)} s and were killed there. Holding one spot that long lets enemies drone you and plan the swing.`,
          advice: "After you've been droned or have shown yourself, reposition: change the angle, the height (crouch or prone) or the room.",
        });
      } else if (!tradedDeath) {
        pushDeath({
          kind: "untraded-death",
          tone: "warning",
          skill: "teamplay",
          weight: -3,
          title: "Untraded death",
          explanation: "You lost the duel and no teammate was in position to trade it.",
          advice: "Before you swing, make sure a teammate is ready to follow up, or play for information instead of the kill.",
        });
      } else {
        pushDeath({
          kind: "traded-death",
          tone: "good",
          skill: "teamplay",
          weight: 1,
          title: "Death traded by a teammate",
          explanation: "You died, but you were close enough to your team that they killed your opponent straight after.",
          advice: "Keep doing this: fighting within trade range of your team makes every duel cost the enemy too.",
        });
      }
    }

    // ---- kills
    if (openingKill && firstDeath) {
      moments.push({
        ...base(firstDeath.t - 1),
        id: id("opening-kill", firstDeath.t),
        kind: "opening-kill",
        tone: "good",
        skill: "aim",
        weight: 6,
        title: "Opening pick",
        facts: [...roundFacts, `First kill of the round on ${firstDeath.victim} at ${roundClock(firstDeath.t)}${firstDeath.headshot ? " (headshot)" : ""}.`],
        explanation: `You won the opening duel against ${firstDeath.victim}, putting your team up a player.`,
        advice: "After an opening pick, regroup with your team and use the extra player, instead of looking for a second risky duel alone.",
        players: [name, firstDeath.victim],
      });
    }
    for (const k of tradeKillEvents) {
      if (openingKill && k.t === firstDeath?.t) continue;
      const victimMate = deaths.find((d) => d.killer === k.target && teammates.includes(d.victim) && k.t >= d.t && k.t - d.t <= TRADE_WINDOW);
      moments.push({
        ...base(k.t - 1),
        id: id("trade-kill", k.t),
        kind: "trade-kill",
        tone: "good",
        skill: "teamplay",
        weight: 4,
        title: "Clean trade",
        facts: [...roundFacts, `${k.target} killed ${victimMate?.victim} and you killed ${k.target} ${((k.t - (victimMate?.t ?? k.t)) || 0).toFixed(0)} s later.`],
        explanation: `You punished ${k.target} straight after they killed ${victimMate?.victim ?? "your teammate"}, so the duel was even.`,
        advice: "Keep playing close enough to your teammates to trade them like this.",
        players: [name, k.target!],
      });
    }
    // multi-kills in 10s windows
    const killTimes = myKills.map((k) => k.t).sort((a, b) => a - b);
    for (let i = 0; i < killTimes.length; i++) {
      let j = i;
      while (j + 1 < killTimes.length && killTimes[j + 1] - killTimes[i] <= 10) j++;
      const n = j - i + 1;
      if (n >= 2) {
        const label = n >= 5 ? "ACE" : n === 4 ? "4K" : n === 3 ? "Triple kill" : "Double kill";
        moments.push({
          ...base(killTimes[i] - 1),
          id: id("multi-kill", killTimes[i]),
          kind: "multi-kill",
          tone: "good",
          skill: "aim",
          weight: 3 + n * 2,
          title: `${label} in ${Math.max(1, Math.round(killTimes[j] - killTimes[i]))} s`,
          facts: [...roundFacts, `${n} kills between ${roundClock(killTimes[i])} and ${roundClock(killTimes[j])}.`],
          explanation: `You won ${n} gunfights in a row in a short time.`,
          advice: "After a multi-kill, call out the remaining enemies and reload behind cover before the next fight.",
          players: [name, ...myKills.slice(i, j + 1).map((k) => k.target!)],
        });
        i = j;
      }
    }

    // ---- clutch
    if (clutch) {
      const startDeath = deaths.find((d) => teammates.includes(d.victim) && teammates.filter((u) => alive(u, d.t)).length === 0);
      const t = startDeath ? startDeath.t : roundEnd - 10;
      moments.push({
        ...base(t + 0.5),
        id: id(clutch.won ? "clutch-won" : "clutch-lost", t),
        kind: clutch.won ? "clutch-won" : "clutch-lost",
        tone: clutch.won ? "good" : "warning",
        skill: "clutch",
        weight: clutch.won ? 4 + clutch.vs * 2 : -1,
        title: clutch.won ? `Won a 1v${clutch.vs} clutch` : `1v${clutch.vs} clutch lost`,
        facts: [...roundFacts, `You became the last player alive on your team at ${roundClock(t)} against ${clutch.vs} enemies.`, `Round ${clutch.won ? "won" : "lost"}.`],
        explanation: clutch.won
          ? `You were left alone against ${clutch.vs} and still won the round.`
          : `You were left alone against ${clutch.vs} and couldn't convert. Clutches are about isolating 1v1 fights and using the timer.`,
        advice: clutch.won
          ? "Keep taking one fight at a time and using the timer and the objective to force enemies to come to you."
          : role === "Attack"
            ? "In a clutch, go for the plant when it's safe and make the enemies come to you, instead of hunting them."
            : "In a clutch, play the clock: hold a safe angle near the defuser or site and make the attackers peek you one at a time.",
        players: [name],
      });
    }

    // ---- passive attack (long still periods while attacking)
    if (role === "Attack" && prof?.longestStill) {
      const s = prof.longestStill;
      const dur = s.to - s.from;
      const diedThere = myDeath && Math.abs(s.to - myDeath.t) < 3;
      if (dur >= 28 && !diedThere && s.from > 5) {
        moments.push({
          ...base(s.from + Math.min(10, dur / 3)),
          id: id("passive-attack", s.from),
          kind: "passive-attack",
          tone: "warning",
          skill: "movement",
          weight: -3,
          title: "Static on attack",
          facts: [...roundFacts, `You stayed within ~1.5 m of the same spot for ${Math.round(dur)} s (${roundClock(s.from)} → ${roundClock(s.to)}) while attacking.`],
          explanation: `For ${Math.round(dur)} s you barely moved on attack. Unless you were holding a flank on purpose, that's time not spent taking space or using utility for your team.`,
          advice: "If you're holding a flank, tell your team. Otherwise use the time: drone, open walls, or move up to trade-range of your entry players.",
          players: [name],
        });
      }
    }

    // ---- no plant on attack
    const anyPlant = round.feedback.some((f) => f.type === "PlantStart" || f.type === "PlantComplete");
    if (role === "Attack" && !won && !anyPlant && !myDeath && round.gameMode === "Bomb") {
      moments.push({
        ...base(Math.max(0, roundEnd - 25)),
        id: id("no-plant", roundEnd),
        kind: "no-plant",
        tone: "mistake",
        skill: "gameSense",
        weight: -6,
        title: "Ran out of time without planting",
        facts: [...roundFacts, "Attackers lost the round with no plant attempt while you were still alive."],
        explanation: "You were alive late in the round but nobody went for the defuser, so the round was lost on time.",
        advice: "From about 45 seconds left, the plant comes first. Pick up the defuser, smoke or clear the plant spot, and make the defenders come to you.",
        players: [name],
      });
    }
  });

  // ------------------------------------------------------------------ stats
  const n = rounds.length || 1;
  const kills = rounds.reduce((s, r) => s + r.kills, 0);
  const deaths = rounds.filter((r) => r.died).length;
  const headshots = rounds.reduce((s, r) => s + r.headshots, 0);
  const stats: MatchStats = {
    rounds: rounds.length,
    roundsWon: rounds.filter((r) => r.won).length,
    kills,
    deaths,
    kd: deaths ? Math.round((kills / deaths) * 100) / 100 : kills,
    headshotPct: kills ? headshots / kills : 0,
    kpr: kills / n,
    survivalPct: rounds.filter((r) => r.survived).length / n,
    kostPct: rounds.filter((r) => r.kost).length / n,
    openingKills: rounds.filter((r) => r.openingKill).length,
    openingDeaths: rounds.filter((r) => r.openingDeath).length,
    tradeKills: rounds.reduce((s, r) => s + r.tradeKills, 0),
    tradedDeaths: rounds.filter((r) => r.tradedDeath).length,
    clutchesWon: rounds.filter((r) => r.clutch?.won).length,
    clutchesPlayed: rounds.filter((r) => r.clutch).length,
    plants: rounds.filter((r) => r.planted).length,
    avgDistancePerRound: movement.rounds ? Math.round(movement.distance / movement.rounds) : undefined,
  };

  // ------------------------------------------------------------------ skills
  const lowSample = rounds.length < 3;
  const openingDuels = stats.openingKills + stats.openingDeaths;
  // Duels won: every kill and every death is one gunfight.
  const duelWin = kills + deaths > 0 ? kills / (kills + deaths) : 0.5;
  // Headshot % from a handful of kills is noise: pull it toward a typical 45% with 6 pseudo-kills.
  const hsAdj = (headshots + 0.45 * 6) / (kills + 6);
  const aimScore =
    100 *
    (0.25 * norm(hsAdj, 0.25, 0.65) +
      0.3 * norm(stats.kpr, 0.15, 1.1) +
      0.3 * norm(duelWin, 0.25, 0.65) +
      0.15 * (openingDuels ? stats.openingKills / openingDuels : 0.5));

  let movementScore: number;
  const movementMetrics: SkillScore["metrics"] = [];
  let movementLow = lowSample;
  if (movement.rounds > 0 && movement.alive > 0) {
    const movingPct = movement.moving / movement.alive;
    // Healthy activity band: 30%–65% of alive time spent moving.
    const activity = movingPct < 0.3 ? norm(movingPct, 0.05, 0.3) : movingPct > 0.65 ? 1 - norm(movingPct, 0.65, 0.95) * 0.6 : 1;
    const deathsWithTrack = Math.max(1, rounds.filter((r) => r.died && r.hasTrack).length);
    const badDeaths = (movement.runningDeaths + movement.staticDeaths) / deathsWithTrack;
    const verticality = norm(movement.floorsSum / movement.rounds, 1, 2.5);
    // Avoiding obvious mistakes is not enough for a top grade: how fights ended counts too,
    // since positioning decides who sees whom first.
    const raw = 100 * (0.3 * activity + 0.3 * (1 - norm(badDeaths, 0, 0.5)) + 0.1 * verticality + 0.3 * norm(duelWin, 0.2, 0.6));
    const conf = movement.rounds / (movement.rounds + 3);
    movementScore = 50 + (raw - 50) * conf;
    movementMetrics.push(
      { label: "Time moving", value: pct(movingPct) },
      { label: "Distance / round", value: `${stats.avgDistancePerRound ?? 0} m` },
      { label: "Caught running", value: String(movement.runningDeaths) },
      { label: "Predictable holds", value: String(movement.staticDeaths) },
    );
  } else {
    movementScore = 50;
    movementLow = true;
    movementMetrics.push({ label: "Movement data", value: "unavailable" });
  }

  const gameSenseScore =
    100 *
    (0.3 * norm(stats.kostPct, 0.35, 0.85) +
      0.25 * (1 - norm(stats.openingDeaths / n, 0, 0.35)) +
      0.25 * (1 - norm((crossfireDeaths + roamDeaths) / n, 0, 0.3)) +
      0.2 * norm(stats.roundsWon / n, 0.2, 0.8));

  const deathsN = Math.max(1, stats.deaths);
  const avgNearest = teamplay.nearestN ? teamplay.nearestSum / teamplay.nearestN : undefined;
  const teamplayScore =
    100 *
    // a few deaths say little about trading habits: pull toward a typical 30% with 3 pseudo-deaths
    (0.35 * norm((stats.tradedDeaths + 0.3 * 3) / (stats.deaths + 3), 0, 0.5) +
      0.25 * norm(stats.tradeKills / n, 0, 0.3) +
      0.2 * (avgNearest === undefined ? 0.5 : 1 - norm(avgNearest, 8, 25)) +
      0.2 * (1 - norm(isolatedDeaths / deathsN, 0, 0.6)));

  const avgAlive = aliveShare.n ? aliveShare.sum / aliveShare.n : 0.5;
  const survivalScore = 100 * (0.5 * norm(stats.survivalPct, 0.15, 0.6) + 0.25 * norm(stats.kd, 0.4, 1.6) + 0.25 * norm(avgAlive, 0.4, 0.9));
  // Clutches against the odds: 50 = as expected, a won 1v3 near the top, a lost 1v3 barely moves it.
  const clutchScore = clutchDelta.length ? 50 + 50 * (clutchDelta.reduce((s, d) => s + d, 0) / clutchDelta.length) : 50;

  const skill = (key: SkillKey, score: number, summary: string, metrics: SkillScore["metrics"], low = lowSample): SkillScore => {
    const s = Math.round(clamp(score, 5, 99));
    return { key, label: SKILL_LABELS[key], score: s, grade: grade(s), summary, metrics, lowConfidence: low || undefined };
  };

  const skills: SkillScore[] = [
    skill(
      "aim",
      aimScore,
      stats.kills === 0
        ? "No kills this match. Work on crosshair placement and on taking duels you're set up for."
        : `${pct(stats.headshotPct)} headshots with ${stats.kpr.toFixed(2)} kills per round.`,
      [
        { label: "Headshot %", value: pct(stats.headshotPct) },
        { label: "Kills / round", value: stats.kpr.toFixed(2) },
        { label: "Duels won", value: pct(duelWin) },
        { label: "Opening duels", value: `${stats.openingKills}W / ${stats.openingDeaths}L` },
      ],
    ),
    skill(
      "movement",
      movementScore,
      movement.rounds
        ? `Reconstructed from ${movement.rounds} round(s) of position data.`
        : "No reliable position data in these replays.",
      movementMetrics,
      movementLow,
    ),
    skill(
      "gameSense",
      gameSenseScore,
      `Had an impact (KOST) in ${pct(stats.kostPct)} of rounds; ${stats.openingDeaths} opening death(s), ${crossfireDeaths} crossfire death(s).`,
      [
        { label: "KOST", value: pct(stats.kostPct) },
        { label: "Opening deaths", value: String(stats.openingDeaths) },
        { label: "Crossfire deaths", value: String(crossfireDeaths) },
        { label: "Overextended roams", value: String(roamDeaths) },
      ],
    ),
    skill(
      "teamplay",
      teamplayScore,
      `${stats.tradedDeaths}/${stats.deaths} deaths traded, ${stats.tradeKills} trade kill(s).`,
      [
        { label: "Deaths traded", value: stats.deaths ? pct(stats.tradedDeaths / stats.deaths) : "–" },
        { label: "Trade kills", value: String(stats.tradeKills) },
        { label: "Isolated deaths", value: String(isolatedDeaths) },
        ...(avgNearest !== undefined ? [{ label: "Avg. teammate distance at death", value: `${Math.round(avgNearest)} m` }] : []),
      ],
    ),
    skill(
      "survival",
      survivalScore,
      `Survived ${pct(stats.survivalPct)} of rounds, K/D ${stats.kd.toFixed(2)}.`,
      [
        { label: "Survival", value: pct(stats.survivalPct) },
        { label: "K/D", value: stats.kd.toFixed(2) },
        { label: "Deaths", value: String(stats.deaths) },
      ],
    ),
    skill(
      "clutch",
      clutchScore,
      stats.clutchesPlayed ? `Won ${stats.clutchesWon} of ${stats.clutchesPlayed} clutch situations.` : "No clutch situations this match.",
      [{ label: "Clutches", value: `${stats.clutchesWon}/${stats.clutchesPlayed}` }],
      stats.clutchesPlayed < 2,
    ),
  ];

  const weights: Record<SkillKey, number> = { aim: 0.22, gameSense: 0.25, movement: 0.15, teamplay: 0.18, survival: 0.12, clutch: 0.08 };
  let overallRaw = 0;
  let wsum = 0;
  for (const s of skills) {
    const w = weights[s.key] * (s.lowConfidence && s.key === "clutch" ? 0.3 : 1);
    overallRaw += s.score * w;
    wsum += w;
  }
  const overall = Math.round(overallRaw / wsum);

  const ranked = selectMoments(moments, opts.maxMoments ?? 18);
  const last = match.rounds[match.rounds.length - 1];
  const report: CoachReport = {
    version: 1,
    createdAt: new Date().toISOString(),
    match: {
      matchId: match.matchId,
      map: match.map,
      gameMode: match.gameMode,
      matchType: match.matchType,
      gameVersion: match.gameVersion,
      timestamp: match.timestamp,
      teamNames: match.teamNames,
      finalScore: last ? [last.teams[0].score, last.teams[1].score] : [0, 0],
      rounds: match.rounds.length,
    },
    focus: { key: focusPlayer.key, username: focusPlayer.username, teamIndex: focusPlayer.teamIndex },
    overall,
    grade: grade(overall),
    archetype: archetype(skills, stats),
    skills,
    stats,
    rounds,
    moments: ranked,
    coach: heuristicCoach(skills, stats, ranked, focusPlayer.username),
  };
  return report;
}

/** Keep the most instructive moments: all big mistakes, the best highlights, spread over rounds. */
export function selectMoments(all: Moment[], max: number): Moment[] {
  const unique = [...new Map(all.map((m) => [m.id, m])).values()];
  const score = (m: Moment) => Math.abs(m.weight) + (m.tone === "mistake" ? 3 : m.tone === "warning" ? 1 : 0);
  const sorted = [...unique].sort((a, b) => score(b) - score(a));
  const picked: Moment[] = [];
  const perRound = new Map<number, number>();
  for (const m of sorted) {
    if (picked.length >= max) break;
    const c = perRound.get(m.roundIndex) ?? 0;
    if (c >= 3) continue;
    perRound.set(m.roundIndex, c + 1);
    picked.push(m);
  }
  return picked.sort((a, b) => a.roundIndex - b.roundIndex || a.t - b.t);
}

function archetype(skills: SkillScore[], stats: MatchStats): string {
  const by = Object.fromEntries(skills.map((s) => [s.key, s.score])) as Record<SkillKey, number>;
  if (stats.openingKills >= 2 && by.aim >= 65) return "Entry Fragger";
  if (by.teamplay >= 70 && stats.tradeKills >= 2) return "Trade Partner";
  if (by.clutch >= 75 && stats.clutchesWon > 0) return "Clutch Specialist";
  if (by.survival >= 70 && by.gameSense >= 60) return "Calculated Anchor";
  if (by.aim >= 70) return "Duelist";
  if (by.movement >= 70) return "Mobile Roamer";
  if (by.gameSense >= 65) return "Strategist";
  return "Developing Operator";
}

export function heuristicCoach(skills: SkillScore[], stats: MatchStats, moments: Moment[], username: string): CoachReport["coach"] {
  const sorted = [...skills].filter((s) => !s.lowConfidence || s.key !== "clutch").sort((a, b) => b.score - a.score);
  const best = sorted.slice(0, 2);
  const worst = sorted.slice(-2).reverse();
  const mistakes = moments.filter((m) => m.tone !== "good");
  const counts = new Map<string, number>();
  for (const m of mistakes) counts.set(m.title, (counts.get(m.title) ?? 0) + 1);
  const recurring = [...counts].sort((a, b) => b[1] - a[1])[0];
  return {
    summary: `${username} finished with ${stats.kills} kills and ${stats.deaths} deaths (K/D ${stats.kd.toFixed(2)}) over ${stats.rounds} round(s). Strongest area: ${best[0]?.label.toLowerCase() ?? "n/a"}. ${
      recurring ? `The most common problem was "${recurring[0]}" (${recurring[1]}×).` : "No repeated mistakes stood out."
    }`,
    strengths: best.map((s) => `${s.label}: ${s.summary}`),
    focusAreas: worst.map((s) => `${s.label}: ${s.summary}`),
    plan: worst.map((s) => ({ title: `Improve ${s.label.toLowerCase()}`, detail: PLAN[s.key] })),
    source: "heuristic",
  };
}

const PLAN: Record<SkillKey, string> = {
  aim: "10 minutes of crosshair-placement practice before each session (in a custom game on your main maps, keep your crosshair at head height on common angles). Take fewer 50/50 duels and more duels where the enemy has to swing into you.",
  movement: "Each round, decide where you're going before you sprint. Walk into contested rooms. After every engagement, take a new angle instead of re-peeking the same one.",
  gameSense: "After each death, ask yourself what information you had. Count enemies alive before you swing, and on attack, plan your plant spot by the 1:00 mark.",
  teamplay: "Play within 10 m of a teammate when you expect contact. Call your intentions ('I'm swinging main') so a teammate can trade or support you.",
  survival: "Value your life over a risky kill: if you lose the first exchange, retreat and heal. Use drones and cameras before entering rooms.",
  clutch: "In clutch situations, slow down: break line of sight, isolate one enemy at a time, and use the timer or the objective to make enemies come to you.",
};

export type { FeedbackEvent };
