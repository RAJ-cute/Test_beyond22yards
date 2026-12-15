import type { MatchSimulationParams, StrategicDecision, StrategicMatchSession } from "@ifm/simulation-core";
import { careerCalendarYear, completeCareerPreseason, projectMatchSocialPosts, projectRevealedMatchSocialPosts } from "@ifm/simulation-core";
import { Router } from "express";
import { nanoid } from "nanoid";
import { advanceStrategicMatch, validateStrategicDecision, commentaryFor, computeBatterPhase, computeDewFactor, computePressureIndex, computeWinProbability, rebuildPlayerSeasonStats, decideTossChoice, generate20OverRotation, generatePitchState, getVenueByFranchiseId, getVenueById, IPL_VENUES, MatchEngine, phaseForOver, selectOptimalPlayingXI, selectOptimalPlayingXIWithFormRotation, simulateBall, sortIntoTacticalBattingOrder, updatePlayerSeasonStatsFromMatch, updatePlayoffsFromStandings, validatePlayingXI } from "@ifm/simulation-core";
import { computeSeasonStandings } from "../season/routes";
import { isCareerPlayerAvailable } from "@ifm/simulation-core";
import type {
  BallEvent,
  BattingScorecardEntry,
  BowlingScorecardEntry,
  FallOfWicket,
  FixtureMatch,
  Franchise,
  Highlight,
  HighlightType,
  InningsState,
  ManhattanEntry,
  MatchAward,
  MatchState,
  Partnership,
  Player,
  PressEvent,
  PressQuestionOption,
  PressTone,
  RequiredRunRateEntry,
  TossResult,
  VenueProfile,
  WormEntry,
} from "@ifm/types";
import { store } from "../../store";
import { eventBus } from "../../events/bus";

export const matchesRouter = Router();

const VENUES = ["Chinnaswamy-style Stadium", "Wankhede-style Arena", "Chepauk-style Ground", "Kotla-style Stadium"];
const PITCHES: MatchState["pitchType"][] = ["Batting", "Balanced", "Bowling", "Spin-friendly"];
const WEATHERS: MatchState["weather"][] = ["Clear", "Overcast", "Humid", "Dewy"];
const TOTAL_OVERS = 20;

function pickBattingOrder(squad: Player[]): Player[] {
  const getSubRoleTier = (p: Player): number => {
    const sr = p.subRole || "";
    const tags = p.tags ?? [];
    if (sr === "OPENER" || sr === "WK_OPENER" || tags.includes("Powerplay Smasher") || p.role === "Opening Batter") return 1;
    if (sr === "MIDDLE_ORDER" || tags.includes("Anchor") || p.role === "Top-Order Batter" || p.role === "Middle-Order Batter") return 2;
    if (sr === "FINISHER" || tags.includes("Finisher") || p.role === "Finisher") return 3;
    if (p.role === "All-Rounder" || p.role === "Wicketkeeper-Batter") return 4;
    return 5; // Bowlers
  };

  const sorted = [...squad].sort((a, b) => {
    const tierA = getSubRoleTier(a);
    const tierB = getSubRoleTier(b);
    if (tierA !== tierB) return tierA - tierB;
    return b.ratings.batting - a.ratings.batting;
  });

  return sorted.slice(0, 11);
}

function pickBowlers(squad: Player[]): Player[] {
  const bowlers = squad.filter((p) => p.role === "Pace Bowler" || p.role === "Spin Bowler" || p.role === "All-Rounder");
  const list = bowlers.length >= 5 ? bowlers : [...bowlers, ...squad].slice(0, 6);
  return list.sort((a, b) => b.ratings.bowling - a.ratings.bowling);
}

/** Phase & SubRole-aware bowler rotation — max ~4 overs each, avoids back-to-back overs. */
function assignOvers(bowlers: Player[], totalOvers: number): Player[] {
  const maxPerBowler = Math.ceil(totalOvers / 5);
  const counts: Record<string, number> = {};
  bowlers.forEach((b) => (counts[b.id] = 0));
  const assignment: Player[] = [];
  let lastBowlerId: string | null = null;

  for (let over = 0; over < totalOvers; over++) {
    const phase = phaseForOver(over);
    let candidates = bowlers.filter((b) => counts[b.id] < maxPerBowler);
    if (candidates.length === 0) candidates = bowlers;
    const nonRepeat = candidates.filter((b) => b.id !== lastBowlerId);
    const pool = nonRepeat.length > 0 ? nonRepeat : candidates;

    pool.sort((a, b) => {
      const getPhaseBonus = (p: Player) => {
        const sr = p.subRole || "";
        const tags = p.tags ?? [];
        if (phase === "Powerplay" && (sr === "POWERPLAY_PACER" || tags.includes("Powerplay Pacer"))) return 20;
        if (phase === "Middle" && (sr === "MYSTERY_SPINNER" || sr === "WRIST_SPINNER" || p.role === "Spin Bowler")) return 20;
        if (phase === "Death" && (sr === "DEATH_BOWLER" || tags.includes("Death Specialist"))) return 25;
        return 0;
      };

      const scoreA = a.ratings.bowling + getPhaseBonus(a) - counts[a.id] * 15;
      const scoreB = b.ratings.bowling + getPhaseBonus(b) - counts[b.id] * 15;
      return scoreB - scoreA;
    });

    const chosen = pool[0];
    assignment.push(chosen);
    counts[chosen.id]++;
    lastBowlerId = chosen.id;
  }
  return assignment;
}

function formatOvers(legalBalls: number): number {
  return Math.floor(legalBalls / 6) + (legalBalls % 6) / 10;
}

function mkHighlight(type: HighlightType, over: number, ballInOver: number, playerId: string, description: string, inningsIndex: number): Highlight {
  return { id: nanoid(8), type, over, ballInOver, playerId, description, inningsIndex };
}

interface InningsResult {
  innings: InningsState;
  highlights: Highlight[];
}

