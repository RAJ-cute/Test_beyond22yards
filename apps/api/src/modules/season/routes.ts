import { Router } from "express";
import { generateSeasonSchedule, updatePlayoffsFromStandings, generateSeasonReport } from "@ifm/simulation-core";
import type { Player, MatchState, SeasonSchedule, SeasonStandingEntry } from "@ifm/types";
import { store } from "../../store";
import { recalculatePlayerSeasonStatsFromCompletedMatches, autoSimulateMatches } from "../matches/routes";

export const seasonRouter = Router();

function parseOversToDecimal(oversBowled: number, wickets: number): number {
  if (wickets >= 10) return 20.0;
  const completed = Math.floor(oversBowled);
  const balls = Math.round((oversBowled - completed) * 10);
  return completed + balls / 6;
}

export function computeSeasonStandings(seasonNumber: number, careerId?: string): SeasonStandingEntry[] {
  const targetSeason = Number(seasonNumber) || 1;
  const franchises = store.franchiseList();

  const nrrData: Record<string, { runsScored: number; oversFaced: number; runsConceded: number; oversBowled: number }> = {};
  const table: Record<string, SeasonStandingEntry> = {};

  for (const f of franchises) {
    table[f.id] = { franchiseId: f.id, played: 0, won: 0, lost: 0, noResult: 0, points: 0, netRunRate: 0 };
    nrrData[f.id] = { runsScored: 0, oversFaced: 0, runsConceded: 0, oversBowled: 0 };
  }

  // Identify active schedule if careerId is provided or fallback to default
  const activeSchedKey = careerId ? `${careerId}:${targetSeason}` : `default:${targetSeason}`;
  const activeSched = store.schedules[activeSchedKey] || Object.values(store.schedules).find((s) => Number(s?.seasonNumber) === targetSeason);

  const activeMatchIds = new Set<string>();
  if (activeSched) {
    for (const fix of activeSched.fixtures) {
      if (fix.status === "completed" && fix.stage === "League" && fix.matchId) {
        activeMatchIds.add(fix.matchId);
      }
    }
  }

  // 1. Gather all completed matches for this schedule/season
  const processedMatchIds = new Set<string>();
  const completedMatches: MatchState[] = [];

  for (const m of Object.values(store.matches)) {
    if (
      m &&
      m.status === "completed" &&
      Number(m.seasonNumber ?? 1) === targetSeason &&
      !m.isKnockout &&
      (activeMatchIds.size === 0 || activeMatchIds.has(m.id))
    ) {
      completedMatches.push(m);
      processedMatchIds.add(m.id);
    }
  }

  const findEntry = (id: string) => {
    if (table[id]) return table[id];
    const lower = (id || "").toLowerCase();
    for (const [key, entry] of Object.entries(table)) {
      if (key.toLowerCase() === lower || key.toLowerCase().includes(lower) || lower.includes(key.toLowerCase())) {
        return entry;
      }
    }
    return undefined;
  };

  for (const match of completedMatches) {
    if (match.isWashout || match.result?.toLowerCase().includes("abandoned") || match.result?.toLowerCase().includes("no result")) {
      const home = findEntry(match.homeFranchiseId);
      const away = findEntry(match.awayFranchiseId);
      if (home) { home.played++; home.noResult++; home.points += 1; }
      if (away) { away.played++; away.noResult++; away.points += 1; }
      continue;
    }

    const [inn1, inn2] = match.innings || [];
    if (!inn1 || !inn2) continue;

    const bat1Id = inn1.battingFranchiseId;
    const bat2Id = inn2.battingFranchiseId;

    const bat1 = table[bat1Id];
    const bat2 = table[bat2Id];

    if (bat1) bat1.played++;
    if (bat2) bat2.played++;

    // Track NRR statistics for Innings 1
    if (nrrData[bat1Id]) {
      nrrData[bat1Id].runsScored += inn1.totalRuns;
      nrrData[bat1Id].oversFaced += parseOversToDecimal(inn1.oversBowled, inn1.wickets);
    }
    if (nrrData[inn1.bowlingFranchiseId]) {
      nrrData[inn1.bowlingFranchiseId].runsConceded += inn1.totalRuns;
      nrrData[inn1.bowlingFranchiseId].oversBowled += parseOversToDecimal(inn1.oversBowled, inn1.wickets);
    }

    // Track NRR statistics for Innings 2
    if (nrrData[bat2Id]) {
      nrrData[bat2Id].runsScored += inn2.totalRuns;
      nrrData[bat2Id].oversFaced += parseOversToDecimal(inn2.oversBowled, inn2.wickets);
    }
    if (nrrData[inn2.bowlingFranchiseId]) {
      nrrData[inn2.bowlingFranchiseId].runsConceded += inn2.totalRuns;
      nrrData[inn2.bowlingFranchiseId].oversBowled += parseOversToDecimal(inn2.oversBowled, inn2.wickets);
    }

    let winnerId: string | null = null;
    if (match.superOver?.winnerFranchiseId) {
      winnerId = match.superOver.winnerFranchiseId;
    } else if (match.dlsTarget) {
      if (inn2.totalRuns >= match.dlsTarget.revisedTarget) {
        winnerId = bat2Id;
      } else {
        winnerId = bat1Id;
      }
    } else if (inn1.totalRuns > inn2.totalRuns) {
      winnerId = bat1Id;
    } else if (inn2.totalRuns > inn1.totalRuns) {
      winnerId = bat2Id;
    } else if (match.result) {
      const resLower = match.result.toLowerCase();
      const f1 = franchises.find((f) => f.id === bat1Id);
      const f2 = franchises.find((f) => f.id === bat2Id);
      if (f1 && (resLower.includes(f1.shortName.toLowerCase()) || resLower.includes(f1.name.toLowerCase()))) winnerId = bat1Id;
      else if (f2 && (resLower.includes(f2.shortName.toLowerCase()) || resLower.includes(f2.name.toLowerCase()))) winnerId = bat2Id;
    }

    if (winnerId === bat1Id) {
      if (bat1) { bat1.won++; bat1.points += 2; }
      if (bat2) { bat2.lost++; }
    } else if (winnerId === bat2Id) {
      if (bat2) { bat2.won++; bat2.points += 2; }
      if (bat1) { bat1.lost++; }
    } else if (match.result === "Match tied" || match.result?.toLowerCase().includes("no result")) {
      if (bat1) { bat1.noResult++; bat1.points += 1; }
      if (bat2) { bat2.noResult++; bat2.points += 1; }
    }
  }

  // 2. Schedule Fallback for active schedule
  const schedulesToProcess = activeSched ? [activeSched] : Object.values(store.schedules);
  for (const sched of schedulesToProcess) {
    if (!sched || Number(sched.seasonNumber ?? 1) !== targetSeason) continue;

    for (const fix of sched.fixtures) {
      if (fix.status !== "completed" || fix.stage !== "League") continue;
      if (fix.matchId && processedMatchIds.has(fix.matchId)) continue; // Already processed above

      const home = table[fix.homeFranchiseId];
      const away = table[fix.awayFranchiseId];
      if (!home || !away) continue;

      home.played++;
      away.played++;

      const res = fix.result ?? "";
      if (res.toLowerCase().includes("abandoned") || res.toLowerCase().includes("no result")) {
        home.noResult++;
        home.points += 1;
        away.noResult++;
        away.points += 1;
        continue;
      }

      const homeFranchise = franchises.find((f) => f.id === fix.homeFranchiseId);
      const awayFranchise = franchises.find((f) => f.id === fix.awayFranchiseId);

      const homeWon = homeFranchise && (res.includes(homeFranchise.shortName) || res.includes(homeFranchise.name));
      const awayWon = awayFranchise && (res.includes(awayFranchise.shortName) || res.includes(awayFranchise.name));

      if (homeWon) {
        home.won++;
        home.points += 2;
        away.lost++;
      } else if (awayWon) {
        away.won++;
        away.points += 2;
        home.lost++;
      } else if (res.toLowerCase().includes("tied")) {
        home.noResult++;
        home.points += 1;
        away.noResult++;
        away.points += 1;
      }
    }
  }

  // Finalize Net Run Rate for each team
  for (const id of Object.keys(table)) {
    const d = nrrData[id];
    if (d && d.oversFaced > 0 && d.oversBowled > 0) {
      const batRate = d.runsScored / d.oversFaced;
      const bowlRate = d.runsConceded / d.oversBowled;
      table[id].netRunRate = +((batRate - bowlRate).toFixed(3));
    }
  }

  return Object.values(table).sort((a, b) => b.points - a.points || b.netRunRate - a.netRunRate);
}

