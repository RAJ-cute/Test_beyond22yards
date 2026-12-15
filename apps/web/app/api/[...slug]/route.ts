import type { MatchSimulationParams, StrategicDecision, StrategicMatchSession } from "@ifm/simulation-core";
import { NextRequest, NextResponse } from "next/server";
import { nanoid } from "nanoid";
import {
  MatchEngine,
  advanceStrategicMatch,
  validateStrategicDecision,
  selectOptimalPlayingXI,
  generateSeasonSchedule,
  generateJobOffers,
  computeSquadCompliance,
  StrategicAuctionEngine,
  getVenueByFranchiseId,
  PressConferenceEngine,
  PreMatchEngine,
  getCareerDashboard, initializeCareerPreseason, runOffseasonTransition, submitCareerRetentions, scoutCareerPlayer, respondCareerNarrative, completeCareerPreseason, publicCareerPlayer, generateSeasonReport, updatePlayerSeasonStatsFromMatch, updatePlayoffsFromStandings, getMatchWinnerId,
  hydrateCareerWorld,
  runCareerUniverseCommand,
  respondCareerRtm, startCareerPress, respondCareerPress, correctCareerPressClassification, isCareerPlayerAvailable, seededRandom, careerCalendarYear,
  continueFirstSeasonDomesticAuction, rebuildPlayerSeasonStats, getCumulativeIPLStats,
  projectMatchSocialPosts,
  projectCareerSocialPost,
  projectAuctionLotSocialPost,
  projectAuctionPersonaReaction,
  projectCareerBulletinPost,
  projectRevealedMatchSocialPosts,
  prepareIpl2027AuctionPlayers, buildCareerAuctionSets, refreshUnstartedCareerAuction, isCareerAuctionRegistered, startAcceleratedRound,
} from "@ifm/simulation-core";
import type {
  AuctionState,
  Franchise,
  ManagerCareer,
  MatchState,
  NewsItem,
  Player,
  SeasonSchedule,
  SeasonStandingEntry,
} from "@ifm/types";

const WEATHERS: MatchState["weather"][] = ["Clear", "Overcast", "Humid", "Dewy"];
import { generateFranchises, generatePlayerPool } from "../../../lib/engine/seed";

import { activeServerWorld, registerServerCareer, replaceServerWorld, withServerWorld, type ServerCareerWorld } from "../../../lib/serverCareerWorld";
import { startServerAuction, publicAuction, bidServerAuction, stepServerAuction, runServerAuctionLot, closeServerLot, fillServerAuctionSquads } from "../../../lib/serverCareerAuction";
import { computeSaveHmac, hasDangerousKeys, sanitizeWorldStateForExport, validateSaveImportBody } from "../../../lib/security/saveValidation";

function resolveServerPendingRtm(world: ServerCareerWorld, auction: AuctionState, careerId: string): void {
  if (!auction.hasPendingRtm) return;
  const next = hydrateCareerWorld(world, careerId);
  const cycle = next.careerWorlds[careerId]?.universe?.cycle;
  if (cycle?.pendingRtm) {
    const pending = cycle.pendingRtm;
    if (pending.stage === "request") {
      respondCareerRtm(next, careerId, { auctionId: auction.id, action: "decline" });
    } else if (pending.stage === "final_offer") {
      respondCareerRtm(next, careerId, { auctionId: auction.id, action: "final_offer", amountCr: pending.originalBidCr });
    } else if (pending.stage === "match") {
      respondCareerRtm(next, careerId, { auctionId: auction.id, action: "pass" });
    }
    auction.hasPendingRtm = !!next.careerWorlds[careerId]?.universe?.cycle?.pendingRtm;
    replaceServerWorld(next);
  } else {
    auction.hasPendingRtm = false;
  }
}

function getInitialData(_forceRefresh = false) {
  const world = activeServerWorld();
  return { players: Object.values(world.players), franchises: Object.values(world.franchises) };
}

function persistCareerEvents(careerId: string) {
  const world = activeServerWorld();
  world.socialPublishedIds ||= Object.fromEntries(world.socialFeed.map(post => [post.id, true] as const));
  const events = world.careerWorlds[careerId]?.events || [];

  for (const event of events.filter(e => e.visibility === "public")) {
    const post = projectCareerSocialPost(event, world.franchises, careerId, world.players);
    if (!post) continue;
    const existingIndex = world.socialFeed.findIndex(existing => existing.id === post.id);
    if (existingIndex < 0 && !world.socialPublishedIds[post.id]) world.socialFeed.unshift(post);
    else if (existingIndex >= 0 && !world.socialFeed[existingIndex].sourceEventId) world.socialFeed[existingIndex] = post;
    world.socialPublishedIds[post.id] = true;
  }
  for (const bulletin of world.careerWorlds[careerId]?.universe?.calendar?.bulletins || []) {
    const post = projectCareerBulletinPost(bulletin, careerId, world.players);
    if (!post) continue;
    if (!world.socialPublishedIds[post.id]) { world.socialFeed.unshift(post); world.socialPublishedIds[post.id] = true; }
  }
}

function syncAuctionSocialPosts(auction: AuctionState, careerId: string): void {
  const world = activeServerWorld();
  world.socialPublishedIds ||= Object.fromEntries(world.socialFeed.map(post => [post.id, true] as const));
  const known = new Set(world.socialFeed.map(post => post.id));
  for (let index = 0; index < auction.lots.length; index++) {
    for (const post of [projectAuctionLotSocialPost(auction, index, world.players, world.franchises, careerId),
      projectAuctionPersonaReaction(auction, index, world.players, world.franchises, careerId, world.socialFeed)]) {
      if (!post || known.has(post.id) || world.socialPublishedIds[post.id]) continue;
      world.socialFeed.unshift(post); known.add(post.id); world.socialPublishedIds[post.id] = true;
    }
  }
  if (world.socialFeed.length > 5000) world.socialFeed.length = 5000;
}

type ServerStrategicMatch = StrategicMatchSession & { matchDate: string };

function playServerStrategicMatch(session: ServerStrategicMatch, automate = false) {
  const result = advanceStrategicMatch(session, automate);
  if (result.match) finishServerMatch(result.match, session);
  else (activeServerWorld().strategicMatches ??= {})[session.id] = { ...session, timeout: result.timeout };
  return result;
}

function finishServerMatch(match: MatchState, session: ServerStrategicMatch) {
  const world = activeServerWorld();
  if (world.matches[match.id]) return;
  const { params, fixtureId, matchDate } = session;
  const careerId = session.careerId ?? "";
  const seasonNumber = params.seasonNumber ?? 1;
  const lifecycle = world.careerWorlds[careerId];
  const home = world.franchises[params.homeTeam.franchiseId];
  const away = world.franchises[params.awayTeam.franchiseId];
  let activeMatchDay = 1;
  for (const schedKey of Object.keys(activeServerWorld().schedules)) {
    const sched = activeServerWorld().schedules[schedKey];
    if (!sched) continue;
    const fixture = sched.fixtures.find((f) => f.status === "scheduled" && (fixtureId ? f.id === fixtureId : f.homeFranchiseId === home.id && f.awayFranchiseId === away.id));
    if (fixture) {
      fixture.status = "completed";
      fixture.matchId = match.id;
      fixture.result = match.result;
      activeMatchDay = fixture.matchDay;
      break;
    }
  }
  match.matchDay = activeMatchDay;

  activeServerWorld().matches[match.id] = match;
  if ([home.id, away.id].includes(session.coachId)) {
    const winnerId = getMatchWinnerId(match);
    for (const franchise of [home, away]) {
      const won = winnerId === franchise.id;
      if (!winnerId) franchise.currentStreak = { type: "None", count: 0 };
      else if (won) franchise.currentStreak = franchise.currentStreak.type === "W" ? { type: "W", count: franchise.currentStreak.count + 1 } : { type: "W", count: 1 };
      else franchise.currentStreak = franchise.currentStreak.type === "L" ? { type: "L", count: franchise.currentStreak.count + 1 } : { type: "L", count: 1 };
    }
    const triggerCareer = world.careers[careerId];
    if (triggerCareer) {
      // Queue only a post-match continuation marker here. Post-match press
      // conference is released by scorecard Continue.
      world.pendingPostMatchConversationMatchIds ||= [];
      if (!world.pendingPostMatchConversationMatchIds.includes(match.id)) world.pendingPostMatchConversationMatchIds.push(match.id);
    }
    world.pendingSocialMatchIds ||= [];
    if (!world.pendingSocialMatchIds.includes(match.id)) world.pendingSocialMatchIds.push(match.id);
  } else {
    world.socialPublishedIds ||= Object.fromEntries(world.socialFeed.map(post => [post.id, true] as const));
    const existingSocialIds = new Set(world.socialFeed.map(post => post.id));
    const posts = projectMatchSocialPosts(match, world.franchises, world.players, careerId, Object.values(world.matches), world.socialFeed)
      .filter(post => !existingSocialIds.has(post.id) && !world.socialPublishedIds![post.id]);
    world.socialFeed.unshift(...posts);
    for (const post of posts) world.socialPublishedIds[post.id] = true;
    if (world.socialFeed.length > 5000) world.socialFeed.length = 5000;
  }
  if (lifecycle && matchDate > lifecycle.calendarDate) lifecycle.calendarDate = matchDate;
  for (const id of [...home.squadPlayerIds, ...away.squadPlayerIds]) {
    const player = world.players[id];
    if (player) world.players[id] = updatePlayerSeasonStatsFromMatch(player, match);
  }
  const table = currentStandings(careerId, seasonNumber);
  const schedule = activeServerWorld().schedules[`${careerId}:${seasonNumber}`];
  if (schedule) updatePlayoffsFromStandings(schedule, table, activeServerWorld().matches);
  if (world.strategicMatches) delete world.strategicMatches[match.id];
}