function simulateInnings(params: {
  battingSquad: Player[];
  bowlingSquad: Player[];
  battingFranchiseId: string;
  bowlingFranchiseId: string;
  matchSeed: string;
  target: number | null;
  isKnockout: boolean;
  inningsIndex: number;
  bowlingOrderOverride?: string[];
  pitchType?: MatchState["pitchType"];
  weather?: MatchState["weather"];
  venueProfile?: VenueProfile;
}): InningsResult {
  const { battingSquad, bowlingSquad, battingFranchiseId, bowlingFranchiseId, matchSeed, target, isKnockout, inningsIndex, bowlingOrderOverride, pitchType = "Balanced", weather = "Clear", venueProfile } = params;

  const venue = venueProfile ?? getVenueByFranchiseId(battingFranchiseId);
  const pitchState = generatePitchState(venue, matchSeed);
  const dew = computeDewFactor(venue, inningsIndex);
  const isHomeBatter = venue.homeTeamIds.includes(battingFranchiseId);
  const isHomeBowler = venue.homeTeamIds.includes(bowlingFranchiseId);

  // Preserve the exact 1-11 batting order passed in squad
  const order = battingSquad.slice(0, 11);

  // Use user's custom bowling rotation or 20-over assignment if provided, otherwise auto-pick tactical 20-over plan
  let overBowlers: Player[];
  const squadMap = new Map(bowlingSquad.map((p) => [p.id, p]));
  if (bowlingOrderOverride && bowlingOrderOverride.length === TOTAL_OVERS) {
    const mapped = bowlingOrderOverride.map((id) => squadMap.get(id)).filter(Boolean) as Player[];
    if (mapped.length === TOTAL_OVERS) {
      overBowlers = mapped;
    } else {
      const generated = generate20OverRotation(bowlingSquad, pitchType as any);
      overBowlers = generated.map((id) => squadMap.get(id)).filter(Boolean) as Player[];
    }
  } else {
    const generated = generate20OverRotation(bowlingSquad, pitchType as any);
    overBowlers = generated.map((id) => squadMap.get(id)).filter(Boolean) as Player[];
    if (overBowlers.length < TOTAL_OVERS) {
      const fallback = bowlingSquad.slice(0, 5);
      overBowlers = Array.from({ length: TOTAL_OVERS }, (_, i) => fallback[i % fallback.length]);
    }
  }

  const battingScorecard: Record<string, BattingScorecardEntry> = {};
  order.forEach((p, i) => {
    battingScorecard[p.id] = { playerId: p.id, runs: 0, ballsFaced: 0, fours: 0, sixes: 0, strikeRate: 0, dismissal: "not out", dismissedByBowlerId: null, battingPosition: i + 1 };
  });

  const balls: BallEvent[] = [];
  const highlights: Highlight[] = [];
  const fallOfWickets: FallOfWicket[] = [];
  const partnerships: Partnership[] = [];
  const bowlerWicketStreak: Record<string, number> = {};

  const recentOutcomesWindow: string[] = [];
  const bowlerLastOverRunsMap: Record<string, number> = {};
  const bowlerGotWicketLastOverMap: Record<string, boolean> = {};
  const bowlerRunsInCurrentOverMap: Record<string, number> = {};
  const bowlerWicketInCurrentOverMap: Record<string, boolean> = {};

  let totalRuns = 0;
  let wickets = 0;
  let momentum = 0;
  let strikerIdx = 0;
  let nonStrikerIdx = 1;
  let nextBatterIdx = 2;
  const extras = { wides: 0, noBalls: 0, byes: 0, legByes: 0, total: 0 };

  let currentPartnership: Partnership = {
    wicketNumber: 1, batter1Id: order[0].id, batter2Id: order[1].id, runs: 0, balls: 0, startOver: 0, endOver: null, brokenBy: null,
  };

  const maxWickets = Math.max(1, order.length - 1);

  outer: for (let over = 0; over < TOTAL_OVERS; over++) {
    const bowler = overBowlers[over];
    const bowlerOversBowledSoFar = overBowlers.slice(0, over).filter((b) => b.id === bowler.id).length;
    const phase = phaseForOver(over);
    let legalBallsThisOver = 0;

    for (let ballNo = 0; legalBallsThisOver < 6; ballNo++) {
      if (wickets >= maxWickets) break outer;
      if (target !== null && totalRuns >= target) break outer;

      const striker = order[strikerIdx];
      const nonStriker = order[nonStrikerIdx];
      const oversCompleted = over + legalBallsThisOver / 6;
      const oversRemaining = TOTAL_OVERS - oversCompleted;
      const currentRunRate = oversCompleted > 0 ? totalRuns / oversCompleted : 0;
      const requiredRunRate = target !== null ? Math.max(0, target - totalRuns) / Math.max(0.05, oversRemaining) : currentRunRate;

      const pressure = computePressureIndex({ requiredRunRate, currentRunRate, wicketsInHand: maxWickets - wickets, oversRemaining, isKnockout });
      const seed = `${matchSeed}:${over}:${ballNo}`;

      const recentWicketsInWindow = recentOutcomesWindow.filter((o) => o === "W").length;
      const batterPhase = computeBatterPhase(battingScorecard[striker.id].ballsFaced, striker.ratings.batting);
      const overInSpell = overBowlers.slice(0, over + 1).filter((b) => b.id === bowler.id).length;
      const bowlerLastOverRuns = bowlerLastOverRunsMap[bowler.id] ?? 0;
      const bowlerGotWicketLastOver = bowlerGotWicketLastOverMap[bowler.id] ?? false;

      const isEliteBatter = striker.ratings.overall >= 85 || striker.ratings.batting >= 85;
      const isEliteBowler = bowler.ratings.overall >= 85 || bowler.ratings.bowling >= 85;
      const inPeakSequence = striker.ratings.overall >= 88 && battingScorecard[striker.id].ballsFaced >= 25 && ballNo % 5 === 0;

      const ballCtx = {
        phase,
        batter: striker,
        bowler,
        momentum,
        pressure,
        bowlerOversBowled: bowlerOversBowledSoFar,
        batterBallsFaced: battingScorecard[striker.id].ballsFaced,
        pitch: { pitchType: pitchState.effectivePitchType, weather },
        batterPhase,
        partnershipRuns: currentPartnership.runs,
        recentWicketsInWindow,
        currentInningsRuns: totalRuns,
        currentWickets: wickets,
        overNumber: over,
        ballInOver: ballNo,
        overInSpell,
        bowlerLastOverRuns,
        bowlerGotWicketLastOver,
        requiredRunRate: target !== null ? requiredRunRate : null,
        target,
        isChasing: target !== null,
        isEliteBatter,
        isEliteBowler,
        inPeakSequence,
        venueId: venue.id,
        squareBoundaryAvg: venue.squareBoundaryAvg,
        altitudeMetres: venue.altitudeMetres,
        dewActive: dew.active && over >= 12,
        dewSeverity: dew.severity,
        pitchCracks: pitchState.cracks,
        humidityBase: venue.humidityBase,
        isHomeBatter,
        isHomeBowler,
      };

      const resolution = simulateBall(ballCtx as any, seed);

      momentum = resolution.newMomentum;
      const teamRunsThisBall = resolution.batRuns + resolution.extraRuns;
      totalRuns += teamRunsThisBall;
      recentOutcomesWindow.push(resolution.outcome);
      if (recentOutcomesWindow.length > 12) recentOutcomesWindow.shift();

      bowlerRunsInCurrentOverMap[bowler.id] = (bowlerRunsInCurrentOverMap[bowler.id] ?? 0) + teamRunsThisBall;

      if (resolution.isExtraDelivery) {
        if (resolution.outcome === "WD") extras.wides++;
        if (resolution.outcome === "NB") extras.noBalls++;
        extras.total += resolution.extraRuns;
        currentPartnership.runs += resolution.extraRuns;
      } else {
        legalBallsThisOver++;
        battingScorecard[striker.id].ballsFaced++;

        if (resolution.outcome === "B") extras.byes++;
        if (resolution.outcome === "LB") extras.legByes++;
        if (resolution.outcome === "B" || resolution.outcome === "LB") extras.total += resolution.extraRuns;

        const runsBefore = battingScorecard[striker.id].runs;
        if (resolution.outcome !== "B" && resolution.outcome !== "LB") {
          battingScorecard[striker.id].runs += resolution.batRuns;
          if (resolution.outcome === "4") battingScorecard[striker.id].fours++;
          if (resolution.outcome === "6") battingScorecard[striker.id].sixes++;
        }

        currentPartnership.balls++;
        currentPartnership.runs += teamRunsThisBall;

        if (runsBefore < 50 && battingScorecard[striker.id].runs >= 50) {
          highlights.push(mkHighlight("Fifty", over, legalBallsThisOver, striker.id, `${striker.name} brings up a well-made fifty.`, inningsIndex));
        }
        if (runsBefore < 100 && battingScorecard[striker.id].runs >= 100) {
          highlights.push(mkHighlight("Hundred", over, legalBallsThisOver, striker.id, `${striker.name} raises the bat for a magnificent century!`, inningsIndex));
        }
        if (resolution.outcome === "6") {
          highlights.push(mkHighlight("Six", over, legalBallsThisOver, striker.id, `${striker.name} launches one into the stands.`, inningsIndex));
        } else if (resolution.outcome === "4") {
          highlights.push(mkHighlight("Four", over, legalBallsThisOver, striker.id, `${striker.name} finds the gap for four.`, inningsIndex));
        }

        if (resolution.isWicket) {
          wickets++;
          bowlerWicketInCurrentOverMap[bowler.id] = true;
          const dismissalType = resolution.dismissalType!;
          battingScorecard[striker.id].dismissal = dismissalType;

          if (dismissalType !== "Run Out") {
            battingScorecard[striker.id].dismissedByBowlerId = bowler.id;
            bowlerWicketStreak[bowler.id] = (bowlerWicketStreak[bowler.id] ?? 0) + 1;
            if (bowlerWicketStreak[bowler.id] >= 3) {
              highlights.push(mkHighlight("HatTrick", over, legalBallsThisOver, bowler.id, `HAT-TRICK! ${bowler.name} claims three in three!`, inningsIndex));
              bowlerWicketStreak[bowler.id] = 0;
            }
          } else {
            bowlerWicketStreak[bowler.id] = 0;
          }

          highlights.push(mkHighlight(
            dismissalType === "Run Out" ? "RunOut" : "Wicket",
            over, legalBallsThisOver, striker.id, commentaryFor(resolution, striker, bowler, ballCtx as any), inningsIndex
          ));

          fallOfWickets.push({ wicketNumber: wickets, teamScore: totalRuns, over, batterOutId: striker.id });
          currentPartnership.endOver = over;
          currentPartnership.brokenBy = "wicket";
          partnerships.push(currentPartnership);

          if (nextBatterIdx <= order.length - 1 && wickets < maxWickets) {
            strikerIdx = nextBatterIdx;
            currentPartnership = { wicketNumber: wickets + 1, batter1Id: order[nonStrikerIdx].id, batter2Id: order[strikerIdx].id, runs: 0, balls: 0, startOver: over, endOver: null, brokenBy: null };
            nextBatterIdx++;
          }
        } else if (resolution.outcome === "1" || resolution.outcome === "3" || resolution.outcome === "B" || resolution.outcome === "LB") {
          [strikerIdx, nonStrikerIdx] = [nonStrikerIdx, strikerIdx];
        }
      }

      balls.push({
        over, ballInOver: ballNo + 1, legalBallInOver: legalBallsThisOver,
        bowlerId: bowler.id, batterId: striker.id, nonStrikerId: nonStriker.id,
        outcome: resolution.outcome, runs: resolution.batRuns, extraRuns: resolution.extraRuns,
        isWicket: resolution.isWicket, dismissalType: resolution.dismissalType,
        commentary: commentaryFor(resolution, striker, bowler, ballCtx as any), momentumAfter: Math.round(momentum),
        teamScoreAfter: totalRuns, wicketsAfter: wickets,
        winProbabilityBattingTeam: computeWinProbability({ battingTeamScore: totalRuns, battingWicketsLost: wickets, oversCompleted: over + legalBallsThisOver / 6, totalOvers: TOTAL_OVERS, target, momentum }),
        wagonWheelAngle: resolution.wagonWheelAngle,
      });

      if (wickets >= maxWickets) break outer;
    }

    bowlerLastOverRunsMap[bowler.id] = bowlerRunsInCurrentOverMap[bowler.id] ?? 0;
    bowlerGotWicketLastOverMap[bowler.id] = bowlerWicketInCurrentOverMap[bowler.id] ?? false;
    bowlerRunsInCurrentOverMap[bowler.id] = 0;
    bowlerWicketInCurrentOverMap[bowler.id] = false;

    [strikerIdx, nonStrikerIdx] = [nonStrikerIdx, strikerIdx];
  }

  if (!currentPartnership.endOver) {
    currentPartnership.endOver = balls.length > 0 ? balls[balls.length - 1].over : 0;
    currentPartnership.brokenBy = "innings-end";
    partnerships.push(currentPartnership);
  }

  const highestBattedPosition = Math.min(order.length, wickets + 2);
  Object.values(battingScorecard).forEach((entry) => {
    entry.strikeRate = entry.ballsFaced > 0 ? +((entry.runs / entry.ballsFaced) * 100).toFixed(1) : 0;
    if (entry.battingPosition > highestBattedPosition && entry.ballsFaced === 0 && entry.runs === 0) {
      entry.dismissal = "did not bat";
    }
  });

  const { bowlingScorecard, manhattan, worm, requiredRunRateProgression } = deriveFromBallLog(balls, target);
  const oversBowledTotal = balls.filter((b) => b.outcome !== "WD" && b.outcome !== "NB").length / 6;

  const innings: InningsState = {
    battingFranchiseId, bowlingFranchiseId, balls, totalRuns, wickets,
    oversBowled: +oversBowledTotal.toFixed(1),
    extras,
    battingScorecard: Object.values(battingScorecard).sort((a, b) => a.battingPosition - b.battingPosition),
    bowlingScorecard, partnerships, fallOfWickets, manhattan, worm,
    requiredRunRateProgression,
  };

  return { innings, highlights };
}