seasonRouter.get("/:seasonNumber/standings", (req, res) => {
  const seasonNumber = Number(req.params.seasonNumber);
  const { careerId } = req.query as { careerId?: string };
  const userFranchiseId = (req.query.userFranchiseId as string) || (careerId ? store.careers[careerId]?.currentFranchiseId : Object.values(store.careers)[0]?.currentFranchiseId) || undefined;
  const key = careerId ? `${careerId}:${seasonNumber}` : `default:${seasonNumber}`;
  const lifecycle = careerId ? store.careerWorlds[careerId] : Object.values(store.careerWorlds)[0];
  const archive = lifecycle?.archives.find((a) => a.seasonNumber === seasonNumber);
  if (archive) { return res.json({ seasonNumber, standings: archive.standings }); }
  if (lifecycle && lifecycle.seasonNumber !== seasonNumber) return res.status(409).json({ error: "Requested season is not current and has no archive." });
  if (lifecycle && lifecycle.phase !== "season_active") return res.json({ seasonNumber, standings: store.franchiseList().map(f => ({franchiseId: f.id, played: 0, won: 0, lost: 0, noResult: 0, points: 0, netRunRate: 0})) });

  autoSimulateMatches({ targetSchedKey: key, userFranchiseId });
  recalculatePlayerSeasonStatsFromCompletedMatches(key);
  const standings = computeSeasonStandings(seasonNumber, careerId);
  res.json({ seasonNumber, standings });
});