function startServerAcceleratedRound(world: ReturnType<typeof activeServerWorld>, auction: AuctionState, careerId: string) {
  const recalled = startAcceleratedRound(auction, Object.values(world.franchises), world.players);
  const lifecycle = world.careerWorlds[careerId];
  if (recalled === 0 && lifecycle?.phase === "auction") {
    lifecycle.phase = "preseason";
    lifecycle.revision++;
  }
  return recalled;
}

async function finishLegacyFirstSeasonDomesticRound(auction: AuctionState, careerId: string): Promise<void> {
  const world = activeServerWorld();
  if (auction.status !== "completed" || auction.seasonNumber !== 2027
    || world.careerWorlds[careerId]?.phase !== "preseason"
    || auction.lots.some(lot => world.players[lot.playerId]?.syntheticProspect)) return;
  try { continueFirstSeasonDomesticAuction(world, careerId, auction.id); }
  catch { return; }
  let processed = 0;
  while ((auction as AuctionState).status === "in_progress") {
    if (auction.awaitingAcceleratedDecision && !startServerAcceleratedRound(world, auction, careerId)) break;
    runServerAuctionLot(world, auction, careerId, true);
    closeServerLot(world, auction);
    if (++processed % 10 === 0) await new Promise(resolve => setTimeout(resolve, 0));
  }
  fillServerAuctionSquads(world, auction, careerId, true);
  syncAuctionSocialPosts(auction, careerId);
}
function currentStandings(careerId: string, season: number): SeasonStandingEntry[] {
  const world = activeServerWorld();
  const rows = Object.fromEntries(Object.values(world.franchises).map(f => [f.id, {franchiseId: f.id, played: 0, won: 0, lost: 0, noResult: 0, points: 0, netRunRate: 0}]));
  const rates = Object.fromEntries(Object.keys(rows).map(id => [id, {runs: 0, balls: 0, conceded: 0, bowled: 0}]));
  const schedule = world.schedules[`${careerId}:${season}`];
  for (const fix of schedule?.fixtures || []) {
    if (fix.stage !== "League" || fix.status !== "completed" || !fix.matchId) continue;
    const match = world.matches[fix.matchId];
    if (!match) continue;
    const winner = getMatchWinnerId(match);
    // Super overs are excluded. An all-out innings consumes its full quota for NRR.
    if (winner && !match.isWashout) {
      for (const [index, innings] of match.innings.slice(0, 2).entries()) {
        const quota = (match.dlsTarget?.revisedOvers || 20) * 6;
        const adjustedFirst = index === 0 && !!match.dlsTarget;
        const balls = adjustedFirst || innings.wickets >= 10 ? quota : Math.floor(innings.oversBowled) * 6 + Math.round((innings.oversBowled % 1) * 10);
        const runs = adjustedFirst ? match.dlsTarget!.revisedTarget - 1 : innings.totalRuns;
        const batting = rates[innings.battingFranchiseId];
        const bowling = rates[innings.bowlingFranchiseId];
        if (batting) {batting.runs += runs; batting.balls += balls;}
        if (bowling) {bowling.conceded += runs; bowling.bowled += balls;}
      }
    }
    for (const id of [fix.homeFranchiseId, fix.awayFranchiseId]) {
      const row = rows[id]; if (!row) continue;
      row.played++;
      if (!winner) { row.noResult++; row.points++; }
      else if (winner === id) {row.won++; row.points += 2;}
      else row.lost++;
    }
  }
  for (const row of Object.values(rows)) {
    const rate = rates[row.franchiseId];
    if (rate.balls && rate.bowled) row.netRunRate = Number((6 * rate.runs / rate.balls - 6 * rate.conceded / rate.bowled).toFixed(3));
  }
  const result = Object.values(rows).sort((a,b) => b.points - a.points || b.netRunRate - a.netRunRate || b.won - a.won || a.franchiseId.localeCompare(b.franchiseId));
  world.standings[`${careerId}:${season}`] = result;
  return result;
}