function deriveFromBallLog(balls: BallEvent[], target: number | null) {
  const bowlingMap: Record<string, BowlingScorecardEntry> = {};
  const legalBallsByBowlerOver: Record<string, Record<number, number>> = {};
  const chargedRunsByBowlerOver: Record<string, Record<number, number>> = {};

  for (const b of balls) {
    if (!bowlingMap[b.bowlerId]) {
      bowlingMap[b.bowlerId] = { playerId: b.bowlerId, overs: 0, maidens: 0, runsConceded: 0, wickets: 0, economy: 0, dots: 0, wides: 0, noBalls: 0 };
    }
    const entry = bowlingMap[b.bowlerId];

    if (b.outcome === "WD") { entry.wides++; entry.runsConceded += b.extraRuns; continue; }
    if (b.outcome === "NB") { entry.noBalls++; entry.runsConceded += b.extraRuns; continue; }

    legalBallsByBowlerOver[b.bowlerId] ??= {};
    legalBallsByBowlerOver[b.bowlerId][b.over] = (legalBallsByBowlerOver[b.bowlerId][b.over] ?? 0) + 1;

    const chargedRuns = b.outcome === "B" || b.outcome === "LB" ? 0 : b.runs;
    entry.runsConceded += chargedRuns;
    if (b.outcome === "0" || b.outcome === "W" || b.isWicket) entry.dots++;
    if (b.isWicket && b.dismissalType !== "Run Out") entry.wickets++;

    chargedRunsByBowlerOver[b.bowlerId] ??= {};
    chargedRunsByBowlerOver[b.bowlerId][b.over] = (chargedRunsByBowlerOver[b.bowlerId][b.over] ?? 0) + chargedRuns;
  }

  for (const bowlerId of Object.keys(bowlingMap)) {
    const oversMap = legalBallsByBowlerOver[bowlerId] ?? {};
    const totalLegalBalls = Object.values(oversMap).reduce((s, n) => s + n, 0);
    const entry = bowlingMap[bowlerId];
    entry.overs = formatOvers(totalLegalBalls);
    entry.economy = entry.overs > 0 ? +(entry.runsConceded / entry.overs).toFixed(2) : 0;

    const runsMap = chargedRunsByBowlerOver[bowlerId] ?? {};
    entry.maidens = Object.entries(oversMap).filter(([overIdx, legalCount]) => legalCount === 6 && (runsMap[Number(overIdx)] ?? 0) === 0).length;
  }

  const overIndices = Array.from(new Set(balls.map((b) => b.over))).sort((a, b) => a - b);
  const manhattan: ManhattanEntry[] = overIndices.map((over) => {
    const overBalls = balls.filter((b) => b.over === over);
    return { over: over + 1, runs: overBalls.reduce((s, b) => s + b.runs + b.extraRuns, 0), wickets: overBalls.filter((b) => b.isWicket).length };
  });

  const worm: WormEntry[] = [];
  let cumulative = 0;
  for (const m of manhattan) {
    cumulative += m.runs;
    worm.push({ over: m.over, cumulativeRuns: cumulative });
  }

  const requiredRunRateProgression: RequiredRunRateEntry[] = [];
  if (target !== null) {
    for (const w of worm) {
      const oversRemaining = Math.max(0.01, TOTAL_OVERS - w.over);
      const runsNeeded = Math.max(0, target - w.cumulativeRuns);
      requiredRunRateProgression.push({ over: w.over, requiredRunRate: +(runsNeeded / oversRemaining).toFixed(2), currentRunRate: +(w.cumulativeRuns / w.over).toFixed(2) });
    }
  }

  return { bowlingScorecard: Object.values(bowlingMap), manhattan, worm, requiredRunRateProgression };
}

function strategicSessions() {
  return store.world.strategicMatches ??= {};
}

function playStrategicMatch(session: StrategicMatchSession, automate = false) {
  const result = advanceStrategicMatch(session, automate);
  if (result.match) finishMatch(result.match, session);
  else {
    strategicSessions()[session.id] = { ...session, timeout: result.timeout };
    store.persist();
  }
  return result;
}

matchesRouter.get("/strategic/active", (req, res) => {
  const session = Object.values(strategicSessions()).find(item => item.fixtureId === req.query.fixtureId);
  res.json({ id: session?.id ?? null });
});

matchesRouter.post("/:id/strategic", (req, res) => {
  const session = strategicSessions()[req.params.id];
  if (!session?.timeout) {
    const match = store.matches[req.params.id];
    return match ? res.json({ match }) : res.status(404).json({ error: "Match in progress not found" });
  }
  const timeout = session.timeout;
  if (req.body?.key !== timeout.key) return res.json({ id: session.id, timeout, coachId: session.coachId });
  const decision: StrategicDecision = {
    battingOrder: session.coachId === timeout.battingFranchiseId ? req.body.battingOrder : undefined,
    bowlingPlan: session.coachId === timeout.bowlingFranchiseId ? req.body.bowlingPlan : undefined,
  };
  const error = validateStrategicDecision(timeout, decision);
  if (error) return res.status(400).json({ error });
  return res.json(playStrategicMatch({
    ...session,
    decisions: { ...session.decisions, [timeout.key]: decision },
  }));
});