/** Get or generate tournament schedule for a season. */
seasonRouter.get("/:seasonNumber/fixtures", (req, res) => {
  const seasonNumber = Number(req.params.seasonNumber);
  const { careerId } = req.query as { careerId?: string };
  const userFranchiseId = (req.query.userFranchiseId as string) || (careerId ? store.careers[careerId]?.currentFranchiseId : Object.values(store.careers)[0]?.currentFranchiseId) || undefined;
  const key = careerId ? `${careerId}:${seasonNumber}` : `default:${seasonNumber}`;
  const lifecycle = careerId ? store.careerWorlds[careerId] : Object.values(store.careerWorlds)[0];
  const archive = lifecycle?.archives.find((a) => a.seasonNumber === seasonNumber);
  if (archive) { return res.json({ schedule: store.schedules[key] }); }
  if (lifecycle && lifecycle.seasonNumber !== seasonNumber) return res.status(409).json({ error: "Requested season is not current and has no archive." });
  if (lifecycle && !["season_active", "preseason"].includes(lifecycle.phase)) return res.json({schedule: {seasonNumber, currentMatchDay: 1, fixtures: []}});


  let schedule = store.schedules[key];
  if (!schedule) {
    const franchiseIds = store.franchiseList().map((f) => f.id);
    schedule = generateSeasonSchedule(franchiseIds, seasonNumber);
    store.schedules[key] = schedule;
    store.persist();
  }

  // Preseason previews expose the real schedule without simulating matches or
  // activating the season. The explicit first-match command validates squads.
  if (lifecycle?.phase === "preseason") return res.json({schedule});

  // Auto-simulate matches and cascade playoff/final matches if user's team is not playing
  autoSimulateMatches({ targetSchedKey: key, userFranchiseId });

  // Update playoff fixtures if league stage is completed
  const unplayedLeague = schedule.fixtures.filter((f) => f.stage === "League" && f.status !== "completed");
  if (unplayedLeague.length === 0) {
    const standings = computeSeasonStandings(seasonNumber, careerId);
    schedule = updatePlayoffsFromStandings(schedule, standings, store.matches);
    store.schedules[key] = schedule;
  }

  res.json({ schedule: store.schedules[key] });
});