async function handleGET(req: NextRequest, { params }: { params: Promise<{ slug: string[] }> }) {
  const { slug } = await params;
  const path = slug.join("/");
  const headerCareer = req.headers.get("x-career-id");
  const url = new URL(req.url);
  const queryCareer = url.searchParams.get("careerId");
  if (slug[0] === "career" && slug.length > 1 && headerCareer && slug[1] !== headerCareer) return NextResponse.json({error: "Career does not belong to this session"}, {status: 403});
  if (slug[0] === "auction" && (slug[1] === "active" || slug[1] === "preview-lots") && slug[2] && headerCareer && slug[2] !== headerCareer) {
    return NextResponse.json({ error: "Career does not belong to this session" }, { status: 403 });
  }
  if (queryCareer && headerCareer && queryCareer !== headerCareer) {
    return NextResponse.json({ error: "Career does not belong to this session" }, { status: 403 });
  }
  if (slug[0] === "auction" && slug[2] === "progress") {
    const auction = activeServerWorld().auctions[slug[1]];
    if (!auction) return NextResponse.json({ error: "Auction not found" }, { status: 404 });
    return NextResponse.json({
      resolvedLots: auction.lots.filter(lot => lot.status === "sold" || lot.status === "unsold").length,
      totalLots: auction.lots.length,
    }, { headers: { "Cache-Control": "no-store" } });
  }
  const forceRefresh = url.searchParams.has("refresh") || url.searchParams.has("reset");
  const { players, franchises } = getInitialData(forceRefresh);
  const playerMap = new Map(players.map((p) => [p.id, p]));
  const franchiseMap = new Map(franchises.map((f) => [f.id, f]));

  if (path === "matches") {
    const franchiseId = url.searchParams.get("franchiseId");
    return NextResponse.json({matches: Object.values(activeServerWorld().matches).filter(m => !franchiseId || m.homeFranchiseId === franchiseId || m.awayFranchiseId === franchiseId)});
  }

  // 1. Health
  if (path === "health") {
    return NextResponse.json({ status: "ok" });
  }

  // 2. Franchises
  if (path === "franchises") {
    return NextResponse.json({ franchises });
  }
  if (path.startsWith("franchises/")) {
    const id = slug[1];
    const franchise = franchiseMap.get(id);
    if (!franchise) return NextResponse.json({ error: "Franchise not found" }, { status: 404 });
    const squad = (franchise.squadPlayerIds || []).map((pid) => playerMap.get(pid)).filter(Boolean);
    return NextResponse.json({ franchise, squad: (squad as Player[]).map(publicCareerPlayer) });
  }

  // 3. Players
  if (path === "players") {
    const requestedSeason = Number(url.searchParams.get("seasonNumber"));
    const careerId = req.headers.get("x-career-id");
    const world = activeServerWorld();
    if (Number.isInteger(requestedSeason) && requestedSeason > 0 && careerId && world.careers[careerId]?.currentSeason === requestedSeason) {
      const schedule = world.schedules[`${careerId}:${requestedSeason}`];
      if (schedule) rebuildPlayerSeasonStats(world.players, world.matches, schedule);
      const archives = world.careerWorlds[careerId]?.archives;
      for (const player of Object.values(world.players)) player.careerStats = getCumulativeIPLStats(player, archives);
    }
    const search = url.searchParams.get("search")?.toLowerCase();
    const role = url.searchParams.get("role");
    const franchiseId = url.searchParams.get("franchiseId");
    const freeAgent = url.searchParams.get("freeAgent") === "true";

    let list = Object.values(world.players);
    if (search) list = list.filter((p) => p.name.toLowerCase().includes(search));
    if (role) list = list.filter((p) => p.role === role);
    if (franchiseId) {
      const franchise = franchiseMap.get(franchiseId);
      if (franchise && franchise.squadPlayerIds && franchise.squadPlayerIds.length > 0) {
        const squadSet = new Set(franchise.squadPlayerIds);
        list = list.filter((p) => squadSet.has(p.id));
      } else {
        list = list.filter((p) => p.franchiseId === franchiseId || (!p.franchiseId && p.preAuctionFranchiseId === franchiseId));
      }
    }
    if (freeAgent) list = list.filter((p) => !p.franchiseId && (!p.retirementStatus || p.retirementStatus === "active"));

    return NextResponse.json({ players: list.map(publicCareerPlayer), total: list.length });
  }
  if (path.startsWith("players/")) {
    const id = slug[1];
    const player = playerMap.get(id);
    if (!player) return NextResponse.json({ error: "Player not found" }, { status: 404 });
    const careerId = req.headers.get("x-career-id");
    if (careerId && activeServerWorld().careers[careerId]) {
      player.careerStats = getCumulativeIPLStats(player, activeServerWorld().careerWorlds[careerId]?.archives);
    }
    return NextResponse.json({ player: publicCareerPlayer(player) });
  }

  if (slug[0] === "career" && slug[2] === "offseason") {
    try {
      const current = activeServerWorld();
      const migrated = hydrateCareerWorld(current, slug[1]);
      if (Object.values(migrated.players).some(p => p.acquisitionPriceCr !== current.players[p.id]?.acquisitionPriceCr)) replaceServerWorld(migrated);
      return NextResponse.json(getCareerDashboard(activeServerWorld(), slug[1]));
    }
    catch (error) { return NextResponse.json({error: error instanceof Error ? error.message : "Career not found"}, {status: 404}); }
  }
  if (slug[0] === "career" && slug[2] === "history") {
    try { const d = getCareerDashboard(activeServerWorld(), slug[1]); return NextResponse.json({archives: d.archives, lifetimeStats: d.lifetimeStats, hallOfFame: d.hallOfFame}); }
    catch { return NextResponse.json({error: "Career not found"}, {status: 404}); }
  }
  // 4. Career
  if (path === "career") {
    return NextResponse.json({ careers: Object.values(activeServerWorld().careers) });
  }
  if (path.startsWith("career/") && slug.length === 2) {
    const id = slug[1];
    let career = activeServerWorld().careers[id];
    if (!career) return NextResponse.json({error: "Career not found; restore your save"}, {status: 404});
    return NextResponse.json({ career });
  }
  if (path.startsWith("career/") && slug[2] === "job-offers") {
    const id = slug[1];
    const career = activeServerWorld().careers[id] || {
      id,
      managerName: "Manager",
      nationality: "Indian",
      strategyStyle: "Balanced",
      reputation: 35,
      currentFranchiseId: null,
      currentSeason: 2027,
      jobHistory: [],
      trophyCabinet: [],
      createdAt: new Date().toISOString(),
    };
    const offers = generateJobOffers(career, franchises).map((o) => ({
      ...o.franchise,
      compatibilityScore: o.compatibilityScore,
      matchReason: o.matchReason,
    }));
    return NextResponse.json({ tier: "Open Market", offers });
  }

  // 5. Matches
  if (path === "matches/pending-press/next") {
    const world = activeServerWorld(), careerId = url.searchParams.get("careerId") || "", franchiseId = url.searchParams.get("franchiseId") || "";
    const career = world.careers[careerId];
    if (!career || career.currentFranchiseId !== franchiseId) return NextResponse.json({ error: "Valid career and franchise are required" }, { status: 400 });
    const matchId = (world.pendingPressConferenceMatchIds || []).find(id => {
      const match = world.matches[id]; return match && (world.postMatchConversationReleasedMatchIds || []).includes(id) && (match.homeFranchiseId === franchiseId || match.awayFranchiseId === franchiseId);
    });
    return NextResponse.json({ match: matchId ? world.matches[matchId] : null });
  }
  if (path === "matches/strategic/active") {
    const session = Object.values(activeServerWorld().strategicMatches ?? {}).find(item => item.fixtureId === url.searchParams.get("fixtureId"));
    return NextResponse.json({ id: session?.id ?? null });
  }
  if (path.startsWith("matches/") && slug.length === 2) {
    const id = slug[1];
    const match = activeServerWorld().matches[id];
    const session = activeServerWorld().strategicMatches?.[id];
    if (session?.timeout) return NextResponse.json({ id, timeout: session.timeout, coachId: session.coachId });
    if (!match) return NextResponse.json({ error: "Match not found" }, { status: 404 });
    return NextResponse.json({ match });
  }

  // 6. Season / Fixtures / Standings / Reports
  if (path.startsWith("season/") && slug[2] === "fixtures") {
    const seasonNumber = Number(slug[1]) || 1;
    const careerId = url.searchParams.get("careerId") || "default";
    const key = `${careerId}:${seasonNumber}`;
    const lifecycle = activeServerWorld().careerWorlds[careerId];
    const archive = lifecycle?.archives.find(a => a.seasonNumber === seasonNumber);
    if (lifecycle && !archive && lifecycle.seasonNumber !== seasonNumber) return NextResponse.json({error: "Requested season is not current and has no archive."}, {status: 409});
    let sched = activeServerWorld().schedules[key];
    if (!archive && lifecycle && !["season_active", "preseason"].includes(lifecycle.phase)) {
      return NextResponse.json({schedule: {seasonNumber, currentMatchDay: 1, fixtures: []}});
    }
    if (!sched) {
      const generated = generateSeasonSchedule(franchises.map((f) => f.id), seasonNumber);
      activeServerWorld().schedules[key] = generated;
      sched = generated;
    }
    return NextResponse.json({ schedule: sched });
  }

  if (path.startsWith("season/") && slug[2] === "standings") {
    const seasonNumber = Number(slug[1]) || 1;
    const careerId = url.searchParams.get("careerId") || req.headers.get("x-career-id") || "default";
    const lifecycle = activeServerWorld().careerWorlds[careerId];
    const archive = lifecycle?.archives.find(a => a.seasonNumber === seasonNumber);
    if (archive) return NextResponse.json({seasonNumber, standings: archive.standings});
    if (lifecycle && lifecycle.seasonNumber !== seasonNumber) return NextResponse.json({error: "Requested season is not current and has no archive."}, {status: 409});
    const standings = currentStandings(careerId, seasonNumber);
    return NextResponse.json({ standings });
  }

  if (path.startsWith("season/") && slug[2] === "squad-ovrs") {
    const seasonNumber = Number(slug[1]);
    const careerId = url.searchParams.get("careerId") || req.headers.get("x-career-id") || "default";
    const lifecycle = activeServerWorld().careerWorlds[careerId];
    const archive = lifecycle?.archives.find(a => a.seasonNumber === seasonNumber);
    if (lifecycle && !archive && lifecycle.seasonNumber !== seasonNumber) return NextResponse.json({error: "Requested season is not current and has no archive."}, {status: 409});
    const squadOvrs: Record<string, number> = {};
    for (const f of franchises) {
      const ratings = archive ? archive.players.filter(p => p.franchiseId === f.id).map(p => p.overall)
        : (f.squadPlayerIds || []).map(id => playerMap.get(id)).filter((p): p is Player => !!p && p.franchiseId === f.id).map(p => p.ratings.overall);
      const topXI = ratings.sort((a, b) => b - a).slice(0, 11);
      squadOvrs[f.id] = topXI.length ? Math.round(topXI.reduce((sum, value) => sum + value, 0) / topXI.length) : 70;
    }
    return NextResponse.json({ squadOvrs });
  }

  if (path.startsWith("season/") && slug[2] === "report") {
    const season = Number(slug[1]);
    const careerId = url.searchParams.get("careerId") || req.headers.get("x-career-id") || "default";
    const world = activeServerWorld();
    const career = world.careers[careerId];
    const franchiseId = url.searchParams.get("franchiseId") || career?.currentFranchiseId;
    const archive = world.careerWorlds[careerId]?.archives.find(a => a.seasonNumber === season);
    if (!archive && url.searchParams.get("completedOnly") === "true"
      && (career?.currentSeason !== season || !getCareerDashboard(world, careerId).canAdvance)) {
      return NextResponse.json({error: "This season is not complete"}, {status: 409});
    }

    const historicalFranchise = archive?.franchises.find(f => f.franchiseId === franchiseId);
    const franchise = archive ? historicalFranchise?.snapshot : franchiseId ? franchiseMap.get(franchiseId) : undefined;
    if (!franchise) return NextResponse.json({error: "Franchise not found"}, {status: 404});
    const schedule = world.schedules[`${careerId}:${season}`];
    const fixturesByMatch = new Map(schedule?.fixtures.map(f => [f.matchId || f.id, f]));
    const matchIds = archive?.matchIds ?? [...fixturesByMatch.keys()];
    const seasonMatches = matchIds
      .map(id => world.matches[id])
      .filter((match): match is MatchState => match?.status === "completed")
      .map(match => {
        const fixture = fixturesByMatch.get(match.id);
        return fixture ? {...match, stage: fixture.stage, matchDay: fixture.matchDay} : match;
      });

    const squad = archive && historicalFranchise
      ? archive.players
        .filter(p => historicalFranchise.squadPlayerIds.includes(p.playerId))
        .map(p => {
          const source = world.players[p.playerId];
          return {
            ...source, id: p.playerId, name: p.name, franchiseId: p.franchiseId, age: p.age,
            ratings: {...source?.ratings, ...p.ratings, overall: Math.round(p.overall)},
            acquisitionPriceCr: p.acquisitionPriceCr, currentSeasonStats: p.currentSeasonStats,
            recentMatchLogs: p.recentMatchLogs,
          };
        })
      : players.filter(p => p.franchiseId === franchiseId);
    const franchiseMatches = seasonMatches.filter(m => m.homeFranchiseId === franchise.id || m.awayFranchiseId === franchise.id);
    const standings = archive?.standings ?? currentStandings(careerId, season);
    return NextResponse.json({report: generateSeasonReport(franchise.id, franchise, squad, franchiseMatches, standings, seasonMatches, season)});

  }

  // 7. News & Social
  if (path === "news") {
    return NextResponse.json({ news: activeServerWorld().news });
  }
  if (path === "social" || path.startsWith("social/")) {
    const feed = activeServerWorld().socialFeed;
    return NextResponse.json({ tweets: feed, posts: feed, total: feed.length, hasMore: false });
  }



  // 9. Auction
  if (path.startsWith("auction/active/")) {
    const careerId = slug[2];
    const activeWorld = activeServerWorld(), career = activeWorld.careers[careerId];
    const auction = Object.values(activeWorld.auctions).find((a) => a.seasonNumber === career?.currentSeason) || null;
    if (auction && career) refreshUnstartedCareerAuction(auction, activeWorld.players, id => isCareerAuctionRegistered(activeWorld, career.id, id), career.id);
    if (auction) await finishLegacyFirstSeasonDomesticRound(auction, careerId);

    return NextResponse.json({ auction: auction ? publicAuction(auction) : null });
  }
  if (path.startsWith("auction/preview-lots/")) {
    const world = activeServerWorld();
    const career = world.careers[slug[2]];
    if (!career) return NextResponse.json({ error: "Career not found" }, { status: 404 });
    if (career.currentSeason === 2027) prepareIpl2027AuctionPlayers(world.players);
    const available = Object.values(world.players).filter(player => isCareerAuctionRegistered(world, career.id, player.id));
    const auction = Object.values(world.auctions).find(item => item.seasonNumber === career.currentSeason);
    if (auction) refreshUnstartedCareerAuction(auction, world.players, id => isCareerAuctionRegistered(world, career.id, id), career.id);
    const lots = auction?.lots || buildCareerAuctionSets(available, career.currentSeason, world.careerWorlds[career.id]?.rules.auctionType || "mega", career.id);
    const setMap = new Map<string, { code: string; name: string; players: ReturnType<typeof publicCareerPlayer>[] }>();
    for (const lot of lots) {
      const player = world.players[lot.playerId];
      if (!player) continue;
      const code = lot.setCode || "RES";
      const group: { code: string; name: string; players: ReturnType<typeof publicCareerPlayer>[] } = setMap.get(code) || { code, name: lot.setName || code, players: [] };
      group.players.push(publicCareerPlayer(player));
      setMap.set(code, group);
    }
    return NextResponse.json({ sets: [...setMap.values()], totalPlayers: available.length, totalLots: lots.length });
  }
  if (path.startsWith("auction/squad-compliance/")) {
    const franchiseId = slug[2];
    const franchise = franchiseMap.get(franchiseId);
    const squad = (franchise?.squadPlayerIds || []).map((id) => playerMap.get(id)).filter(Boolean) as Player[];
    return NextResponse.json({ report: computeSquadCompliance(squad) });
  }
  if (path.startsWith("auction/") && slug.length === 2) {
    const id = slug[1];
    const auction = activeServerWorld().auctions[id] || null;
    if (auction) {
      const career = Object.values(activeServerWorld().careers).find(item => item.currentSeason === auction.seasonNumber);
      if (career) refreshUnstartedCareerAuction(auction, activeServerWorld().players, playerId => isCareerAuctionRegistered(activeServerWorld(), career.id, playerId), career.id);
      if (career) await finishLegacyFirstSeasonDomesticRound(auction, career.id);
    }
    return NextResponse.json({ auction: auction ? publicAuction(auction) : null });
  }

  // 10. Injuries
  if (path === "injuries" || path === "injuries/active") {
    return NextResponse.json({ injuries: [] });
  }

  // 11. Save Export
  if (path === "save/export") {
    const careerId = url.searchParams.get("careerId") || headerCareer || "default";
    const exportedAt = new Date().toISOString();
    const version = "1.0";
    const worldState = sanitizeWorldStateForExport(activeServerWorld());
    const signature = computeSaveHmac(careerId, worldState, exportedAt, version);
    return NextResponse.json({
      version,
      exportedAt,
      sessionKey: careerId,
      signature,
      worldState,
    }, { headers: { "Cache-Control": "no-store" } });
  }

  return NextResponse.json({ error: "Not found" }, { status: 404 });
}