matchesRouter.post("/", (req, res) => {
  if (req.body?.careerId && req.headers?.["x-career-id"] && req.body.careerId !== req.headers["x-career-id"])
    return res.status(403).json({ error: "Match career does not match the active session." });
  const requestedCareer = req.body?.careerId || req.headers?.["x-career-id"];
  const activeCareer = typeof requestedCareer === "string" ? store.careers[requestedCareer] : Object.values(store.careers)[0];
  let lifecycle = activeCareer ? store.careerWorlds[activeCareer.id] : undefined;
  // A concluded career auction leaves the save in preseason so its final squad
  // checks can still run. Starting the first scheduled match is an explicit
  // request to begin the season, so run that same validation here instead of
  // exposing a stale "Play Match" button that always returns 409.
  if (activeCareer && lifecycle?.phase === "preseason") {
    try {
      const preseason = completeCareerPreseason(store.world, activeCareer.id);
      store.replaceWorld(preseason.world);
      lifecycle = store.careerWorlds[activeCareer.id];
    } catch (error) {
      return res.status(409).json({ error: error instanceof Error ? `Preseason validation failed: ${error.message}` : "Preseason validation failed. Complete squad setup before playing." });
    }
  }
  if (lifecycle && lifecycle.phase !== "season_active") return res.status(409).json({ error: "Matches cannot start during the offseason" });
  if (lifecycle && req.body?.seasonNumber !== undefined && Number(req.body.seasonNumber) !== activeCareer.currentSeason)
    return res.status(409).json({ error: "Cannot start a match for an archived season" });

  const {
    homeFranchiseId,
    awayFranchiseId,
    seasonNumber,
    isKnockout,
    fixtureId,
    userPlayingXI,
    userPlayingXIPlayers,
    userNominatedSubstitutes,
    bowlingOrder,
    userFranchiseId: userFranchiseIdReq,
    pitchType: pitchTypeReq,
    weather: weatherReq,
    userCaptainId,
    userWicketkeeperId,
  } = req.body as {
    homeFranchiseId?: string;
    awayFranchiseId?: string;
    seasonNumber?: number;
    isKnockout?: boolean;
    fixtureId?: string;
    userPlayingXI?: string[];
    userPlayingXIPlayers?: Player[];
    userNominatedSubstitutes?: string[];
    bowlingOrder?: string[];
    userFranchiseId?: string;
    pitchType?: MatchState["pitchType"];
    weather?: MatchState["weather"];
    userCaptainId?: string;
    userWicketkeeperId?: string;
  };
  const home = homeFranchiseId ? store.franchises[homeFranchiseId] : undefined;
  const away = awayFranchiseId ? store.franchises[awayFranchiseId] : undefined;
  if (!home || !away) return res.status(400).json({ error: "Unknown franchise id(s)" });
  const currentSchedule = activeCareer ? store.schedules[`${activeCareer.id}:${activeCareer.currentSeason}`] : undefined;
  const currentFixture = currentSchedule?.fixtures.find(f => fixtureId ? f.id === fixtureId
    : f.status === "scheduled" && f.homeFranchiseId === home.id && f.awayFranchiseId === away.id);
  if (currentFixture?.status === "completed" && currentFixture.homeFranchiseId === home.id && currentFixture.awayFranchiseId === away.id && currentFixture.matchId && store.matches[currentFixture.matchId]) {
    return res.json({match: store.matches[currentFixture.matchId]});
  }
  if (lifecycle?.universe && (!currentFixture || currentFixture.status !== "scheduled"
    || currentFixture.homeFranchiseId !== home.id || currentFixture.awayFranchiseId !== away.id))
    return res.status(409).json({ error: "A scheduled fixture for these franchises in the current career season is required." });
  const fixtureDate = new Date(Date.UTC(careerCalendarYear(seasonNumber ?? activeCareer?.currentSeason ?? 2027), 3, Math.max(1, currentFixture?.matchDay || 1))).toISOString().slice(0, 10);
  const selectionWorld = store.exportWorld();
  const available = (p: Player) => !activeCareer || isCareerPlayerAvailable(selectionWorld, activeCareer.id, p.id, fixtureDate);
  // All selections, including Impact alternatives, must resolve to signed,
  // server-authoritative players. Client fitness/ratings cannot bypass a duty window.
  const namedSelection: any[] = [
    ...(Array.isArray(userPlayingXI) ? userPlayingXI : []), ...(Array.isArray(userPlayingXIPlayers) ? userPlayingXIPlayers : []),
    ...(Array.isArray(userNominatedSubstitutes) ? userNominatedSubstitutes : []),
  ];
  const dualSelections = [req.body.userDualSetup, req.body.homeDualSetup, req.body.awayDualSetup];
  for (const dual of dualSelections) for (const setup of [dual?.battingFirst, dual?.bowlingFirst]) {
    if (!setup) continue;
    if (!Array.isArray(setup.xiPlayerIds) || setup.xiPlayerIds.length !== 11 || new Set(setup.xiPlayerIds).size !== 11)
      return res.status(400).json({error: "Each toss-scenario XI must contain exactly eleven different players."});
    if (setup.captainId && !setup.xiPlayerIds.includes(setup.captainId))
      return res.status(400).json({error: "The scenario captain must belong to that scenario's playing XI."});
    if (setup.wicketkeeperId && !setup.xiPlayerIds.includes(setup.wicketkeeperId))
      return res.status(400).json({error: "The scenario wicketkeeper must belong to that scenario's playing XI."});
  }
  for (const dual of dualSelections) for (const setup of [dual?.battingFirst, dual?.bowlingFirst]) {
    if (!setup) continue;
    namedSelection.push(...(Array.isArray(setup.xiPlayerIds) ? setup.xiPlayerIds : []));
    namedSelection.push(...(Array.isArray(setup.bowlingOrder) ? setup.bowlingOrder : []));
    for (const key of ["captainId", "wicketkeeperId", "defendBowlerId", "chaseBatterId", "collapseAnchorId"]) if (setup[key]) namedSelection.push(setup[key]);
  }
  for (const requested of namedSelection) {
    const identity = typeof requested === "string" ? requested : requested?.id;
    const name = typeof requested === "object" ? requested?.name : identity;
    const normalized = String(name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    const player = store.players[identity] || Object.values(store.players).find(p => p.name.toLowerCase().replace(/[^a-z0-9]/g, "") === normalized);
    if (!player || ![home.id, away.id].includes(player.franchiseId || "") || !store.franchises[player.franchiseId!].squadPlayerIds.includes(player.id))
      return res.status(400).json({ error: "Selected players must belong to the signed match squads." });
    if (!available(player)) return res.status(409).json({ error: `${player.name} is unavailable on ${fixtureDate}. Select an eligible replacement.` });
  }

  // Prevent save-scumming & stat stacking on completed fixtures
  if (fixtureId) {
    for (const sched of Object.values(store.schedules)) {
      const existing = sched?.fixtures.find((f) => f.id === fixtureId);
      if (existing && existing.status === "completed") {
        return res.status(400).json({ error: "Fixture is already completed." });
      }
    }
  }

  const venueProfile = getVenueByFranchiseId(home.id);
  const venue = venueProfile.name;
  // Server-authoritative pitch and weather (bypassing client tampering)
  const pitchType = venueProfile.pitchBias;
  const weather = WEATHERS[Math.floor(Math.random() * WEATHERS.length)];

  // Build squads — strictly preserve user's custom XI & batting order (1–11)
  const resolveSquad = (
    franchise: typeof home,
    customXI?: string[],
    customBowlingOrder?: string[],
    customXIPlayers?: Player[]
  ): { squad: Player[]; bowlingOrder?: string[] } => {
    const fullSquad = (franchise.squadPlayerIds || [])
      .map((id) => store.players[id])
      .filter((p): p is Player => !!p && p.franchiseId === franchise.id && available(p)) as Player[];

    const allFranchisePlayers = fullSquad.length >= 11
      ? fullSquad
      : Object.values(store.players).filter((p) => p.franchiseId === franchise.id && franchise.squadPlayerIds.includes(p.id) && available(p));

    const playerPool = allFranchisePlayers.length > 0 ? allFranchisePlayers : fullSquad;
    if (customXIPlayers && (!Array.isArray(customXIPlayers) || customXIPlayers.length !== 11)) throw new Error("A submitted playing XI must contain exactly 11 players.");
    if (customXI && (!Array.isArray(customXI) || customXI.length !== 11)) throw new Error("A submitted playing XI must contain exactly 11 players.");

    // 1. Direct player objects passed with custom batting order (1–11)
    if (customXIPlayers && Array.isArray(customXIPlayers) && customXIPlayers.length === 11) {
      const trustedXi = customXIPlayers.map(p => playerPool.find(server => server.id === p.id || server.name.toLowerCase() === p.name?.toLowerCase())).filter(Boolean) as Player[];
      if (trustedXi.length !== 11 || new Set(trustedXi.map(p => p.id)).size !== 11) throw new Error("The selected XI must contain 11 distinct signed, available players for this franchise.");
      const xiIds = new Set(trustedXi.map((p) => p.id));
      const bench = playerPool.filter((p) => !xiIds.has(p.id));
      return { squad: [...trustedXi, ...bench], bowlingOrder: customBowlingOrder };
    }

    // 2. Custom ID array lookup (matching by ID, name, or normalized name)
    if (customXI && Array.isArray(customXI) && customXI.length >= 11) {
      const xi = customXI
        .slice(0, 11)
        .map((id) => {
          if (!id) return null;
          const poolMatch = playerPool.find((p) => p.id === id);
          if (poolMatch) return poolMatch;
          const lowerId = id.toLowerCase();
          return (
            playerPool.find(
              (p) =>
                p.id.toLowerCase() === lowerId ||
                p.name.toLowerCase() === lowerId ||
                p.name.toLowerCase().replace(/[^a-z]/g, "") === lowerId.replace(/[^a-z]/g, "")
            ) || null
          );
        })
        .filter(Boolean) as Player[];

      if (xi.length === 11) {
        if (new Set(xi.map(p => p.id)).size !== 11) throw new Error("The selected XI must contain 11 distinct players.");
        const xiIds = new Set(xi.map((p) => p.id));
        const bench = playerPool.filter((p) => !xiIds.has(p.id));
        return { squad: [...xi, ...bench], bowlingOrder: customBowlingOrder };
      } else if (xi.length > 0) {
        throw new Error("The selected XI contains an unsigned or unavailable player for this franchise.");
      } else {
        throw new Error("The selected XI could not be resolved to signed players.");
      }
    }

    const auto = selectOptimalPlayingXI(allFranchisePlayers.length >= 6 ? allFranchisePlayers : fullSquad, pitchType);
    const autoXIIds = new Set(auto.xi.map((p) => p.id));
    const autoBench = playerPool.filter((p) => !autoXIIds.has(p.id));
    return { squad: [...auto.xi, ...autoBench] as any, bowlingOrder: auto.bowlingOrder };
  };

  // Robustly detect which team (home or away) the user is playing as
  const cleanStr = (s?: string) => (s || "").toLowerCase().replace(/^franchise-/, "").replace(/[^a-z0-9]/g, "");
  const uNorm = cleanStr(userFranchiseIdReq);
  const hNorm = cleanStr(home.id);
  const aNorm = cleanStr(away.id);
  const hShort = cleanStr(home.shortName);
  const aShort = cleanStr(away.shortName);
  const hName = cleanStr(home.name);
  const aName = cleanStr(away.name);

  let isHomeUser = Boolean(uNorm && (uNorm === hNorm || uNorm === hShort || hName.includes(uNorm) || (uNorm.length >= 3 && hShort.includes(uNorm))));
  let isAwayUser = Boolean(uNorm && (uNorm === aNorm || uNorm === aShort || aName.includes(uNorm) || (uNorm.length >= 3 && aShort.includes(uNorm))));

  // If userFranchiseId didn't match directly, infer from the players in userPlayingXI or userPlayingXIPlayers
  if (!isHomeUser && !isAwayUser) {
    // 1. Try matching player names in userPlayingXIPlayers against home vs away squad
    if (userPlayingXIPlayers && Array.isArray(userPlayingXIPlayers) && userPlayingXIPlayers.length > 0) {
      const userNames = userPlayingXIPlayers
        .map((p: any) => (p && p.name ? p.name.toLowerCase().replace(/[^a-z0-9]/g, "") : ""))
        .filter(Boolean);
      if (userNames.length > 0) {
        const homeSquadNames = new Set(
          ((home.squadPlayerIds || []).map((id: string) => store.players[id]) || []).concat((home as any).squad || []).map((p: any) => (p && p.name ? p.name.toLowerCase().replace(/[^a-z0-9]/g, "") : "")).filter(Boolean)
        );
        const awaySquadNames = new Set(
          ((away.squadPlayerIds || []).map((id: string) => store.players[id]) || []).concat((away as any).squad || []).map((p: any) => (p && p.name ? p.name.toLowerCase().replace(/[^a-z0-9]/g, "") : "")).filter(Boolean)
        );

        const hMatches = userNames.filter((n) => homeSquadNames.has(n)).length;
        const aMatches = userNames.filter((n) => awaySquadNames.has(n)).length;

        if (hMatches > aMatches) {
          isHomeUser = true;
        } else if (aMatches > hMatches) {
          isAwayUser = true;
        }
      }
    }

    // 2. Try ID matching against home/away squad IDs
    if (!isHomeUser && !isAwayUser) {
      const rawIds = (userPlayingXIPlayers ? userPlayingXIPlayers.map((p: any) => p.id) : userPlayingXI) || [];
      if (rawIds.length > 0) {
        const xiSet = new Set(rawIds);
        const homeIds = new Set([...(home.squadPlayerIds || []), ...((home as any).squad || []).map((p: any) => p.id)]);
        const awayIds = new Set([...(away.squadPlayerIds || []), ...((away as any).squad || []).map((p: any) => p.id)]);

        const hMatches = Array.from(xiSet).filter((id) => homeIds.has(id)).length;
        const aMatches = Array.from(xiSet).filter((id) => awayIds.has(id)).length;

        if (hMatches > aMatches) {
          isHomeUser = true;
        } else if (aMatches > hMatches) {
          isAwayUser = true;
        }
      }
    }

    // 3. Fallback: If user provided userPlayingXI, userPlayingXIPlayers, or userDualSetup, default to home team
    if (!isHomeUser && !isAwayUser && (userPlayingXI || userPlayingXIPlayers || (req.body as any).userDualSetup || userCaptainId)) {
      isHomeUser = true;
    }
  }

  let homeResolved: ReturnType<typeof resolveSquad>, awayResolved: ReturnType<typeof resolveSquad>;
  try {
    homeResolved = resolveSquad(
      home,
      isHomeUser ? userPlayingXI : undefined,
      isHomeUser ? bowlingOrder : undefined,
      isHomeUser ? userPlayingXIPlayers : undefined
    );
    awayResolved = resolveSquad(
      away,
      isAwayUser ? userPlayingXI : undefined,
      isAwayUser ? bowlingOrder : undefined,
      isAwayUser ? userPlayingXIPlayers : undefined
    );
  } catch (err: any) { return res.status(409).json({ error: err.message || "Unable to select an available XI" }); }

  const homeSquad = homeResolved.squad;
  const awaySquad = awayResolved.squad;

  if (homeSquad.length < 11 || awaySquad.length < 11) {
    return res.status(409).json({ error: "Both squads need at least 11 available signed players to simulate a match" });
  }

  const homeBowlingOverride = homeResolved.bowlingOrder;
  const awayBowlingOverride = awayResolved.bowlingOrder;

  // Translate user Captain/WK IDs (which might be client IDs) to server squad player IDs
  const translateClientPlayerId = (userPlayerId?: string, squadPool: Player[] = []): string | undefined => {
    if (!userPlayerId) return undefined;
    const direct = squadPool.find((p) => p.id === userPlayerId);
    if (direct) return direct.id;
    const clientPlayerObj = userPlayingXIPlayers?.find((p) => p.id === userPlayerId);
    const targetName = clientPlayerObj?.name;

    const lowerId = userPlayerId.toLowerCase();
    const caseMatch = squadPool.find(
      (p) =>
        p.id.toLowerCase() === lowerId ||
        p.name.toLowerCase() === lowerId ||
        (targetName && p.name.toLowerCase() === targetName.toLowerCase())
    );
    if (caseMatch) return caseMatch.id;

    const normTarget = (targetName || userPlayerId).toLowerCase().replace(/[^a-z0-9]/g, "");
    if (normTarget.length > 0) {
      const normMatch = squadPool.find((p) => p.name.toLowerCase().replace(/[^a-z0-9]/g, "") === normTarget);
      if (normMatch) return normMatch.id;
    }

    return undefined;
  };

  const translatedHomeCaptainId = isHomeUser ? translateClientPlayerId(userCaptainId, homeSquad) : undefined;
  const translatedAwayCaptainId = isAwayUser ? translateClientPlayerId(userCaptainId, awaySquad) : undefined;
  const translatedHomeWKId = isHomeUser ? translateClientPlayerId(userWicketkeeperId, homeSquad) : undefined;
  const translatedAwayWKId = isAwayUser ? translateClientPlayerId(userWicketkeeperId, awaySquad) : undefined;

  const translateDualSetup = (dualSetup: any, squad: Player[]) => {
    if (!dualSetup) return undefined;
    const trans = (id?: string) => id ? translateClientPlayerId(id, squad) || id : undefined;
    return {
      battingFirst: {...dualSetup.battingFirst,
        xiPlayerIds: (dualSetup.battingFirst?.xiPlayerIds || []).map(trans),
        captainId: trans(dualSetup.battingFirst?.captainId),
        wicketkeeperId: trans(dualSetup.battingFirst?.wicketkeeperId),
        defendBowlerId: trans(dualSetup.battingFirst?.defendBowlerId),
        collapseAnchorId: trans(dualSetup.battingFirst?.collapseAnchorId),
        bowlingOrder: (dualSetup.battingFirst?.bowlingOrder || []).map(trans)},
      bowlingFirst: {...dualSetup.bowlingFirst,
        xiPlayerIds: (dualSetup.bowlingFirst?.xiPlayerIds || []).map(trans),
        captainId: trans(dualSetup.bowlingFirst?.captainId),
        wicketkeeperId: trans(dualSetup.bowlingFirst?.wicketkeeperId),
        chaseBatterId: trans(dualSetup.bowlingFirst?.chaseBatterId),
        bowlingOrder: (dualSetup.bowlingFirst?.bowlingOrder || []).map(trans)},
    };
  };
  const translatedHomeDual = isHomeUser ? translateDualSetup(req.body.userDualSetup || req.body.homeDualSetup, homeSquad) : translateDualSetup(req.body.homeDualSetup, homeSquad);
  const translatedAwayDual = isAwayUser ? translateDualSetup(req.body.userDualSetup || req.body.awayDualSetup, awaySquad) : translateDualSetup(req.body.awayDualSetup, awaySquad);
  const submittedUserDual = req.body.userDualSetup || (isHomeUser ? req.body.homeDualSetup : req.body.awayDualSetup);
  const userBowlingPlanSubmitted = Array.isArray(bowlingOrder) && bowlingOrder.length === 20
    || Array.isArray(submittedUserDual?.battingFirst?.bowlingOrder) && submittedUserDual.battingFirst.bowlingOrder.length === 20
    || Array.isArray(submittedUserDual?.bowlingFirst?.bowlingOrder) && submittedUserDual.bowlingFirst.bowlingOrder.length === 20;

  const pendingMatch = fixtureId ? Object.values(strategicSessions()).find(item => item.fixtureId === fixtureId) : undefined;
  if (pendingMatch?.timeout) return res.json({ id: pendingMatch.id, timeout: pendingMatch.timeout, coachId: pendingMatch.coachId });
  const matchId = nanoid(10);
  const seed = matchId;
  const knockout = !!isKnockout;

  // Toss Decision: Strictly honor client's interactive toss outcome & decision if provided
  const reqBody = req.body as any;
  const passedTossWinnerId = reqBody.tossWinnerId;
  const passedTossDecision = reqBody.tossDecision;
  const passedCoinChoice = reqBody.coinChoice;
  const passedCoinOutcome = reqBody.coinOutcome;

  let tossWinnerId: string;
  let tossDecision: "BAT" | "FIELD";
  let coinOutcome: "HEADS" | "TAILS";
  let coinChoice: "HEADS" | "TAILS" | undefined = (passedCoinChoice === "HEADS" || passedCoinChoice === "TAILS") ? passedCoinChoice : undefined;

  if (
    passedTossWinnerId &&
    (passedTossWinnerId === home.id || passedTossWinnerId === away.id) &&
    (passedTossDecision === "BAT" || passedTossDecision === "FIELD")
  ) {
    // Strictly respect what the user or AI decided in the interactive toss
    tossWinnerId = passedTossWinnerId;
    tossDecision = passedTossDecision;
    coinOutcome = passedCoinOutcome === "HEADS" || passedCoinOutcome === "TAILS" ? passedCoinOutcome : "HEADS";
  } else {
    // Fallback toss simulation
    coinOutcome = Math.random() < 0.5 ? "HEADS" : "TAILS";
    tossWinnerId = Math.random() < 0.5 ? home.id : away.id;
    tossDecision =
      pitchType === "Spin-friendly" || pitchType === "Batting"
        ? (Math.random() < 0.6 ? "BAT" : "FIELD")
        : (Math.random() < 0.75 ? "FIELD" : "BAT");
  }

  const tossLoserId = tossWinnerId === home.id ? away.id : home.id;
  const tossWinnerName = store.franchises[tossWinnerId]?.shortName ?? "Home";
  const tossCommentary = `${tossWinnerName} won the toss and elected to ${tossDecision === "BAT" ? "BAT" : "FIELD"} first at ${venueProfile.name}.`;

  const tossResult: TossResult = {
    winnerFranchiseId: tossWinnerId,
    loserFranchiseId: tossLoserId,
    decision: tossDecision,
    coinChoice,
    coinOutcome,
    commentary: tossCommentary,
  };

  const params: MatchSimulationParams = {
    homeTeam: { franchiseId: home.id, name: home.name, shortName: home.shortName, squad: homeSquad },
    awayTeam: { franchiseId: away.id, name: away.name, shortName: away.shortName, squad: awaySquad },
    venueIdOrName: venueProfile.id,
    seasonNumber: seasonNumber ?? activeCareer?.currentSeason ?? 1,
    isKnockout: knockout,
    tossWinnerId: tossWinnerId,
    userTossDecision: tossDecision,
    homeBowlingOrderOverride: homeBowlingOverride,
    awayBowlingOrderOverride: awayBowlingOverride,
    homeBowlingPlanStrict: isHomeUser && userBowlingPlanSubmitted,
    awayBowlingPlanStrict: isAwayUser && userBowlingPlanSubmitted,
    homeCaptainId: translatedHomeCaptainId,
    awayCaptainId: translatedAwayCaptainId,
    homeWicketkeeperId: translatedHomeWKId,
    awayWicketkeeperId: translatedAwayWKId,
    pitchTypeOverride: pitchType,
    weatherOverride: weather,
    homeNominatedSubstitutes: isHomeUser ? userNominatedSubstitutes : undefined,
    awayNominatedSubstitutes: isAwayUser ? userNominatedSubstitutes : undefined,
    homeDualSetup: translatedHomeDual,
    awayDualSetup: translatedAwayDual,
    config: { seed },
  };

  const coachId = activeCareer?.currentFranchiseId || userFranchiseIdReq || "";
  const session: StrategicMatchSession = {
    id: matchId,
    fixtureId,
    careerId: activeCareer?.id,
    coachId,
    params,
    tossResult,
    captainId: userCaptainId,
    wicketkeeperId: userWicketkeeperId,
    plan: req.body.timeoutPlan,
    decisions: {},
  };
  if (req.body.matchMode === "strategic" || req.body.matchMode === "instant") {
    return res.status(201).json(playStrategicMatch(session, req.body.matchMode === "instant"));
  }
  const match = MatchEngine.simulateMatch(params);
  finishMatch(match, session);
  return res.status(201).json({ match });
});

function finishMatch(match: MatchState, session: StrategicMatchSession) {
  if (store.matches[match.id]) return;
  const { params, fixtureId, coachId: effectiveUserFranchiseId } = session;
  const home = store.franchises[params.homeTeam.franchiseId];
  const away = store.franchises[params.awayTeam.franchiseId];
  const activeCareer = session.careerId ? store.careers[session.careerId] : undefined;
  match.tossResult = session.tossResult;
  Object.assign(match, { userCaptainId: session.captainId, userWicketkeeperId: session.wicketkeeperId });
  const winnerId = match.superOver?.winnerFranchiseId ?? (match.result?.includes(home.shortName) ? home.id : match.result?.includes(away.shortName) ? away.id : null);

  store.matches[match.id] = match;

  // 1. Update player currentSeasonStats
  // Unavailable and benched players still serve their missed-match recovery.
  // The selection pool excludes them, but the recovery pool is the full roster.
  const allParticipatingPlayers = [...home.squadPlayerIds, ...away.squadPlayerIds].map(id => store.players[id]).filter((p): p is Player => !!p);
  for (const p of allParticipatingPlayers) {
    store.players[p.id] = updatePlayerSeasonStatsFromMatch(p, match);
  }

  // 2. Update Fixtures if fixtureId passed or matched
  let activeMatchDay = 1;
  let activeSchedKey: string | null = null;
  for (const schedKey of Object.keys(store.schedules)) {
    if (activeCareer && schedKey !== `${activeCareer.id}:${activeCareer.currentSeason}`) continue;
    const sched = store.schedules[schedKey];
    if (!sched) continue;
    const fixture = sched.fixtures.find((f) => f.status === "scheduled" && (fixtureId ? f.id === fixtureId : f.homeFranchiseId === home.id && f.awayFranchiseId === away.id));
    if (fixture) {
      fixture.status = "completed";
      fixture.matchId = match.id;
      fixture.result = match.result;
      activeMatchDay = fixture.matchDay;
      activeSchedKey = schedKey;
      break;
    }
  }

  match.matchDay = activeMatchDay;

  // Auto-simulate all scheduled AI vs AI matches and cascade playoff matches if user is not playing
  autoSimulateMatches({
    matchDayLimit: activeMatchDay,
    targetSchedKey: activeSchedKey,
    userFranchiseId: effectiveUserFranchiseId,
  });

  updateStreaksAndRecords(match, home, away, winnerId);
  // Conversations are deliberately staged behind the scorecard's Continue
  // action; live replay completion must never open a modal immediately.
  if (activeCareer && (effectiveUserFranchiseId === home.id || effectiveUserFranchiseId === away.id)) {
    store.world.pendingPostMatchConversationMatchIds ||= [];
    if (!store.world.pendingPostMatchConversationMatchIds.includes(match.id)) store.world.pendingPostMatchConversationMatchIds.push(match.id);
  }
  if (effectiveUserFranchiseId === home.id || effectiveUserFranchiseId === away.id) {
    store.world.pendingSocialMatchIds ||= [];
    if (!store.world.pendingSocialMatchIds.includes(match.id)) store.world.pendingSocialMatchIds.push(match.id);
  }
  eventBus.publish({ type: "MatchCompleted", matchId: match.id, winnerFranchiseId: winnerId });
  for (const h of match.highlights) {
    if (h.type === "Fifty" || h.type === "Hundred" || h.type === "ThreeWicketHaul" || h.type === "FiveWicketHaul" || h.type === "HatTrick") {
      eventBus.publish({ type: "PersonalMilestone", kind: h.type, playerId: h.playerId, matchId: match.id });
    }
  }

  delete strategicSessions()[match.id];
  store.persist();
}



function pickAwards(first: InningsState, second: InningsState): { playerOfTheMatchId: string | null; awards: MatchAward[] } {
  const impact: Record<string, number> = {};
  for (const inn of [first, second]) {
    for (const b of inn.battingScorecard) impact[b.playerId] = (impact[b.playerId] ?? 0) + b.runs + b.fours * 0.5 + b.sixes;
    for (const b of inn.bowlingScorecard) impact[b.playerId] = (impact[b.playerId] ?? 0) + b.wickets * 20 - b.runsConceded * 0.2;
  }
  const ranked = Object.entries(impact).sort((a, b) => b[1] - a[1]);
  const potm = ranked.length > 0 ? ranked[0][0] : null;

  const awards: MatchAward[] = [];
  if (potm) awards.push({ category: "Player of the Match", playerId: potm, reason: "Most impactful overall performance." });

  const bestBatter = [...first.battingScorecard, ...second.battingScorecard].sort((a, b) => b.runs - a.runs)[0];
  if (bestBatter && bestBatter.runs > 0) awards.push({ category: "Best Batting", playerId: bestBatter.playerId, reason: `${bestBatter.runs} runs off ${bestBatter.ballsFaced} balls.` });

  const bestBowler = [...first.bowlingScorecard, ...second.bowlingScorecard].sort((a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded)[0];
  if (bestBowler && bestBowler.wickets > 0) awards.push({ category: "Best Bowling", playerId: bestBowler.playerId, reason: `${bestBowler.wickets}/${bestBowler.runsConceded} from ${bestBowler.overs} overs.` });

  return { playerOfTheMatchId: potm, awards };
}

function updateStreaksAndRecords(match: MatchState, home: Franchise, away: Franchise, winnerId: string | null) {
  const pairs: Array<[Franchise, boolean]> = [[home, winnerId === home.id], [away, winnerId === away.id]];
  for (const [franchise, isWinner] of pairs) {
    if (!franchise) continue;
    if (winnerId === null) {
      franchise.currentStreak = { type: "None", count: 0 };
      continue;
    }
    if (isWinner) {
      franchise.currentStreak = franchise.currentStreak.type === "W" ? { type: "W", count: franchise.currentStreak.count + 1 } : { type: "W", count: 1 };
      franchise.seasonRecord.won++;
      franchise.longestWinStreakThisSeason = Math.max(franchise.longestWinStreakThisSeason, franchise.currentStreak.count);
      if (franchise.currentStreak.count >= 3) eventBus.publish({ type: "WinStreakReached", franchiseId: franchise.id, streak: franchise.currentStreak.count });
    } else {
      franchise.currentStreak = franchise.currentStreak.type === "L" ? { type: "L", count: franchise.currentStreak.count + 1 } : { type: "L", count: 1 };
      franchise.seasonRecord.lost++;
      if (franchise.currentStreak.count >= 3) eventBus.publish({ type: "LosingStreakReached", franchiseId: franchise.id, streak: franchise.currentStreak.count });
    }
  }

  for (const inn of match.innings) {
    const records = store.records;
    if (!records.highestTeamScore || inn.totalRuns > records.highestTeamScore.runs) {
      records.highestTeamScore = { runs: inn.totalRuns, franchiseId: inn.battingFranchiseId, matchId: match.id };
      eventBus.publish({ type: "RecordBroken", kind: "HighestTeamScore", playerId: null, franchiseId: inn.battingFranchiseId, matchId: match.id });
    }
    for (const b of inn.bowlingScorecard) {
      if (b.wickets < 3) continue;
      if (!records.bestBowlingFigures || b.wickets > records.bestBowlingFigures.wickets || (b.wickets === records.bestBowlingFigures.wickets && b.runsConceded < records.bestBowlingFigures.runsConceded)) {
        records.bestBowlingFigures = { wickets: b.wickets, runsConceded: b.runsConceded, playerId: b.playerId, matchId: match.id };
        eventBus.publish({ type: "RecordBroken", kind: "BestBowlingFigures", playerId: b.playerId, franchiseId: null, matchId: match.id });
      }
    }
  }
}

matchesRouter.post("/:id/social-reveal", (req, res) => {
  const match = store.matches[req.params.id];
  if (!match) return res.status(404).json({ error: "Match not found" });
  if (!store.world.pendingSocialMatchIds?.includes(match.id)) return res.json({ published: 0 });
  const requested = Number(req.body?.revealedCount);
  if (!Number.isInteger(requested) || requested < 0) return res.status(400).json({error: "revealedCount must be a nonnegative integer"});
  store.world.socialReplayCursorByMatch ||= {};
  const cursor = Math.max(store.world.socialReplayCursorByMatch[match.id] || 0, requested);
  store.world.socialReplayCursorByMatch[match.id] = cursor;
  store.world.socialPublishedIds ||= Object.fromEntries(store.socialFeed.map(post => [post.id, true] as const));
  const careerId = Object.values(store.careers).find(career => career.currentSeason === match.seasonNumber)?.id;
  const known = new Set(store.socialFeed.map(post => post.id));
  const posts = projectRevealedMatchSocialPosts(match, cursor, store.franchises, careerId)
    .filter(post => !known.has(post.id) && !store.world.socialPublishedIds![post.id]);
  store.socialFeed.unshift(...posts);
  for (const post of posts) store.world.socialPublishedIds[post.id] = true;
  if (store.socialFeed.length > 5000) store.socialFeed.length = 5000;
  store.persist();
  res.json({ published: posts.length });
});

matchesRouter.post("/:id/social-release", (req, res) => {
  const match = store.matches[req.params.id];
  if (!match) return res.status(404).json({ error: "Match not found" });
  if (!store.world.pendingSocialMatchIds?.includes(match.id)) return res.json({ released: true, posts: 0 });
  store.world.pendingSocialMatchIds = store.world.pendingSocialMatchIds.filter(id => id !== match.id);
  store.world.socialPublishedIds ||= Object.fromEntries(store.socialFeed.map(post => [post.id, true] as const));
  const careerId = Object.values(store.careers).find(career => career.currentSeason === match.seasonNumber)?.id;
  const known = new Set(store.socialFeed.map(post => post.id));
  const posts = [...projectRevealedMatchSocialPosts(match, Number.MAX_SAFE_INTEGER, store.franchises, careerId),
    ...projectMatchSocialPosts(match, store.franchises, store.players, careerId, Object.values(store.matches), store.socialFeed)]
    .filter(post => !known.has(post.id) && !store.world.socialPublishedIds![post.id]);
  store.socialFeed.unshift(...posts);
  for (const post of posts) store.world.socialPublishedIds[post.id] = true;
  if (store.socialFeed.length > 5000) store.socialFeed.length = 5000;
  store.persist();
  res.json({ released: true, posts: posts.length });
});

matchesRouter.get("/pending-press/next", (req, res) => {
  const careerId = String(req.query.careerId || ""), franchiseId = String(req.query.franchiseId || "");
  const career = store.careers[careerId];
  if (!career || career.currentFranchiseId !== franchiseId) return res.status(400).json({ error: "Valid career and franchise are required" });
  const id = (store.world.pendingPressConferenceMatchIds || []).find(matchId => {
    const match = store.matches[matchId];
    return match && (store.world.postMatchConversationReleasedMatchIds || []).includes(matchId) && (match.homeFranchiseId === franchiseId || match.awayFranchiseId === franchiseId);
  });
  res.json({ match: id ? store.matches[id] : null });
});

matchesRouter.post("/:id/post-match-continue", (req, res) => {
  const match = store.matches[req.params.id];
  if (!match || (match.status !== "completed" && match.status !== "abandoned")) return res.status(404).json({ error: "Completed match not found" });
  const careerId = String(req.body?.careerId || "");
  const career = store.careers[careerId];
  if (!career || !career.currentFranchiseId || ![match.homeFranchiseId, match.awayFranchiseId].includes(career.currentFranchiseId)) return res.status(400).json({ error: "Career is not attached to this match" });
  store.world.pendingPostMatchConversationMatchIds = (store.world.pendingPostMatchConversationMatchIds || []).filter(id => id !== match.id);
  store.world.postMatchConversationReleasedMatchIds ||= [];
  if (!store.world.postMatchConversationReleasedMatchIds.includes(match.id)) store.world.postMatchConversationReleasedMatchIds.push(match.id);

  store.world.pendingPressConferenceMatchIds ||= [];
  if (!store.world.pendingPressConferenceMatchIds.includes(match.id)) store.world.pendingPressConferenceMatchIds.push(match.id);
  store.persist();
  res.json({ released: true, meetingCount: 0, pressQueued: true });
});

matchesRouter.post("/:id/press-completed", (req, res) => {
  store.world.pendingPressConferenceMatchIds = (store.world.pendingPressConferenceMatchIds || []).filter(id => id !== req.params.id);
  store.persist();
  res.json({ completed: true });
});

matchesRouter.get("/:id", (req, res) => {
  const match = store.matches[req.params.id];
  const session = strategicSessions()[req.params.id];
  if (session?.timeout) return res.json({ id: session.id, timeout: session.timeout, coachId: session.coachId });
  if (!match) return res.status(404).json({ error: "Match not found" });
  res.json({ match });
});

matchesRouter.get("/", (req, res) => {
  const { franchiseId } = req.query as { franchiseId?: string };
  let list = Object.values(store.matches);
  if (franchiseId) list = list.filter((m) => m.homeFranchiseId === franchiseId || m.awayFranchiseId === franchiseId);
  res.json({ matches: list });
});

export function recalculatePlayerSeasonStatsFromCompletedMatches(schedKey?: string | null) {
  const targetKeys = schedKey ? [schedKey] : Object.keys(store.schedules);
  for (const key of targetKeys) {
    const schedule = store.schedules[key];
    if (schedule) rebuildPlayerSeasonStats(store.players, store.matches, schedule);
  }
}
export function simulateSingleAiFixture(fix: FixtureMatch, seasonNumber: number): MatchState | null {
  const home = store.franchises[fix.homeFranchiseId];
  const away = store.franchises[fix.awayFranchiseId];
  if (!home || !away) return null;

  const careerId = Object.entries(store.schedules).find(([, schedule]) => schedule.seasonNumber === seasonNumber
    && schedule.fixtures.some(f => f.id === fix.id))?.[0].split(":")[0];
  const selectionWorld = store.exportWorld();
  const onDate = new Date(Date.UTC(careerCalendarYear(seasonNumber), 3, Math.max(1, fix.matchDay || 1))).toISOString().slice(0, 10);
  const eligible = (player: Player) => !careerId || isCareerPlayerAvailable(selectionWorld, careerId, player.id, onDate);
  let homeFullSquad = home.squadPlayerIds.map((id) => store.players[id]).filter((p): p is Player => !!p && p.franchiseId === home.id && eligible(p));
  let awayFullSquad = away.squadPlayerIds.map((id) => store.players[id]).filter((p): p is Player => !!p && p.franchiseId === away.id && eligible(p));

  if (homeFullSquad.length < 6) {
    homeFullSquad = store.playerList().filter((p) => p.franchiseId === home.id && home.squadPlayerIds.includes(p.id) && eligible(p));
  }
  if (awayFullSquad.length < 6) {
    awayFullSquad = store.playerList().filter((p) => p.franchiseId === away.id && away.squadPlayerIds.includes(p.id) && eligible(p));
  }

  if (homeFullSquad.length < 11 || awayFullSquad.length < 11) return null;

  const venueProfile = getVenueByFranchiseId(home.id);
  const pitchType = venueProfile.pitchBias;
  const weather = WEATHERS[Math.floor(Math.random() * WEATHERS.length)];

  const homeOptimal = selectOptimalPlayingXIWithFormRotation(homeFullSquad, pitchType);
  const awayOptimal = selectOptimalPlayingXIWithFormRotation(awayFullSquad, pitchType);

  const homeXiIds = new Set(homeOptimal.xi.map((p) => p.id));
  const homeBench = homeFullSquad.filter((p) => !homeXiIds.has(p.id));
  const homeSquad = [...homeOptimal.xi, ...homeBench];

  const awayXiIds = new Set(awayOptimal.xi.map((p) => p.id));
  const awayBench = awayFullSquad.filter((p) => !awayXiIds.has(p.id));
  const awaySquad = [...awayOptimal.xi, ...awayBench];

  const match = MatchEngine.simulateMatch({
    homeTeam: { franchiseId: home.id, name: home.name, shortName: home.shortName, squad: homeSquad as any },
    awayTeam: { franchiseId: away.id, name: away.name, shortName: away.shortName, squad: awaySquad as any },
    venueIdOrName: venueProfile.id,
    seasonNumber,
    isKnockout: fix.stage !== "League",
    homeBowlingOrderOverride: homeOptimal.bowlingOrder,
    awayBowlingOrderOverride: awayOptimal.bowlingOrder,
    pitchTypeOverride: pitchType,
    weatherOverride: weather,
  });

  const winnerId = match.superOver?.winnerFranchiseId ?? (match.result?.includes(home.shortName) ? home.id : match.result?.includes(away.shortName) ? away.id : null);

  match.matchDay = fix.matchDay;
  store.matches[match.id] = match;

  const allSquadPlayers = [...home.squadPlayerIds, ...away.squadPlayerIds].map(id => store.players[id]).filter((p): p is Player => !!p);
  for (const p of allSquadPlayers) {
    store.players[p.id] = updatePlayerSeasonStatsFromMatch(p as any, match);
  }
  fix.status = "completed";
  fix.matchId = match.id;
  fix.result = match.result;
  updateStreaksAndRecords(match, home, away, winnerId);
  eventBus.publish({ type: "MatchCompleted", matchId: match.id, winnerFranchiseId: winnerId });
  return match;
}

export function autoSimulateMatches(options?: {
  matchDayLimit?: number;
  targetSchedKey?: string | null;
  userFranchiseId?: string | null;
}) {
  const schedKeys = options?.targetSchedKey ? [options.targetSchedKey] : Object.keys(store.schedules);
  for (const schedKey of schedKeys) {
    const sched = store.schedules[schedKey];
    if (!sched) continue;

    const seasonNumber = Number(sched.seasonNumber) || 1;
    const careerIdFromKey = schedKey.includes(":") ? schedKey.split(":")[0] : undefined;
    const resolvedCareer = careerIdFromKey ? store.careers[careerIdFromKey] : Object.values(store.careers)[0];
    const userFranchiseId = options?.userFranchiseId || resolvedCareer?.currentFranchiseId || null;

    // 1. League Stage Auto-simulation
    const unplayedLeague = sched.fixtures.filter((f) => f.stage === "League" && f.status === "scheduled");
    const userLeagueMatches = sched.fixtures.filter(
      (f) => f.stage === "League" && userFranchiseId && (f.homeFranchiseId === userFranchiseId || f.awayFranchiseId === userFranchiseId)
    );
    const completedUserLeagueCount = userLeagueMatches.filter((f) => f.status === "completed").length;
    const totalUserLeagueCount = userLeagueMatches.length;
    const isUserDoneWithLeague = totalUserLeagueCount === 0 || completedUserLeagueCount >= totalUserLeagueCount;

    if (isUserDoneWithLeague) {
      // User is completely done with their league matches: simulate all remaining league matches
      for (const fix of unplayedLeague) {
        simulateSingleAiFixture(fix, seasonNumber);
      }
    } else if (options?.matchDayLimit !== undefined) {
      // User played up to matchDayLimit: simulate AI matches on or before matchDayLimit
      const pendingLeague = unplayedLeague.filter(
        (f) =>
          f.matchDay <= options.matchDayLimit! &&
          (!userFranchiseId || (f.homeFranchiseId !== userFranchiseId && f.awayFranchiseId !== userFranchiseId))
      );
      for (const fix of pendingLeague) {
        simulateSingleAiFixture(fix, seasonNumber);
      }
    }

    // 2. Playoff Stage Auto-simulation Loop
    // Automatically simulate any playoff/final match if user's team is not playing
    let iterationCount = 0;
    while (iterationCount < 15) {
      iterationCount++;
      const allLeagueFinished = sched.fixtures.filter((f) => f.stage === "League" && f.status !== "completed").length === 0;
      if (!allLeagueFinished) {
        break;
      }

      // Update playoff brackets from current standings and completed playoff matches
      const standings = computeSeasonStandings(seasonNumber, careerIdFromKey);
      const updated = updatePlayoffsFromStandings(sched, standings, store.matches);
      sched.fixtures = updated.fixtures;

      // Find the next scheduled playoff fixture that is ready (both teams determined)
      const nextPlayoffFix = sched.fixtures.find(
        (f) =>
          f.stage !== "League" &&
          f.status === "scheduled" &&
          !f.homeFranchiseId.startsWith("TBD_") &&
          !f.awayFranchiseId.startsWith("TBD_")
      );

      if (!nextPlayoffFix) {
        // No playoff match ready right now (either all completed or awaiting earlier match)
        break;
      }

      const isUserInPlayoffMatch =
        userFranchiseId &&
        (nextPlayoffFix.homeFranchiseId === userFranchiseId || nextPlayoffFix.awayFranchiseId === userFranchiseId);

      if (isUserInPlayoffMatch) {
        // Stop here: this is the user's match to play!
        break;
      }

      // User's team is NOT playing in this playoff match -> Auto-simulate it!
      const simMatch = simulateSingleAiFixture(nextPlayoffFix, seasonNumber);
      if (!simMatch) {
        break;
      }
    }
  }
}

export function simulateOtherScheduledMatches(matchDay: number, targetSchedKey?: string | null, userFranchiseId?: string | null) {
  autoSimulateMatches({ matchDayLimit: matchDay, targetSchedKey, userFranchiseId });
}