seasonRouter.get("/:seasonNumber/squad-ovrs", (req, res) => {
  const seasonNumber = Number(req.params.seasonNumber);
  const careerId = String(req.query.careerId || req.headers?.["x-career-id"] || "");
  const lifecycle = careerId ? store.careerWorlds[careerId] : undefined;
  const archive = lifecycle?.archives.find(a => a.seasonNumber === seasonNumber);
  if (lifecycle && !archive && lifecycle.seasonNumber !== seasonNumber) return res.status(409).json({error: "Requested season is not current and has no archive."});
  const squadOvrs: Record<string, number> = {};
  for (const franchise of store.franchiseList()) {
    const ratings = archive
      ? archive.players.filter(p => p.franchiseId === franchise.id).map(p => p.overall)
      : franchise.squadPlayerIds.map(id => store.players[id]).filter(p => !!p && p.franchiseId === franchise.id).map(p => p.ratings.overall);
    const topXI = ratings.sort((a, b) => b - a).slice(0, 11);
    squadOvrs[franchise.id] = topXI.length ? Math.round(topXI.reduce((sum, value) => sum + value, 0) / topXI.length) : 70;
  }
  return res.json({squadOvrs});
});

/** Generate fresh fixtures schedule. */
seasonRouter.post("/:seasonNumber/fixtures/generate", (req, res) => {
  const seasonNumber = Number(req.params.seasonNumber);
  const { careerId } = req.body as { careerId?: string };
  const lifecycle = careerId ? store.careerWorlds[careerId] : Object.values(store.careerWorlds)[0];
  if (lifecycle && (lifecycle.phase !== "season_active" || lifecycle.seasonNumber !== seasonNumber)) return res.status(409).json({ error: "Finish offseason recruitment before generating fixtures" });
  const key = careerId ? `${careerId}:${seasonNumber}` : `default:${seasonNumber}`;

  if (store.schedules[key]) return res.json({ schedule: store.schedules[key] });
  const franchiseIds = store.franchiseList().map((f) => f.id);
  const schedule = generateSeasonSchedule(franchiseIds, seasonNumber);
  store.schedules[key] = schedule;
  store.persist();

  res.json({ schedule });
});