async function handlePOST(req: NextRequest, { params }: { params: Promise<{ slug: string[] }> }) {
  const { slug } = await params;
  const path = slug.join("/");
  const headerCareer = req.headers.get("x-career-id");
  if (slug[0] === "career" && slug.length > 1 && headerCareer && slug[1] !== headerCareer) return NextResponse.json({error: "Career does not belong to this session"}, {status: 403});
  const body = (await req.json().catch(() => ({}))) as Record<string, any>;
  if (hasDangerousKeys(body)) {
    return NextResponse.json({ error: "Invalid request payload" }, { status: 400 });
  }
  if (typeof body.careerId === "string" && body.careerId && headerCareer && body.careerId !== headerCareer && path !== "save/import") {
    return NextResponse.json({ error: "Career does not belong to this session" }, { status: 403 });
  }
  let { players, franchises } = getInitialData();
  let playerMap = new Map(players.map((p) => [p.id, p]));
  let franchiseMap = new Map(franchises.map((f) => [f.id, f]));

  if (slug[0] === "career" && (slug[2] === "offseason" || slug[2] === "season-review" || slug[2] === "preseason")) {
    try {
      const world = activeServerWorld();
      const universeCommand = slug[3] === "calendar" && slug[4] === "advance" ? "calendar/advance"
        : slug[3] === "cycle" && slug[4] === "configure" ? "cycle/configure"
        : slug[3] === "trades" && slug[4] === "propose" ? "trades/propose"
        : slug[3] === "trades" && slug[5] === "respond" ? "trades/respond"
        : slug[3] === "registration" ? "registration" : slug[3] === "replacement" ? "replacement"
          : slug[3] === "story" && slug[4] === "respond" ? "story/respond"
          : slug[3] === "retirement" && slug[4] === "reconsider" ? "retirement/reconsider" : undefined;
      if (universeCommand) {
        const result = runCareerUniverseCommand(world, slug[1], universeCommand, {...body, ...(universeCommand === "trades/respond" ? {tradeId: slug[4]} : {})});
        replaceServerWorld(result.world); persistCareerEvents(slug[1]); return NextResponse.json(result.dashboard);
      }
      let result;
      if (slug[2] === "season-review" || slug[3] === "advance") {
        currentStandings(slug[1], world.careers[slug[1]]?.currentSeason);
        result = runOffseasonTransition(world, slug[1], body.expectedSeason, body.expectedRevision);
      } else if (slug[3] === "retentions") {
        if (!Array.isArray(body.retainedPlayerIds) || !body.retainedPlayerIds.every((id: unknown) => typeof id === "string")) throw new Error("retainedPlayerIds must be an array of IDs");
        result = submitCareerRetentions(world, slug[1], body.retainedPlayerIds);
      } else if (slug[3] === "scout") {
        if (typeof body.playerId !== "string") throw new Error("playerId is required");
        result = scoutCareerPlayer(world, slug[1], body.playerId);
      } else if (slug[3] === "respond") {
        if (typeof body.eventId !== "string" || !["support", "accountability", "measured"].includes(body.response)) throw new Error("A valid event and response are required");
        result = respondCareerNarrative(world, slug[1], body.eventId, body.response);
      } else if (slug[2] === "preseason" && slug[3] === "complete") result = completeCareerPreseason(world, slug[1]);
      else return NextResponse.json({error: "Unknown career action"}, {status: 404});
      replaceServerWorld(result.world);
      persistCareerEvents(slug[1]);
      return NextResponse.json(result.dashboard);
    } catch (error) { return NextResponse.json({error: error instanceof Error ? error.message : "Career action failed"}, {status: 409}); }
  }
  if (slug[0] === "auction") {
    try {
      const world = activeServerWorld();
      const careerId = String(body.careerId || req.headers.get("x-career-id") || "");
      if (slug[1] === "start") return NextResponse.json({auction: publicAuction(startServerAuction(world, careerId))}, {status: 201});
      const auction = world.auctions[slug[1]];
      if (!auction || auction.seasonNumber !== world.careers[careerId]?.currentSeason) throw new Error("Current career auction not found");
      if (slug[2] === "accelerated-decision") {
        if (!auction.awaitingAcceleratedDecision || !["participate", "automate"].includes(body.mode)) throw new Error("Accelerated decision is not pending");
        const recalled = startServerAcceleratedRound(world, auction, careerId);
        if (recalled === 0) {
          fillServerAuctionSquads(world, auction, careerId, false);
        }
        return NextResponse.json({ auction: publicAuction(auction), recalled });
      }
      if (slug[2] === "rtm") {
        const next = hydrateCareerWorld(world, careerId);
        const beforeRtm = JSON.stringify(next.careerWorlds[careerId].universe?.cycle);
        const result = respondCareerRtm(next, careerId, {auctionId: auction.id, action: body.action, amountCr: body.amountCr});
        const nextAuction = next.auctions[result.auctionId];
        nextAuction.hasPendingRtm = !!next.careerWorlds[careerId].universe?.cycle?.pendingRtm;
        if (JSON.stringify(next.careerWorlds[careerId].universe?.cycle) !== beforeRtm) next.careerWorlds[careerId].revision++;
        replaceServerWorld(next);
        if (result.ready && nextAuction.currentLotIndex === result.lotIndex && nextAuction.lots[result.lotIndex]?.status === "live") closeServerLot(activeServerWorld(), nextAuction);
        syncAuctionSocialPosts(nextAuction, careerId);
        if (nextAuction.status === "completed") fillServerAuctionSquads(activeServerWorld(), nextAuction, careerId, false);
        return NextResponse.json({auction: publicAuction(nextAuction)});
      }
      if (slug[2] === "user-bid") { bidServerAuction(world, auction, careerId); return NextResponse.json({auction: publicAuction(auction), lot: auction.lots[auction.currentLotIndex], player: publicCareerPlayer(world.players[auction.lots[auction.currentLotIndex].playerId])}); }
      if (slug[2] === "step") return NextResponse.json({auction: publicAuction(auction), lot: auction.lots[auction.currentLotIndex], ...stepServerAuction(world, auction, careerId)});
      if (slug[2] === "pass") {
        if (!body.hammerSold && stepServerAuction(world, auction, careerId).bidPlaced) return NextResponse.json({auction: publicAuction(auction), lot: auction.lots[auction.currentLotIndex]});
        const lot = closeServerLot(world, auction);
        syncAuctionSocialPosts(auction, careerId);
        if (auction.status === "completed") fillServerAuctionSquads(world, auction, careerId, false);
        return NextResponse.json({auction: publicAuction(auction), lot});
      }
      if (slug[2] === "auto-lot") {
        runServerAuctionLot(world, auction, careerId, body.includeUserFranchise !== false);
        const lot = closeServerLot(world, auction);
        syncAuctionSocialPosts(auction, careerId);
        if (auction.status === "completed") fillServerAuctionSquads(world, auction, careerId, body.includeUserFranchise !== false);
        return NextResponse.json({auction: publicAuction(auction), lot});
      }
      if (slug[2] === "skip-set") {
        if (auction.status !== "in_progress" || auction.awaitingAcceleratedDecision) {
          throw new Error("No active set to skip");
        }
        const startingLot = auction.lots[auction.currentLotIndex];
        if (!startingLot) throw new Error("No live lot");
        const targetSetKey = startingLot.setCode || startingLot.setName || "";

        while (
          (auction as AuctionState).status !== "completed" &&
          !auction.awaitingAcceleratedDecision &&
          auction.currentLotIndex < auction.lots.length
        ) {
          const current = auction.lots[auction.currentLotIndex];
          if (!current) break;
          const lotSetKey = current.setCode || current.setName || "";
          if (lotSetKey !== targetSetKey) break;

          if (auction.hasPendingRtm) {
            resolveServerPendingRtm(world, auction, careerId);
            closeServerLot(world, auction);
          } else {
            runServerAuctionLot(world, auction, careerId, body.includeUserFranchise === true);
            closeServerLot(world, auction);
            if (auction.hasPendingRtm) {
              resolveServerPendingRtm(world, auction, careerId);
              closeServerLot(world, auction);
            }
          }
        }
        syncAuctionSocialPosts(auction, careerId);
        if ((auction as AuctionState).status === "completed") {
          await finishLegacyFirstSeasonDomesticRound(auction, careerId);
          fillServerAuctionSquads(world, auction, careerId, body.includeUserFranchise === true);
        }
        const nextLot = (auction as AuctionState).status === "in_progress" ? auction.lots[auction.currentLotIndex] : undefined;
        return NextResponse.json({
          auction: publicAuction(auction),
          skippedSetCode: startingLot.setCode || startingLot.setName || null,
          nextSetCode: nextLot?.setCode || nextLot?.setName || null,
        });
      }
      if (slug[2] === "auto-complete" || slug[2] === "auto-finish" || slug[2] === "auto-auction") {
        let processedLots = 0;
        while (auction.status === "in_progress") {
          if (auction.awaitingAcceleratedDecision && !startServerAcceleratedRound(world, auction, careerId)) break;
          if (auction.hasPendingRtm) {
            resolveServerPendingRtm(world, auction, careerId);
          }
          runServerAuctionLot(world, auction, careerId, body.includeUserFranchise !== false);
          closeServerLot(world, auction);
          if (auction.hasPendingRtm) {
            resolveServerPendingRtm(world, auction, careerId);
            closeServerLot(world, auction);
          }
          if (++processedLots % 10 === 0) await new Promise<void>(resolve => setImmediate(resolve));
        }
        syncAuctionSocialPosts(auction, careerId);
        if (auction.status === "completed") {
          await finishLegacyFirstSeasonDomesticRound(auction, careerId);
          fillServerAuctionSquads(world, auction, careerId, body.includeUserFranchise !== false);
        }
        return NextResponse.json({auction: publicAuction(auction)});
      }
      return NextResponse.json({error: "Unknown auction action"}, {status: 404});
    } catch (error) { return NextResponse.json({error: error instanceof Error ? error.message : "Auction action failed"}, {status: 409}); }
  }

  // 1. Create Career
  if (path === "career") {
    const { managerName = "Manager", nationality = "Indian", strategyStyle = "Balanced" } = body;
    const id = nanoid(10);
    const career: ManagerCareer = {
      id,
      managerName: String(managerName).slice(0, 40),
      nationality: String(nationality).slice(0, 30),
      strategyStyle,
      reputation: 35,
      currentFranchiseId: null,
      currentSeason: 2027,
      jobHistory: [],
      trophyCabinet: [],
      createdAt: new Date().toISOString(),
    };
    activeServerWorld().careers[id] = career;
    registerServerCareer(id, req.headers.get("x-internal-session-sid") || undefined);
    return NextResponse.json({ career }, { status: 201 });
  }

  // 1b. Franchise Management Actions (owned franchise only)
  if (slug[0] === "franchises" && slug.length >= 3) {
    const franchise = franchiseMap.get(slug[1]);
    if (!franchise) return NextResponse.json({ error: "Franchise not found" }, { status: 404 });
    const world = activeServerWorld();
    const activeCareer = (headerCareer ? world.careers[headerCareer] : undefined) || Object.values(world.careers)[0];
    if (activeCareer && activeCareer.currentFranchiseId !== franchise.id) {
      return NextResponse.json({ error: "This franchise is not your current employer." }, { status: 403 });
    }
    if (slug[2] === "facilities" && slug[3] === "upgrade") {
      const facilityType = body.facilityType as "medicalFacilityLevel" | "trainingAcademyLevel" | "analyticsSuiteLevel" | "stadiumInfrastructureLevel" | undefined;
      if (!facilityType || !["medicalFacilityLevel", "trainingAcademyLevel", "analyticsSuiteLevel", "stadiumInfrastructureLevel"].includes(facilityType)) {
        return NextResponse.json({ error: "Invalid facilityType" }, { status: 400 });
      }
      franchise.facilities ??= { medicalFacilityLevel: 2, trainingAcademyLevel: 2, analyticsSuiteLevel: 2, stadiumInfrastructureLevel: 2 };
      const currentLevel = franchise.facilities[facilityType] || 1;
      if (currentLevel >= 5) return NextResponse.json({ error: "Facility already at maximum Level 5" }, { status: 400 });
      const upgradeCostCr = 2.5 * currentLevel;
      if (franchise.purseRemainingCr < upgradeCostCr) {
        return NextResponse.json({ error: `Insufficient purse. Upgrade requires ₹${upgradeCostCr.toFixed(1)} Cr` }, { status: 400 });
      }
      franchise.purseRemainingCr = +(franchise.purseRemainingCr - upgradeCostCr).toFixed(2);
      franchise.facilities[facilityType] = currentLevel + 1;
      return NextResponse.json({ franchise });
    }
    if (slug[2] === "pitch" && slug[3] === "prepare") {
      const pitchCondition = body.pitchCondition as "Batting" | "Balanced" | "Bowling" | "Spin-friendly" | undefined;
      if (!pitchCondition || !["Batting", "Balanced", "Bowling", "Spin-friendly"].includes(pitchCondition)) {
        return NextResponse.json({ error: "Invalid pitchCondition" }, { status: 400 });
      }
      franchise.homePitchCondition = pitchCondition;
      if (franchise.staff?.groundStaff) franchise.staff.groundStaff.pitchPreference = pitchCondition;
      return NextResponse.json({ franchise, message: `Home pitch condition set to ${pitchCondition} by Ground Curator.` });
    }
    if (slug[2] === "medical" && slug[3] === "rehab") {
      const playerId = typeof body.playerId === "string" ? body.playerId : "";
      const player = playerMap.get(playerId);
      if (!player || player.franchiseId !== franchise.id) return NextResponse.json({ error: "Player not found in franchise squad" }, { status: 400 });
      if (player.injuryStatus === "Fit" || player.injuryWeeksRemaining <= 0) {
        return NextResponse.json({ error: "Player is currently fully fit" }, { status: 400 });
      }
      const medicalLevel = franchise.facilities?.medicalFacilityLevel ?? 2;
      const reductionWeeks = medicalLevel >= 4 ? 2 : 1;
      player.injuryWeeksRemaining = Math.max(0, player.injuryWeeksRemaining - reductionWeeks);
      if (player.injuryWeeksRemaining === 0) {
        player.injuryStatus = "Fit";
        player.injuryType = null;
      }
      return NextResponse.json({ player: publicCareerPlayer(player), message: `Medical Rehab session complete. Injury reduced by ${reductionWeeks} week(s).` });
    }
    if (slug[2] === "staff" && slug[3] === "hire") {
      const role = body.role as "groundStaff" | "medicalHead" | "battingCoach" | "bowlingCoach" | undefined;
      const name = typeof body.name === "string" ? body.name.trim().slice(0, 50) : "";
      if (!role || !name || !["groundStaff", "medicalHead", "battingCoach", "bowlingCoach"].includes(role)) {
        return NextResponse.json({ error: "Missing staff role or name" }, { status: 400 });
      }
      franchise.staff ??= {
        groundStaff: { name: "Ramesh Kumar (Curator)", pitchPreference: "Balanced" },
        medicalHead: { name: "Dr. Patrick Farhart", rehabSpeedBoostPct: 40 },
        battingCoach: { name: "Vikram Rathour", formBoostPct: 20 },
        bowlingCoach: { name: "Bharat Arun", economyBoostPct: 15 },
      };
      franchise.staff[role].name = name;
      return NextResponse.json({ franchise });
    }
  }

  // 2. Accept Job
  if (path.startsWith("career/") && slug[2] === "accept-job") {
    const id = slug[1];
    let career = activeServerWorld().careers[id];
    if (!career) {
      career = {
        id,
        managerName: "Manager",
        nationality: "Indian",
        strategyStyle: "Balanced",
        reputation: 35,
        currentFranchiseId: null,
        currentSeason: 2027,
        jobHistory: [],
        trophyCabinet: [],
        createdAt: new Date().toISOString(),
      };
      activeServerWorld().careers[id] = career;
    }
    const { franchiseId } = body;
    const franchise = franchiseMap.get(franchiseId);
    if (!franchise) return NextResponse.json({ error: "Franchise not found" }, { status: 400 });
    if (career.currentFranchiseId === franchise.id) return NextResponse.json({success: true, career, franchise});
    const prior = career.jobHistory.find(j => j.outcome === "In Progress");
    if (prior) {prior.outcome = "Resigned"; prior.seasonEnd = career.currentSeason;}
    career.currentFranchiseId = franchise.id;
    career.jobHistory.push({franchiseId: franchise.id, franchiseName: franchise.name, seasonStart: career.currentSeason, seasonEnd: null, outcome: "In Progress", trophiesWon: 0});
    const initialized = initializeCareerPreseason(activeServerWorld(), id);
    replaceServerWorld(initialized.world);
    return NextResponse.json({ success: true, career: activeServerWorld().careers[id], franchise: activeServerWorld().franchises[franchise.id] });
  }

  // 3. Simulate Match
  if (slug[0] === "matches" && slug[2] === "strategic") {
    const world = activeServerWorld();
    const session = world.strategicMatches?.[slug[1]];
    if (!session?.timeout) {
      const match = world.matches[slug[1]];
      return match ? NextResponse.json({ match }) : NextResponse.json({ error: "Match in progress not found" }, { status: 404 });
    }
    const timeout = session.timeout;
    if (body.key !== timeout.key) return NextResponse.json({ id: session.id, timeout, coachId: session.coachId });
    const decision: StrategicDecision = {
      battingOrder: session.coachId === timeout.battingFranchiseId ? body.battingOrder : undefined,
      bowlingPlan: session.coachId === timeout.bowlingFranchiseId ? body.bowlingPlan : undefined,
    };
    const error = validateStrategicDecision(timeout, decision);
    if (error) return NextResponse.json({ error }, { status: 400 });
    return NextResponse.json(playServerStrategicMatch({
      ...session,
      decisions: { ...session.decisions, [timeout.key]: decision },
    }));
  }
  if (slug[0] === "matches" && slug[2] === "post-match-continue") {
    const world = activeServerWorld();
    const match = world.matches[slug[1]];
    const careerId = String(body.careerId || req.headers.get("x-career-id") || "");
    const career = world.careers[careerId];
    if (!match || (match.status !== "completed" && match.status !== "abandoned")) return NextResponse.json({error: "Completed match not found"}, {status: 404});
    if (!career || !career.currentFranchiseId || ![match.homeFranchiseId, match.awayFranchiseId].includes(career.currentFranchiseId)) return NextResponse.json({error: "Career is not attached to this match"}, {status: 400});
    world.pendingPostMatchConversationMatchIds = (world.pendingPostMatchConversationMatchIds || []).filter(id => id !== match.id);
    world.postMatchConversationReleasedMatchIds ||= [];
    if (!world.postMatchConversationReleasedMatchIds.includes(match.id)) world.postMatchConversationReleasedMatchIds.push(match.id);

    world.pendingPressConferenceMatchIds ||= [];
    if (!world.pendingPressConferenceMatchIds.includes(match.id)) world.pendingPressConferenceMatchIds.push(match.id);
    return NextResponse.json({released: true, meetingCount: 0, pressQueued: true});
  }
  if (slug[0] === "matches" && slug[2] === "press-completed") {
    const world = activeServerWorld();
    world.pendingPressConferenceMatchIds = (world.pendingPressConferenceMatchIds || []).filter(id => id !== slug[1]);
    return NextResponse.json({ completed: true });
  }
  if (slug[0] === "matches" && slug[2] === "social-reveal") {
    const careerId = String(body.careerId || req.headers.get("x-career-id") || "");
    const world = activeServerWorld();
    const match = world.matches[slug[1]];
    if (!match) return NextResponse.json({error: "Match not found"}, {status: 404});
    if (!world.pendingSocialMatchIds?.includes(match.id)) return NextResponse.json({published: 0});
    const requested = Number(body.revealedCount);
    if (!Number.isInteger(requested) || requested < 0) return NextResponse.json({error: "revealedCount must be a nonnegative integer"}, {status: 400});
    world.socialReplayCursorByMatch ||= {};
    const cursor = Math.max(world.socialReplayCursorByMatch[match.id] || 0, requested);
    world.socialReplayCursorByMatch[match.id] = cursor;
    world.socialPublishedIds ||= Object.fromEntries(world.socialFeed.map(post => [post.id, true] as const));
    const known = new Set(world.socialFeed.map(post => post.id));
    const posts = projectRevealedMatchSocialPosts(match, cursor, world.franchises, careerId)
      .filter(post => !known.has(post.id) && !world.socialPublishedIds![post.id]);
    world.socialFeed.unshift(...posts);
    for (const post of posts) world.socialPublishedIds[post.id] = true;
    if (world.socialFeed.length > 5000) world.socialFeed.length = 5000;
    return NextResponse.json({published: posts.length});
  }
  if (slug[0] === "matches" && slug[2] === "social-release") {
    const careerId = String(body.careerId || req.headers.get("x-career-id") || "");
    const world = activeServerWorld();
    const match = world.matches[slug[1]];
    if (!match) return NextResponse.json({error: "Match not found"}, {status: 404});
    if (!world.pendingSocialMatchIds?.includes(match.id)) return NextResponse.json({released: true, posts: 0});
    world.pendingSocialMatchIds = world.pendingSocialMatchIds.filter(id => id !== match.id);
    world.socialPublishedIds ||= Object.fromEntries(world.socialFeed.map(post => [post.id, true] as const));
    const known = new Set(world.socialFeed.map(post => post.id));
    const posts = [...projectRevealedMatchSocialPosts(match, Number.MAX_SAFE_INTEGER, world.franchises, careerId),
      ...projectMatchSocialPosts(match, world.franchises, world.players, careerId, Object.values(world.matches), world.socialFeed)]
      .filter(post => !known.has(post.id) && !world.socialPublishedIds![post.id]);
    world.socialFeed.unshift(...posts);
    for (const post of posts) world.socialPublishedIds[post.id] = true;
    if (world.socialFeed.length > 5000) world.socialFeed.length = 5000;
    return NextResponse.json({released: true, posts: posts.length});
  }
  if (path === "matches") {
    const careerId = String(body.careerId || req.headers.get("x-career-id") || "");
    let world = activeServerWorld();
    let lifecycle = world.careerWorlds[careerId];
    // The auction finishes in preseason. Treat a first-match request as an
    // explicit request to validate squads and begin IPL, while retaining a
    // useful conflict response when that validation cannot pass.
    if (lifecycle?.phase === "preseason") {
      try {
        const preseason = completeCareerPreseason(world, careerId);
        replaceServerWorld(preseason.world);
        world = activeServerWorld();
        lifecycle = world.careerWorlds[careerId];
        ({ players, franchises } = getInitialData());
        playerMap = new Map(players.map((p) => [p.id, p]));
        franchiseMap = new Map(franchises.map((f) => [f.id, f]));
      } catch (error) {
        return NextResponse.json({error: error instanceof Error ? `Preseason validation failed: ${error.message}` : "Preseason validation failed. Complete squad setup before playing."}, {status: 409});
      }
    }
    if (lifecycle && lifecycle.phase !== "season_active") return NextResponse.json({error: "Complete recruitment before playing matches"}, {status: 409});
    if (body.seasonNumber === undefined && world.careers[careerId]) body.seasonNumber = world.careers[careerId].currentSeason;
    if (world.careers[careerId] && Number(body.seasonNumber) !== world.careers[careerId].currentSeason) return NextResponse.json({error: "Match season is not current"}, {status: 409});
    const {
      fixtureId,
      homeFranchiseId,
      awayFranchiseId,
      seasonNumber = 1,
      isKnockout = false,
      userPlayingXI,
      userPlayingXIPlayers,
      userNominatedSubstitutes,
      userDualSetup,
      homeDualSetup: reqHomeDual,
      awayDualSetup: reqAwayDual,
      bowlingOrder,
      userFranchiseId: userFranchiseIdReq,
      userCaptainId,
      userWicketkeeperId,
      tossWinnerId: passedTossWinnerId,
      tossDecision: passedTossDecision,
    } = body;

    const home = franchiseMap.get(homeFranchiseId);
    const away = franchiseMap.get(awayFranchiseId);
    if (!home || !away) return NextResponse.json({ error: "Unknown franchise id(s)" }, { status: 400 });

    const venueProfile = getVenueByFranchiseId(home.id);
    const pitchType = venueProfile.pitchBias;
    const currentCareerSchedule = world.schedules[`${careerId}:${world.careers[careerId]?.currentSeason || seasonNumber}`];
    const scheduledFixture = currentCareerSchedule?.fixtures.find(f => f.id === fixtureId);
    if (lifecycle && (!scheduledFixture || scheduledFixture.homeFranchiseId !== home.id || scheduledFixture.awayFranchiseId !== away.id)) return NextResponse.json({error: "Choose a current-career scheduled fixture."}, {status: 409});
    if (scheduledFixture?.status === "completed" && scheduledFixture.matchId && world.matches[scheduledFixture.matchId]) return NextResponse.json({match: world.matches[scheduledFixture.matchId]});
    const matchDateObject = new Date(Date.UTC(careerCalendarYear(Number(seasonNumber)), 3, 1));
    matchDateObject.setUTCDate(matchDateObject.getUTCDate() + Math.max(0, (scheduledFixture?.matchDay || 1) - 1));
    const matchDate = matchDateObject.toISOString().slice(0, 10);
    const available = (p: Player) => !lifecycle || isCareerPlayerAvailable(world, careerId, p.id, matchDate);
    const userTeamId = world.careers[careerId]?.currentFranchiseId;
    const requested: string[] = [];
    if (Array.isArray(userPlayingXI)) requested.push(...userPlayingXI);
    if (Array.isArray(userPlayingXIPlayers)) requested.push(...userPlayingXIPlayers.map((p: Player) => p.id));
    if (Array.isArray(userNominatedSubstitutes)) requested.push(...userNominatedSubstitutes);
    for (const id of [userCaptainId, userWicketkeeperId]) if (id) requested.push(id);
    for (const dual of [userDualSetup, userTeamId === home.id ? reqHomeDual : reqAwayDual]) for (const scenario of [dual?.battingFirst, dual?.bowlingFirst]) {
      if (!scenario) continue;
      if (!Array.isArray(scenario.xiPlayerIds) || scenario.xiPlayerIds.length !== 11 || new Set(scenario.xiPlayerIds).size !== 11)
        return NextResponse.json({error:"Each toss-scenario XI must contain exactly eleven different players."}, {status:400});
      if (scenario.captainId && !scenario.xiPlayerIds.includes(scenario.captainId))
        return NextResponse.json({error:"The scenario captain must belong to that scenario's playing XI."}, {status:400});
      if (scenario.wicketkeeperId && !scenario.xiPlayerIds.includes(scenario.wicketkeeperId))
        return NextResponse.json({error:"The scenario wicketkeeper must belong to that scenario's playing XI."}, {status:400});
    }
    for (const setup of [userDualSetup, userTeamId === home.id ? reqHomeDual : reqAwayDual]) if (setup) {
      requested.push(...(setup.battingFirst?.xiPlayerIds || []), ...(setup.bowlingFirst?.xiPlayerIds || []));
      requested.push(...(setup.battingFirst?.bowlingOrder || []), ...(setup.bowlingFirst?.bowlingOrder || []));
      for (const id of [setup.battingFirst?.captainId, setup.battingFirst?.wicketkeeperId, setup.battingFirst?.defendBowlerId, setup.battingFirst?.collapseAnchorId,
        setup.bowlingFirst?.captainId, setup.bowlingFirst?.wicketkeeperId, setup.bowlingFirst?.chaseBatterId]) if (id) requested.push(id);
    }
    for (const id of requested) {
      const p = players.find(p => p.id === id || p.name.toLowerCase() === String(id).toLowerCase());
      if (!p || p.franchiseId !== userTeamId || !world.franchises[userTeamId || ""]?.squadPlayerIds.includes(p.id) || !available(p)) return NextResponse.json({error: "Selected players and Impact substitutes must be signed to your franchise and available for this match."}, {status: 409});
    }
    for (const team of [home, away]) if (team.squadPlayerIds.map(id => playerMap.get(id)).filter((p): p is Player => !!p && available(p)).length < 11) return NextResponse.json({error: `${team.name} need eleven available signed players for this fixture.`}, {status: 409});
    const weather = WEATHERS[Math.floor(seededRandom(`${careerId}:${fixtureId}:weather`)() * WEATHERS.length)];

    const resolveSquad = (
      franchise: Franchise,
      customXI?: string[],
      customBowlingOrder?: string[],
      customXIPlayers?: Player[]
    ) => {
      const fullSquad = ((franchise.squadPlayerIds || []).map((id) => playerMap.get(id)).filter(Boolean) as Player[]).filter(available);
      const allFranchisePlayers = fullSquad;
      const playerPool = allFranchisePlayers.length > 0 ? allFranchisePlayers : fullSquad;

      // 1. Direct player objects passed with custom batting order (1–11)
      if (customXIPlayers && Array.isArray(customXIPlayers) && customXIPlayers.length === 11) {
        const canonicalXI = customXIPlayers.map(p => playerMap.get(p.id)!).filter(available);
        const xiIds = new Set(canonicalXI.map((p) => p.id));
        const bench = playerPool.filter((p) => !xiIds.has(p.id));
        return { squad: [...canonicalXI, ...bench], bowlingOrder: customBowlingOrder };
      }

      // 2. Custom ID array lookup (matching by ID, name, or normalized name)
      if (customXI && Array.isArray(customXI) && customXI.length >= 11) {
        const xi = customXI
          .slice(0, 11)
          .map((id) => {
            if (!id) return null;
            if (playerMap.get(id)) return playerMap.get(id);
            const poolMatch = playerPool.find((p) => p.id === id);
            if (poolMatch) return poolMatch;
            const lowerId = id.toLowerCase();
            return (
              players.find(
                (p) =>
                  p.id.toLowerCase() === lowerId ||
                  p.name.toLowerCase() === lowerId ||
                  p.name.toLowerCase().replace(/[^a-z]/g, "") === lowerId.replace(/[^a-z]/g, "")
              ) || null
            );
          })
          .filter(Boolean) as Player[];

        if (xi.length === 11) {
          const xiIds = new Set(xi.map((p) => p.id));
          const bench = playerPool.filter((p) => !xiIds.has(p.id));
          return { squad: [...xi, ...bench], bowlingOrder: customBowlingOrder };
        } else if (xi.length > 0) {
          const xiIds = new Set(xi.map((p) => p.id));
          const bench = playerPool.filter((p) => !xiIds.has(p.id));
          const filled = [...xi, ...bench].slice(0, 11);
          const remainingBench = playerPool.filter((p) => !filled.some((x) => x.id === p.id));
          if (filled.length === 11) {
            return { squad: [...filled, ...remainingBench], bowlingOrder: customBowlingOrder };
          }
        }
      }
      const auto = selectOptimalPlayingXI(allFranchisePlayers.length >= 6 ? allFranchisePlayers : fullSquad, pitchType);
      const autoXIIds = new Set(auto.xi.map((p) => p.id));
      const autoBench = playerPool.filter((p) => !autoXIIds.has(p.id));
      return { squad: [...auto.xi, ...autoBench], bowlingOrder: auto.bowlingOrder };
    };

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

    if (!isHomeUser && !isAwayUser) {
      // 1. Try matching player names in userPlayingXIPlayers against home vs away squad
      if (userPlayingXIPlayers && Array.isArray(userPlayingXIPlayers) && userPlayingXIPlayers.length > 0) {
        const userNames = userPlayingXIPlayers
          .map((p: any) => (p && p.name ? p.name.toLowerCase().replace(/[^a-z0-9]/g, "") : ""))
          .filter(Boolean);
        if (userNames.length > 0) {
          const homeSquadNames = new Set(
            ((home.squadPlayerIds || []).map((id: string) => playerMap.get(id)) || []).concat((home as any).squad || []).map((p: any) => (p && p.name ? p.name.toLowerCase().replace(/[^a-z0-9]/g, "") : "")).filter(Boolean)
          );
          const awaySquadNames = new Set(
            ((away.squadPlayerIds || []).map((id: string) => playerMap.get(id)) || []).concat((away as any).squad || []).map((p: any) => (p && p.name ? p.name.toLowerCase().replace(/[^a-z0-9]/g, "") : "")).filter(Boolean)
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
      if (!isHomeUser && !isAwayUser && (userPlayingXI || userPlayingXIPlayers || userDualSetup || userCaptainId)) {
        isHomeUser = true;
      }
    }

    const translateClientPlayerId = (
      targetIdOrName?: string,
      targetSquad?: any[],
      userPlayers?: any[]
    ): string | undefined => {
      if (!targetIdOrName || !targetSquad || targetSquad.length === 0) return undefined;
      const directIdMatch = targetSquad.find((p) => p.id === targetIdOrName);
      if (directIdMatch) return directIdMatch.id;

      let searchName = targetIdOrName;
      if (userPlayers && Array.isArray(userPlayers)) {
        const foundClientP = userPlayers.find(
          (p) => p && (p.id === targetIdOrName || (p.name && p.name.toLowerCase() === targetIdOrName.toLowerCase()))
        );
        if (foundClientP && foundClientP.name) {
          searchName = foundClientP.name;
        }
      }

      const lowerName = searchName.toLowerCase();
      const caseNameMatch = targetSquad.find((p) => p.id && (p.id.toLowerCase() === lowerName || (p.name && p.name.toLowerCase() === lowerName)));
      if (caseNameMatch) return caseNameMatch.id;

      const normSearch = lowerName.replace(/[^a-z0-9]/g, "");
      if (normSearch.length > 0) {
        const normMatch = targetSquad.find((p) => p.name && p.name.toLowerCase().replace(/[^a-z0-9]/g, "") === normSearch);
        if (normMatch) return normMatch.id;
      }

      return targetIdOrName;
    };

    const translateDualSetup = (
      dualSetup?: any,
      targetSquad?: any[],
      userPlayers?: any[]
    ) => {
      if (!dualSetup || !targetSquad) return dualSetup;
      const transId = (id?: string) => (id ? translateClientPlayerId(id, targetSquad, userPlayers) || id : undefined);
      return {
        battingFirst: {
          xiPlayerIds: (dualSetup.battingFirst?.xiPlayerIds || []).map((id: string) => transId(id) || id),
          captainId: transId(dualSetup.battingFirst?.captainId),
          wicketkeeperId: transId(dualSetup.battingFirst?.wicketkeeperId),
          defendBowlerId: transId(dualSetup.battingFirst?.defendBowlerId),
          collapseAnchorId: transId(dualSetup.battingFirst?.collapseAnchorId),
          bowlingOrder: (dualSetup.battingFirst?.bowlingOrder || []).map((id: string) => transId(id) || id),
        },
        bowlingFirst: {
          xiPlayerIds: (dualSetup.bowlingFirst?.xiPlayerIds || []).map((id: string) => transId(id) || id),
          captainId: transId(dualSetup.bowlingFirst?.captainId),
          wicketkeeperId: transId(dualSetup.bowlingFirst?.wicketkeeperId),
          chaseBatterId: transId(dualSetup.bowlingFirst?.chaseBatterId),
          bowlingOrder: (dualSetup.bowlingFirst?.bowlingOrder || []).map((id: string) => transId(id) || id),
        },
      };
    };

    const homeResolved = resolveSquad(
      home,
      isHomeUser ? userPlayingXI : undefined,
      isHomeUser ? bowlingOrder : undefined,
      isHomeUser ? userPlayingXIPlayers : undefined
    );
    const awayResolved = resolveSquad(
      away,
      isAwayUser ? userPlayingXI : undefined,
      isAwayUser ? bowlingOrder : undefined,
      isAwayUser ? userPlayingXIPlayers : undefined
    );

    const tossWinnerId = passedTossWinnerId && (passedTossWinnerId === home.id || passedTossWinnerId === away.id) ? passedTossWinnerId : home.id;
    const tossDecision = passedTossDecision === "BAT" || passedTossDecision === "FIELD" ? passedTossDecision : "BAT";

    const homeDualSetup = isHomeUser ? translateDualSetup(userDualSetup || reqHomeDual, homeResolved.squad, userPlayingXIPlayers) : undefined;
    const awayDualSetup = isAwayUser ? translateDualSetup(userDualSetup || reqAwayDual, awayResolved.squad, userPlayingXIPlayers) : undefined;
    const submittedUserDual = userDualSetup || (isHomeUser ? reqHomeDual : reqAwayDual);
    const userBowlingPlanSubmitted = Array.isArray(bowlingOrder) && bowlingOrder.length === 20
      || Array.isArray(submittedUserDual?.battingFirst?.bowlingOrder) && submittedUserDual.battingFirst.bowlingOrder.length === 20
      || Array.isArray(submittedUserDual?.bowlingFirst?.bowlingOrder) && submittedUserDual.bowlingFirst.bowlingOrder.length === 20;

    const translatedHomeCaptainId = isHomeUser ? translateClientPlayerId(userCaptainId, homeResolved.squad, userPlayingXIPlayers) : undefined;
    const translatedAwayCaptainId = isAwayUser ? translateClientPlayerId(userCaptainId, awayResolved.squad, userPlayingXIPlayers) : undefined;
    const translatedHomeWKId = isHomeUser ? translateClientPlayerId(userWicketkeeperId, homeResolved.squad, userPlayingXIPlayers) : undefined;
    const translatedAwayWKId = isAwayUser ? translateClientPlayerId(userWicketkeeperId, awayResolved.squad, userPlayingXIPlayers) : undefined;

    const params: MatchSimulationParams = {
      homeTeam: { franchiseId: home.id, name: home.name, shortName: home.shortName, squad: homeResolved.squad as any },
      awayTeam: { franchiseId: away.id, name: away.name, shortName: away.shortName, squad: awayResolved.squad as any },
      venueIdOrName: venueProfile.id,
      seasonNumber,
      isKnockout: !!isKnockout,
      tossWinnerId,
      userTossDecision: tossDecision,
      homeBowlingOrderOverride: homeResolved.bowlingOrder,
      awayBowlingOrderOverride: awayResolved.bowlingOrder,
      homeBowlingPlanStrict: isHomeUser && userBowlingPlanSubmitted,
      awayBowlingPlanStrict: isAwayUser && userBowlingPlanSubmitted,
      pitchTypeOverride: pitchType,
      weatherOverride: weather,
      homeNominatedSubstitutes: isHomeUser ? (userNominatedSubstitutes || []).map((id: string) => translateClientPlayerId(id, homeResolved.squad, userPlayingXIPlayers) || id) : undefined,
      awayNominatedSubstitutes: isAwayUser ? (userNominatedSubstitutes || []).map((id: string) => translateClientPlayerId(id, awayResolved.squad, userPlayingXIPlayers) || id) : undefined,
      homeDualSetup,
      awayDualSetup,
      homeCaptainId: translatedHomeCaptainId,
      awayCaptainId: translatedAwayCaptainId,
      homeWicketkeeperId: translatedHomeWKId,
      awayWicketkeeperId: translatedAwayWKId,
    };

    const sessions = world.strategicMatches ??= {};
    const existing = fixtureId ? Object.values(sessions).find(item => item.fixtureId === fixtureId) : undefined;
    if (existing?.timeout) return NextResponse.json({ id: existing.id, timeout: existing.timeout, coachId: existing.coachId });
    const session: ServerStrategicMatch = {
      id: nanoid(10),
      params,
      fixtureId,
      careerId,
      coachId: body.userFranchiseId || "",
      plan: body.timeoutPlan,
      decisions: {},
      matchDate,
    };
    if (body.matchMode === "strategic" || body.matchMode === "instant") {
      params.config = { seed: session.id };
      return NextResponse.json(playServerStrategicMatch(session, body.matchMode === "instant"));
    }
    const match = MatchEngine.simulateMatch(params);
    finishServerMatch(match, session);
    return NextResponse.json({ match });
  }

  // 4. Emergency Injury Replacement
  if (path.startsWith("injuries/") && path.endsWith("/emergency-replacement")) {
    try {
      const careerId = String(body.careerId || req.headers.get("x-career-id") || "");
      const franchiseId = slug[1];
      if (activeServerWorld().careers[careerId]?.currentFranchiseId !== franchiseId) return NextResponse.json({error:"This franchise is not your current employer."},{status:403});
      const result = runCareerUniverseCommand(activeServerWorld(), careerId, "replacement", body);
      replaceServerWorld(result.world); persistCareerEvents(careerId);
      return NextResponse.json({success:true,franchise:activeServerWorld().franchises[franchiseId],replacementPlayer:publicCareerPlayer(activeServerWorld().players[body.replacementPlayerId]),injuredPlayer:publicCareerPlayer(activeServerWorld().players[body.injuredPlayerId])});
    } catch(error) {return NextResponse.json({error:error instanceof Error?error.message:"Replacement registration failed"},{status:409});}
  }

  // 5. Save Import
  if (path === "save/import") {
    const targetKey = (typeof body.careerId === "string" && body.careerId) || headerCareer || "default";
    const validation = validateSaveImportBody(body, targetKey);
    if (!validation.ok) {
      return NextResponse.json({ error: validation.error }, { status: validation.status });
    }
    const { worldState } = body;
    if (worldState) {
      if (worldState.players) {
        const importedP = Array.isArray(worldState.players)
          ? (worldState.players as Player[])
          : (Object.values(worldState.players) as Player[]);
        if (importedP.length > 0) {
          activeServerWorld().players = Object.fromEntries(importedP.map(p => [p.id, p]));
        }
      }
      if (worldState.franchises) {
        const importedF = Array.isArray(worldState.franchises)
          ? (worldState.franchises as Franchise[])
          : (Object.values(worldState.franchises) as Franchise[]);
        if (importedF.length > 0) {
          activeServerWorld().franchises = Object.fromEntries(importedF.map(f => [f.id, f]));
        }
      }
      if (worldState.careers) {
        Object.assign(activeServerWorld().careers, worldState.careers);
      }
      if (worldState.strategicMatches) activeServerWorld().strategicMatches = worldState.strategicMatches;
      if (worldState.matches) {
        Object.assign(activeServerWorld().matches, worldState.matches);
      }
      for (const field of ["careerWorlds", "auctions", "schedules", "standings", "boardMeetings"] as const) {
        if (worldState[field]) activeServerWorld()[field] = worldState[field];
      }
      if (Array.isArray(worldState.news)) activeServerWorld().news = worldState.news;
      if (Array.isArray(worldState.socialFeed)) activeServerWorld().socialFeed = worldState.socialFeed;
      if (worldState.socialPublishedIds && typeof worldState.socialPublishedIds === "object") activeServerWorld().socialPublishedIds = worldState.socialPublishedIds;
      if (Array.isArray(worldState.pendingSocialMatchIds)) activeServerWorld().pendingSocialMatchIds = worldState.pendingSocialMatchIds;
      if (worldState.socialReplayCursorByMatch && typeof worldState.socialReplayCursorByMatch === "object") activeServerWorld().socialReplayCursorByMatch = worldState.socialReplayCursorByMatch;
      if (worldState.records) activeServerWorld().records = worldState.records;
      if (Array.isArray(worldState.usedSocialTemplateIds)) activeServerWorld().usedSocialTemplateIds = worldState.usedSocialTemplateIds;
      if (body.careerId) registerServerCareer(body.careerId, req.headers.get("x-internal-session-sid") || undefined);

    }
    return NextResponse.json({ success: true, sessionKey: body.careerId || "default", message: "Imported" });
  }

  // 6. Press Conference - Start
  if (path === "press/start" || path === "press/respond" || path === "press/feedback") {
    try {
      const careerId = String(body.careerId || req.headers.get("x-career-id") || "");
      const world = hydrateCareerWorld(activeServerWorld(), careerId);
      if (typeof body.matchId !== "string") throw new Error("A recorded matchId is required.");
      const result = path === "press/start" ? startCareerPress(world,careerId,body.matchId,body.userFranchiseId)
        : path === "press/respond" ? respondCareerPress(world,careerId,body.matchId,body.responseText,body.expectedTurn,body.responseId)
          : correctCareerPressClassification(world, careerId, body.matchId, body.turnId, body.correctedStance);
      replaceServerWorld(world); persistCareerEvents(careerId); return NextResponse.json(result);
    } catch(error) {return NextResponse.json({error:error instanceof Error?error.message:"Press conference failed"},{status:409});}
  }

  if (path === "press/pre-match/start") {
    const { matchId, homeFranchiseId, awayFranchiseId, userFranchiseId, venue, pitchType, isKnockout, isFinal } = body;
    const { players } = getInitialData();
    const playersMap = (players || []).reduce<Record<string, Player>>((acc, p) => {
      acc[p.id] = p;
      return acc;
    }, {});

    const session = PreMatchEngine.startSession({
      matchId: matchId || `pre-${Date.now()}`,
      homeFranchiseId: homeFranchiseId || "franchise-mi",
      awayFranchiseId: awayFranchiseId || "franchise-csk",
      userFranchiseId: userFranchiseId || homeFranchiseId || "franchise-mi",
      venue: venue || "Wankhede Stadium, Mumbai",
      pitchType: pitchType || "Batting",
      players: playersMap,
      isKnockout: Boolean(isKnockout),
      isFinal: Boolean(isFinal),
    });
    return NextResponse.json({ session });
  }

  // 9. Pre-Match Press Conference - Respond
  if (path === "press/pre-match/respond") {
    const { session, responseText } = body;
    if (!session || typeof responseText !== "string") {
      return NextResponse.json({ error: "Missing session or responseText" }, { status: 400 });
    }
    const updatedSession = PreMatchEngine.submitResponse(session, responseText);
    return NextResponse.json({ session: updatedSession });
  }

  // 5b. Export Save over POST (used by gateway so careerId never sits in URL query params)
  if (path === "save/export") {
    const careerId = (typeof body.careerId === "string" && body.careerId) || headerCareer || "default";
    const exportedAt = new Date().toISOString();
    const version = "1.0";
    const worldState = sanitizeWorldStateForExport(activeServerWorld());
    const signature = computeSaveHmac(careerId, worldState, exportedAt, version);
    return NextResponse.json({
      version,
      exportedAt,
      sessionKey: careerId,
      signature,
      worldState,
    }, { headers: { "Cache-Control": "no-store" } });
  }

  return NextResponse.json({ error: "Not found" }, { status: 404 });
}


type RouteContext = { params: Promise<{ slug: string[] }> };
function sessionFor(req: NextRequest): string {
  return req.headers.get("x-career-id") || req.headers.get("x-session-id") || "default";
}
export async function GET(req: NextRequest, context: RouteContext) {
  return withServerWorld(sessionFor(req), () => handleGET(req, context));
}
export async function POST(req: NextRequest, context: RouteContext) {
  const {slug} = await context.params;
  const key = slug.length === 1 && slug[0] === "career" ? `new-career:${nanoid(12)}` : sessionFor(req);
  return withServerWorld(key, () => handlePOST(req, context));
}