/** GET season report for a franchise. */
seasonRouter.get("/:seasonNumber/report", (req, res) => {
  const seasonNumber = Number(req.params.seasonNumber) || 1;
  const franchiseId = (req.query.franchiseId as string) || undefined;
  const rawCareerId = (req.query.careerId as string) || undefined;
  const careerId = rawCareerId && rawCareerId !== "null" && rawCareerId !== "undefined" ? rawCareerId : undefined;

  if (!franchiseId) {
    return res.status(400).json({ error: "franchiseId is required" });
  }

  const lifecycle = careerId ? store.careerWorlds[careerId] : Object.values(store.careerWorlds)[0];
  const archive = lifecycle?.archives.find((a) => a.seasonNumber === seasonNumber);
  if (archive) {
    const historicalFranchise = archive.franchises.find((f) => f.franchiseId === franchiseId);
    if (!historicalFranchise) return res.status(404).json({ error: "Franchise not present in archived season" });
    const historicalSquad = archive.players.filter((p) => historicalFranchise.squadPlayerIds.includes(p.playerId)).map((snapshot) => {
      const source = store.players[snapshot.playerId];
      return { ...source, id: snapshot.playerId, name: snapshot.name, age: snapshot.age, franchiseId: snapshot.franchiseId,
        ratings: { ...snapshot.ratings, potential: 0 }, acquisitionPriceCr: snapshot.acquisitionPriceCr,
        currentSeasonStats: snapshot.currentSeasonStats, recentMatchLogs: snapshot.recentMatchLogs } as Player;
    });
    const historicalMatches = archive.matchIds.map((id) => store.matches[id]).filter(Boolean).map((match) => JSON.parse(JSON.stringify(match)) as MatchState);
    const savedSchedule = store.schedules[`${careerId || "default"}:${seasonNumber}`];
    for (const match of historicalMatches) {
      const fixture = savedSchedule?.fixtures.find((f) => f.matchId === match.id || f.id === match.id);
      if (fixture) { match.stage = fixture.stage; match.matchDay = fixture.matchDay; }
    }
    const report = generateSeasonReport(franchiseId, historicalFranchise.snapshot, historicalSquad, historicalMatches.filter((m) => m.homeFranchiseId === franchiseId || m.awayFranchiseId === franchiseId), archive.standings, historicalMatches, seasonNumber);
    return res.json({ report });
  }

  if (lifecycle && (lifecycle.phase !== "season_active" || lifecycle.seasonNumber !== seasonNumber)) return res.status(409).json({ error: "No archived report exists and this season is not active" });

  const franchise = store.franchiseList().find((f) => f.id === franchiseId);
  if (!franchise) {
    return res.status(404).json({ error: "Franchise not found" });
  }

  const activeSchedKey = careerId ? `${careerId}:${seasonNumber}` : `default:${seasonNumber}`;

  // Ensure all remaining league AI matches and tournament playoffs are fully simulated
  autoSimulateMatches({ targetSchedKey: activeSchedKey, userFranchiseId: franchiseId });
  recalculatePlayerSeasonStatsFromCompletedMatches(activeSchedKey);

  // Standings
  const standings = computeSeasonStandings(seasonNumber, careerId);

  // Squad players
  const squadIds = new Set(franchise.squadPlayerIds || []);
  const squadPlayers = store.playerList().filter((p) => p.franchiseId === franchiseId || squadIds.has(p.id));

  // Completed matches for franchise
  const activeSched = store.schedules[activeSchedKey] || Object.values(store.schedules).find((s) => Number(s?.seasonNumber) === seasonNumber);

  const activeMatchIds = new Set<string>();
  const fixtureMetaMap = new Map<string, { stage: any; matchDay: number }>();

  if (activeSched) {
    activeSched.fixtures.forEach((fix) => {
      if (fix.status === "completed" && fix.matchId) {
        activeMatchIds.add(fix.matchId);
        fixtureMetaMap.set(fix.matchId, { stage: fix.stage, matchDay: fix.matchDay });
      }
    });
  }

  const completedMatches: MatchState[] = [];
  const allSeasonMatches: MatchState[] = [];

  for (const m of Object.values(store.matches)) {
    if (m && m.status === "completed" && Number(m.seasonNumber ?? 1) === seasonNumber) {
      if (activeMatchIds.size === 0 || activeMatchIds.has(m.id)) {
        const meta = fixtureMetaMap.get(m.id);
        if (meta) {
          m.stage = meta.stage;
          m.matchDay = meta.matchDay;
        }
        allSeasonMatches.push(m);
        if (m.homeFranchiseId === franchiseId || m.awayFranchiseId === franchiseId) {
          completedMatches.push(m);
        }
      }
    }
  }

  const report = generateSeasonReport(
    franchiseId,
    franchise,
    squadPlayers,
    completedMatches,
    standings,
    allSeasonMatches,
    seasonNumber
  );

  res.json({ report });
});

