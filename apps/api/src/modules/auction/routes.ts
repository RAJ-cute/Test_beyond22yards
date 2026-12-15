import { Router } from "express";
import { nanoid } from "nanoid";
import { computeEMV, computeSquadCompliance, computeRetentionDeductions, runAIRetention, decideAIBid, increment, getNextBcciBid, getBcciIncrement, snapToBcciIncrement, wouldViolateHardCap, StrategicAuctionEngine, SquadNeedsAnalyzer, BudgetManager, PlayerValuationEngine, computeRawTagScore, SerializedEngineState, getCareerDashboard, submitCareerRetentions, completeCareerPreseason, ensureCareerAuctionMinimumSquads, getCareerRetentionAssessment, getCareerPlayerMarketPerformanceImpact, publicCareerPlayer, getCumulativeIPLStats, getFirstSeasonOfficialRetainedPlayerIds } from "@ifm/simulation-core";

import type { AuctionState, AITeamProfile, Player, AuctionLotState, Franchise, ManagerCareer } from "@ifm/types";
import { store } from "../../store";
import { eventBus } from "../../events/bus";
import { hydrateCareerWorld, hydrateCareerMarket, isCareerAuctionRegistered, prepareCareerRtm, respondCareerRtm, ensureCareerAuctionDomesticSupply, extendCareerAuctionDomesticLots, startAcceleratedRound, appendFirstSeasonDomesticFinalRound, continueFirstSeasonDomesticAuction, prepareIpl2027AuctionPlayers, buildCareerAuctionSets, refreshUnstartedCareerAuction } from "@ifm/simulation-core";

export const auctionRouter = Router();
auctionRouter.post("/:id/rtm", (req, res) => {
  try {
    const careerId = String(req.body.careerId || req.headers["x-career-id"] || "");
    const world = hydrateCareerWorld(store.world, careerId);
    const beforeRtm = JSON.stringify(world.careerWorlds![careerId].universe?.cycle);
    const result = respondCareerRtm(world, careerId, {auctionId: req.params.id, action: req.body.action, amountCr: req.body.amountCr});
    const auction = world.auctions![result.auctionId];
    auction.hasPendingRtm = !!world.careerWorlds![careerId].universe?.cycle?.pendingRtm;
    if (JSON.stringify(world.careerWorlds![careerId].universe?.cycle) !== beforeRtm) world.careerWorlds![careerId].revision++;
    store.replaceWorld(world);
    if (result.ready && auction.currentLotIndex === result.lotIndex && auction.lots[result.lotIndex]?.status === "live") resolveLotIfDone(auction, auction.lots[result.lotIndex]);
    store.persist(); res.json({auction: sanitizeAuction(store.auctions[auction.id])});
  } catch (error) { res.status(409).json({error: error instanceof Error ? error.message : "RTM decision failed"}); }
});

function sanitizeAuction(auction: AuctionState | null): AuctionState | null {
  if (!auction) return null;
  const copy = { ...auction };
  delete copy.secretEngineState;
  if (copy.lots) {
    copy.lots = copy.lots.map((l, idx) => {
      if (idx === copy.currentLotIndex || l.status === "live") {
        return l;
      }
      if (l.bidLog && l.bidLog.length > 0) {
        return { ...l, bidLog: [] };
      }
      return l;
    });
  }
  return copy;
}

const AI_PROFILES: AITeamProfile[] = [
  "CSK", "MI", "RCB", "KKR", "RR", "SRH", "DC", "PBKS", "LSG", "GT"
];

function assignAIProfiles(seed: string): Record<string, AITeamProfile> {
  const franchises = store.franchiseList();
  const map: Record<string, AITeamProfile> = {};
  franchises.forEach((f, i) => {
    const id = f.id;
    map[id] = AI_PROFILES[(i + seed.length) % AI_PROFILES.length];
  });
  return map;
}

function assignRetentionPrices(players: Player[]) {
  const CAPPED_SLABS = [18, 14, 11, 18, 14];
  const UNCAPPED_SLAB = 4;

  const isUncappedIndian = (p: Player) => (p.isIndian || !p.isOverseas) && p.cappedStatus === "Uncapped";
  const uncapped = players.filter(isUncappedIndian);
  const capped = players.filter((p) => !isUncappedIndian(p));

  // Sort capped players descending by rating so top players take top slabs
  capped.sort((a, b) => (b.ratings?.overall || 0) - (a.ratings?.overall || 0));

  capped.forEach((p, idx) => {
    p.acquisitionPriceCr = CAPPED_SLABS[Math.min(idx, CAPPED_SLABS.length - 1)] ?? 14;
  });

  uncapped.forEach((p) => {
    p.acquisitionPriceCr = UNCAPPED_SLAB;
  });
}

/** Get pre-auction 2026 roster candidates for user's franchise. */
auctionRouter.get("/retention-candidates/:careerId", (req, res) => {
  const career = store.careers[req.params.careerId];
  if (!career || !career.currentFranchiseId) {
    return res.status(400).json({ error: "No active franchise job contract found. Please select a franchise contract first." });
  }

  if (store.careerWorlds[career.id]) {
    const dashboard = getCareerDashboard(store.world, career.id);
    return res.json({ franchise: store.franchises[career.currentFranchiseId], candidates: dashboard.retentionCandidates });
  }

  const userFranchiseId = career.currentFranchiseId;
  const franchise = store.franchises[userFranchiseId];

  // Fetch all players whose preAuctionFranchiseId matches userFranchiseId
  let candidates = store.playerList().filter((p) => p.preAuctionFranchiseId === userFranchiseId);

  // Fallback: If preAuctionFranchiseId wasn't populated on some legacy instances, filter by matching names
  if (candidates.length === 0 && franchise) {
    const { ROSTER_2026_MAPPINGS } = require("../../data/seed");
    const rosterList = ROSTER_2026_MAPPINGS[userFranchiseId] || [];
    const nameSet = new Set(rosterList.map((r: { name: string }) => r.name.toLowerCase()));
    candidates = store.playerList().filter((p) => nameSet.has(p.name.toLowerCase()));
    candidates.forEach((p) => {
      p.preAuctionFranchiseId = userFranchiseId;
    });
  }

  res.json({ franchise, candidates: candidates.map(publicCareerPlayer) });
});

export interface RetentionSummaryEntry {
  retainedCount: number;
  purseRemainingCr: number;
  rtmCards: number;
  retainedPlayers: Array<{
    id: string;
    name: string;
    role: string;
    cappedStatus: string;
    acquisitionPriceCr: number;
    overall: number;
    statsSummary: {
      matches: number;
      runs: number;
      wickets: number;
      strikeRate: number;
      economy: number;
      battingAvg: number;
    };
  }>;
}

function getPlayerStatsSummary(p: Player) {
  const c = getCumulativeIPLStats(p);
  return {
    matches: c.matches,
    runs: c.runs,
    wickets: c.wickets,
    strikeRate: c.strikeRate,
    economy: c.economy,
    battingAvg: c.average,
  };
}

/** Process user retentions & execute AI retentions across all franchises. */
auctionRouter.post("/submit-retentions", (req, res) => {
  const { careerId, retainedPlayerIds } = req.body as { careerId?: string; retainedPlayerIds?: string[] };
  const career = careerId ? store.careers[careerId] : undefined;
  if (!career || !career.currentFranchiseId) {
    return res.status(400).json({ error: "Unknown careerId" });
  }

  if (store.careerWorlds[career.id]) {
    if (!Array.isArray(retainedPlayerIds) || retainedPlayerIds.some((id) => typeof id !== "string"))
      return res.status(400).json({ error: "retainedPlayerIds must be an array of IDs" });
    try {
      const result = submitCareerRetentions(store.world, career.id, retainedPlayerIds);
      store.replaceWorld(result.world);
      return res.json({ success: true, dashboard: result.dashboard, userFranchise: store.franchises[career.currentFranchiseId], summaries: {} });
    } catch (error) { return res.status(409).json({ error: error instanceof Error ? error.message : "Invalid retentions" }); }
  }

  const userFranchiseId = career.currentFranchiseId;
  const userFranchise = store.franchises[userFranchiseId];
  const userRetainedIds = retainedPlayerIds || [];

  if (userRetainedIds.length > 6) {
    return res.status(400).json({ error: "Cannot retain more than 6 players as per League rules." });
  }

  const userRoster = store.playerList().filter((p) => p.preAuctionFranchiseId === userFranchiseId);
  const userRosterMap = new Map(userRoster.map((p) => [p.id, p]));

  for (const id of userRetainedIds) {
    if (!userRosterMap.has(id)) {
      return res.status(400).json({ error: `Player ${id} does not belong to your franchise roster.` });
    }
  }

  const userRetainedPlayers = userRetainedIds.map((id) => userRosterMap.get(id)!);

  let cappedCount = 0;
  let uncappedCount = 0;
  for (const p of userRetainedPlayers) {
    if (p.cappedStatus === "Uncapped") uncappedCount++;
    else cappedCount++;
  }

  if (cappedCount > 5) {
    return res.status(400).json({ error: "Cannot retain more than 5 capped players." });
  }
  if (uncappedCount > 2) {
    return res.status(400).json({ error: "Cannot retain more than 2 uncapped players." });
  }

  // STEP 0: Reset ALL players & franchises to null before assigning retentions
  store.playerList().forEach((p) => {
    p.franchiseId = null;
    p.contractYearsRemaining = 0;
    p.acquisitionPriceCr = 0;
    p.isRetained = false;
  });

  store.franchiseList().forEach((f) => {
    f.squadPlayerIds = [];
    f.purseRemainingCr = 120;
    f.rtmCardsRemaining = 2;
  });

  // 1. Process User Franchise Retentions
  assignRetentionPrices(userRetainedPlayers);

  const userDeduction = computeRetentionDeductions(userRetainedPlayers);
  userFranchise.squadPlayerIds = userRetainedPlayers.map((p) => p.id);
  userFranchise.purseRemainingCr = userDeduction.purseRemainingCr;
  userFranchise.rtmCardsRemaining = userDeduction.rtmCards;

  userRetainedPlayers.forEach((p) => {
    p.franchiseId = userFranchiseId;
    p.isRetained = true;
  });

  // 2. Process AI Franchises Retentions
  const retentionSummaries: Record<string, RetentionSummaryEntry> = {};
  retentionSummaries[userFranchiseId] = {
    retainedCount: userRetainedPlayers.length,
    purseRemainingCr: userDeduction.purseRemainingCr,
    rtmCards: userDeduction.rtmCards,
    retainedPlayers: userRetainedPlayers.map((p) => ({
      id: p.id,
      name: p.name,
      role: p.role,
      cappedStatus: p.cappedStatus || "Capped",
      acquisitionPriceCr: p.acquisitionPriceCr || 4,
      overall: Math.round(p.ratings.overall),
      statsSummary: getPlayerStatsSummary(p),
    })),
  };

  const allFranchises = store.franchiseList();
  for (const franchise of allFranchises) {
    if (franchise.id === userFranchiseId) continue;

    const aiRoster = store.playerList().filter((p) => p.preAuctionFranchiseId === franchise.id);
    const state = store.careerWorlds[career.id];
    const isFirstSeason = !state || state.seasonNumber === 2027 || (state.archives.length === 0 && !state.rules.isFictionalContinuation);
    const officialBaselineIds = isFirstSeason ? getFirstSeasonOfficialRetainedPlayerIds(franchise.id, aiRoster) : [];

    let aiRetainedPlayers: Player[];
    let purseRemainingCr: number;
    let rtmCardsRemaining: number;

    if (isFirstSeason && officialBaselineIds.length > 0) {
      aiRetainedPlayers = officialBaselineIds
        .map((id) => aiRoster.find((p) => p.id === id))
        .filter(Boolean) as Player[];
      const totalWage = aiRetainedPlayers.reduce((sum, p) => sum + (p.acquisitionPriceCr || 0), 0);
      purseRemainingCr = Math.max(0, +(125 - totalWage).toFixed(2));
      rtmCardsRemaining = 0;
    } else {
      const assessments = state ? Object.fromEntries(aiRoster.map(p => {
        const a = getCareerRetentionAssessment(store.world, franchise, state, p);
        return [p.id, a.lastSeasonImpact + a.offseasonImpact];
      })) : undefined;
      const previousTeamPosition = state?.archives.at(-1)?.franchises.find(f => f.franchiseId === franchise.id)?.position;
      const aiResult = runAIRetention(franchise.id, aiRoster, career.id, {playerPerformanceImpact: assessments, previousTeamPosition});

      aiRetainedPlayers = aiResult.retainedIds
        .map((id) => aiRoster.find((p) => p.id === id))
        .filter(Boolean) as Player[];
      assignRetentionPrices(aiRetainedPlayers);
      const aiDeduction = computeRetentionDeductions(aiRetainedPlayers);
      purseRemainingCr = aiDeduction.purseRemainingCr;
      rtmCardsRemaining = aiDeduction.rtmCards;
    }

    franchise.squadPlayerIds = aiRetainedPlayers.map((p) => p.id);
    franchise.purseRemainingCr = purseRemainingCr;
    franchise.rtmCardsRemaining = rtmCardsRemaining;

    aiRetainedPlayers.forEach((p) => {
      p.franchiseId = franchise.id;
      p.isRetained = true;
    });

    retentionSummaries[franchise.id] = {
      retainedCount: aiRetainedPlayers.length,
      purseRemainingCr: purseRemainingCr,
      rtmCards: rtmCardsRemaining,
      retainedPlayers: aiRetainedPlayers.map((p) => ({
        id: p.id,
        name: p.name,
        role: p.role,
        cappedStatus: p.cappedStatus || "Capped",
        acquisitionPriceCr: p.acquisitionPriceCr || 4,
        overall: Math.round(p.ratings.overall),
        statsSummary: getPlayerStatsSummary(p),
      })),
    };
  }

  // Save changes
  store.persist();

  res.json({
    success: true,
    userFranchise: store.franchises[userFranchiseId],
    summaries: retentionSummaries,
  });
});

/** Start a new auction session, pooling all un-retained players into the Mega Auction. */
auctionRouter.post("/start", (req, res) => {
  const { careerId } = req.body as { careerId?: string };
  const career = careerId ? store.careers[careerId] : undefined;
  if (!career) return res.status(400).json({ error: "Unknown careerId" });

  const existing = Object.values(store.auctions).find((a) => a.seasonNumber === career.currentSeason);
  if (existing) return res.status(409).json({ error: "An auction already exists for this season", auction: sanitizeAuction(existing) });
  const lifecycle = store.careerWorlds[career.id];
  if (lifecycle && lifecycle.phase !== "auction")
    return res.status(409).json({ error: "Complete offseason retentions before starting the auction" });

  // A mini-auction retains the contracted core and its committed fees.
  if (!lifecycle) {
    store.playerList().forEach((p) => {
      if (!p.isRetained) { p.franchiseId = null; p.acquisitionPriceCr = 0; }
    });
    store.franchiseList().forEach((f) => {
      const retained = store.playerList().filter((p) => p.isRetained && p.franchiseId === f.id);
      f.squadPlayerIds = retained.map((p) => p.id);
      f.purseRemainingCr = Math.max(0, +(f.purseCapCr - retained.reduce((sum, p) => sum + (p.acquisitionPriceCr || 0), 0)).toFixed(2));
    });
  } else {
    store.franchiseList().forEach((f) => { f.rtmCardsRemaining = 0; });
  }
  ensureCareerAuctionDomesticSupply(store.world, career.id);
  if (career.currentSeason === 2027) prepareIpl2027AuctionPlayers(store.players);
  const availablePlayers = store.playerList().filter((p) => isCareerAuctionRegistered(store.world, career.id, p.id));
  const lots = buildCareerAuctionSets(availablePlayers, career.currentSeason, auctionContextFor(career.id).mode, career.id);

  if (lots.length > 0) {
    lots[0].status = "live";
  }

  const secretEngineState = StrategicAuctionEngine.initializeAuction(
    store.franchiseList(),
    store.playerList(),
    career.id,
    auctionContextFor(career.id)
  );

  const auction: AuctionState = {
    id: nanoid(10),
    setScheduleVersion: 2,
    seasonNumber: career.currentSeason,
    auctionMode: auctionContextFor(career.id).mode,
    status: "in_progress",
    lots,
    currentLotIndex: 0,
    franchiseProfiles: assignAIProfiles(career.id),
    secretEngineState: secretEngineState as any,
  };

  store.auctions[auction.id] = auction;
  store.persist();

  res.status(201).json({ auction: sanitizeAuction(auction) });
});

auctionRouter.get("/active/:careerId", async (req, res) => {
  const career = store.careers[req.params.careerId];
  if (!career) return res.status(404).json({ error: "Career not found" });

  const auction = Object.values(store.auctions).find((a) => a.seasonNumber === career.currentSeason);
  if (auction && refreshUnstartedCareerAuction(auction, store.players, id => isCareerAuctionRegistered(store.world, career.id, id), career.id)) store.persist();
  if (auction) await finishLegacyFirstSeasonDomesticRound(auction, career.id);

  res.json({ auction: sanitizeAuction(auction || null) });
});

auctionRouter.get("/preview-lots/:careerId", (req, res) => {
  const career = store.careers[req.params.careerId];
  if (!career) return res.status(400).json({ error: "Career not found" });

  if (career.currentSeason === 2027) prepareIpl2027AuctionPlayers(store.players);
  const availablePlayers = store.playerList().filter((p) => isCareerAuctionRegistered(store.world, career.id, p.id));
  const active = Object.values(store.auctions).find(a => a.seasonNumber === career.currentSeason);
  if (active && refreshUnstartedCareerAuction(active, store.players, id => isCareerAuctionRegistered(store.world, career.id, id), career.id)) store.persist();
  const lots = active?.lots || buildCareerAuctionSets(availablePlayers, career.currentSeason, auctionContextFor(career.id).mode, career.id);

  const setMap: Record<string, { code: string; name: string; players: ReturnType<typeof publicCareerPlayer>[] }> = {};
  for (const lot of lots) {
    const player = store.players[lot.playerId];
    if (!player) continue;
    const setCode = lot.setCode || "OTHER";
    if (!setMap[setCode]) {
      setMap[setCode] = { code: setCode, name: lot.setName || setCode, players: [] };
    }
    setMap[setCode].players.push(publicCareerPlayer(player));
  }

  res.json({
    sets: Object.values(setMap),
    totalPlayers: availablePlayers.length,
    totalLots: lots.length,
  });
});

auctionRouter.get("/squad-compliance/:franchiseId", (req, res) => {
  const franchise = store.franchises[req.params.franchiseId];
  if (!franchise) return res.status(404).json({ error: "Franchise not found" });
  const squad = franchise.squadPlayerIds.map((id) => store.players[id]).filter(Boolean);
  res.json({ report: computeSquadCompliance(squad) });
});

auctionRouter.get("/:id/progress", (req, res) => {
  const auction = store.auctions[req.params.id];
  if (!auction) return res.status(404).json({ error: "Auction not found" });
  res.setHeader("Cache-Control", "no-store");
  return res.json({
    resolvedLots: auction.lots.filter(lot => lot.status === "sold" || lot.status === "unsold").length,
    totalLots: auction.lots.length,
  });
});

auctionRouter.get("/:id", async (req, res) => {
  const auction = store.auctions[req.params.id];
  if (!auction) return res.status(404).json({ error: "Auction not found" });
  const career = Object.values(store.careers).find(candidate => candidate.currentSeason === auction.seasonNumber);
  if (career && refreshUnstartedCareerAuction(auction, store.players, id => isCareerAuctionRegistered(store.world, career.id, id), career.id)) store.persist();
  if (career) await finishLegacyFirstSeasonDomesticRound(auction, career.id);
  res.json({ auction: sanitizeAuction(auction) });
});

auctionRouter.post("/:id/user-bid", (req, res) => {
  const auction = store.auctions[req.params.id];
  if (!auction) return res.status(404).json({ error: "Auction not found" });
  if (auction.hasPendingRtm) return res.status(409).json({error: "Resolve the pending RTM decision before bidding."});
  const { careerId } = req.body as { careerId?: string };
  const career = careerId ? store.careers[careerId] : undefined;
  if (!career || !career.currentFranchiseId) {
    return res.status(400).json({ error: "Unknown career or franchise" });
  }

  const userFranchiseId = career.currentFranchiseId;
  const userFranchise = store.franchises[userFranchiseId];
  const lot = auction.lots[auction.currentLotIndex];

  if (!lot || lot.status !== "live") {
    return res.status(400).json({ error: "No live lot to bid on" });
  }

  if (lot.currentBidderFranchiseId === userFranchiseId) {
    return res.status(400).json({ error: "You are already the highest bidder!" });
  }

  const player = store.players[lot.playerId];
  const squad = store.playerList().filter(p => p.franchiseId === userFranchise.id || userFranchise.squadPlayerIds.includes(p.id));

  if (!isCareerAuctionRegistered(store.world, career.id, player.id) || squad.length >= 25 || (player.isOverseas && squad.filter(p => p.isOverseas).length >= 8)) {
    return res.status(400).json({ error: "Bidding on this player would violate squad composition limits" });
  }

  const currentBid = lot.currentBidCr || lot.baseCr;
  const nextBid = lot.currentBidderFranchiseId ? getNextBcciBid(currentBid) : lot.baseCr;


  if (userFranchise.purseRemainingCr < nextBid) {
    return res.status(400).json({ error: "Insufficient purse balance for this bid" });
  }

  const slotsNeededAfter = Math.max(0, 18 - (squad.length + 1));
  const minReserveNeeded = +(slotsNeededAfter * 0.30).toFixed(2);
  if (+(userFranchise.purseRemainingCr - nextBid).toFixed(2) < minReserveNeeded) {
    return res.status(400).json({
      error: `Bid exceeds allowed limit. You must retain at least ₹${minReserveNeeded.toFixed(2)} Cr to fill the mandatory 18-player squad.`
    });
  }

  lot.currentBidCr = nextBid;
  lot.currentBidderFranchiseId = userFranchiseId;
  lot.bidLog.push({ franchiseId: userFranchiseId, amountCr: nextBid, timestamp: new Date().toISOString() });

  store.persist();
  res.json({ auction: sanitizeAuction(auction), lot, player: publicCareerPlayer(player) });
});

/** Execute a single AI bid tick. */
auctionRouter.post("/:id/step", (req, res) => {
  const auction = store.auctions[req.params.id];
  if (!auction) return res.status(404).json({ error: "Auction not found" });
  const { careerId } = req.body as { careerId?: string };
  const career = careerId ? store.careers[careerId] : undefined;
  const userFranchiseId = career?.currentFranchiseId;

  const lot = auction.lots[auction.currentLotIndex];
  if (!lot || lot.status !== "live") return res.status(400).json({ error: "No live lot" });
  const player = store.players[lot.playerId];

  const {bidPlaced, bidderFranchiseName} = placeNextAIBid(auction, lot, userFranchiseId || "", careerId || "", false);

  store.persist();
  res.json({ auction: sanitizeAuction(auction), lot, player: publicCareerPlayer(player), bidPlaced, bidderFranchiseName });
});

/** Mark current lot as resolved / passed. */
auctionRouter.post("/:id/pass", (req, res) => {
  const auction = store.auctions[req.params.id];
  if (!auction) return res.status(404).json({ error: "Auction not found" });

  const lot = auction.lots[auction.currentLotIndex];
  if (!lot || lot.status !== "live") return res.status(400).json({ error: "No live lot" });

  const { careerId, hammerSold } = req.body as { careerId?: string; hammerSold?: boolean };
  const career = careerId ? store.careers[careerId] : Object.values(store.careers)[0];
  const userFranchiseId = career?.currentFranchiseId ?? "";

  // If the countdown completed (Going 3 times -> SOLD), or if bids have already been placed,
  // or if the user is already the top bidder, resolve the lot directly without running an AI hijack loop!
  if (!hammerSold && !lot.currentBidderFranchiseId) {
    runAIBiddingLoop(auction, lot, userFranchiseId, career?.id ?? "", false);
  }

  resolveLotIfDone(auction, lot);

  store.persist();
  res.json({ auction: sanitizeAuction(auction), lot });
});

/** Auto-simulate current lot to completion. */
auctionRouter.post("/:id/auto-lot", (req, res) => {
  const auction = store.auctions[req.params.id];
  if (!auction) return res.status(404).json({ error: "Auction not found" });
  const { careerId, includeUserFranchise } = req.body as { careerId?: string; includeUserFranchise?: boolean };
  const career = careerId ? store.careers[careerId] : undefined;

  const lot = auction.lots[auction.currentLotIndex];
  if (!lot || lot.status !== "live") return res.status(400).json({ error: "No live lot" });

  runAIBiddingLoop(auction, lot, career?.currentFranchiseId ?? "", career?.id ?? "", includeUserFranchise ?? true);
  resolveLotIfDone(auction, lot);

  store.persist();
  res.json({ auction: sanitizeAuction(auction), lot });
});

function resolvePendingRtmAutomatically(auction: AuctionState, career?: ManagerCareer) {
  if (!auction.hasPendingRtm || !career) {
    auction.hasPendingRtm = false;
    return;
  }
  const cycle = store.careerWorlds[career.id]?.universe?.cycle;
  if (cycle?.pendingRtm) {
    const pending = cycle.pendingRtm;
    if (pending.stage === "request") {
      respondCareerRtm(store.world, career.id, { auctionId: auction.id, action: "decline" });
    } else if (pending.stage === "final_offer") {
      respondCareerRtm(store.world, career.id, { auctionId: auction.id, action: "final_offer", amountCr: pending.originalBidCr });
    } else if (pending.stage === "match") {
      respondCareerRtm(store.world, career.id, { auctionId: auction.id, action: "pass" });
    }
  }
  auction.hasPendingRtm = false;
}

/** Auto-simulate remaining lots of the current active set and advance to the next set. */
auctionRouter.post("/:id/skip-set", async (req, res) => {
  const auction = store.auctions[req.params.id];
  if (!auction) return res.status(404).json({ error: "Auction not found" });
  const { careerId, includeUserFranchise } = req.body as { careerId?: string; includeUserFranchise?: boolean };
  const career = careerId ? store.careers[careerId] : Object.values(store.careers).find((c) => c.currentSeason === auction.seasonNumber);

  if (auction.status !== "in_progress" || auction.awaitingAcceleratedDecision) {
    return res.status(400).json({ error: "No active set to skip" });
  }

  const startingLot = auction.lots[auction.currentLotIndex];
  if (!startingLot) return res.status(400).json({ error: "No live lot" });
  const targetSetKey = startingLot.setCode || startingLot.setName || "";

  let lotsInBatch = 0;
  while (
    (auction as AuctionState).status === "in_progress" &&
    !auction.awaitingAcceleratedDecision &&
    auction.currentLotIndex < auction.lots.length
  ) {
    const lot = auction.lots[auction.currentLotIndex];
    if (!lot) break;
    const lotSetKey = lot.setCode || lot.setName || "";
    if (lotSetKey !== targetSetKey) break;

    if (auction.hasPendingRtm) {
      resolvePendingRtmAutomatically(auction, career);
      resolveLotIfDone(auction, lot);
    } else {
      lot.status = "live";
      runFastAIBiddingLoop(auction, lot, career?.currentFranchiseId ?? "", career?.id ?? "", includeUserFranchise ?? false);
      resolveLotIfDone(auction, lot);
      if (auction.hasPendingRtm) {
        resolvePendingRtmAutomatically(auction, career);
        resolveLotIfDone(auction, lot);
      }
    }

    lotsInBatch++;
    if (lotsInBatch >= 10) {
      lotsInBatch = 0;
      await new Promise((resolve) => setImmediate(resolve));
    }
  }

  if (!auction.awaitingAcceleratedDecision && ((auction as AuctionState).status === "completed" || auction.currentLotIndex >= auction.lots.length)) {
    auction.status = "completed";
    if (career) await finishLegacyFirstSeasonDomesticRound(auction, career.id);
    ensureSquadCompletionAndBalance(auction);
    finalizeCareerAuction(auction);
  }

  store.persist();
  const nextLot = (auction as AuctionState).status === "in_progress" ? auction.lots[auction.currentLotIndex] : undefined;
  res.json({
    auction: sanitizeAuction(auction),
    skippedSetCode: startingLot.setCode || startingLot.setName || null,
    nextSetCode: nextLot?.setCode || nextLot?.setName || null,
  });
});

/** Auto-simulate entire remaining auction with instant convergence and batched event loop yielding. */
auctionRouter.post("/:id/auto-auction", async (req, res) => {
  const auction = store.auctions[req.params.id];
  if (!auction) return res.status(404).json({ error: "Auction not found" });
  const { careerId, includeUserFranchise } = req.body as { careerId?: string; includeUserFranchise?: boolean };
  const career = careerId ? store.careers[careerId] : undefined;

  await simulateRemainingAuction(auction, career, includeUserFranchise ?? true);

  if (auction.status === "completed" || auction.currentLotIndex >= auction.lots.length) {
    auction.status = "completed";
    if (career) await finishLegacyFirstSeasonDomesticRound(auction, career.id);
    ensureSquadCompletionAndBalance(auction);
    finalizeCareerAuction(auction);
  }

  store.persist();
  res.json({ auction: sanitizeAuction(auction) });
});

async function simulateRemainingAuction(auction: AuctionState, career: ManagerCareer | undefined, includeUserFranchise: boolean) {
  let lotsInBatch = 0;
  while (auction.status === "in_progress") {
    if (auction.awaitingAcceleratedDecision && !startAcceleratedRound(auction, store.franchiseList(), store.players)) {
      eventBus.publish({ type: "AuctionConcluded", auctionId: auction.id });
      break;
    }
    if (auction.hasPendingRtm) {
      resolvePendingRtmAutomatically(auction, career);
    }
    const lot = auction.lots[auction.currentLotIndex];
    if (lot) {
      lot.status = "live";
      runFastAIBiddingLoop(auction, lot, career?.currentFranchiseId ?? "", career?.id ?? "", includeUserFranchise);
      resolveLotIfDone(auction, lot);
      if (auction.hasPendingRtm) {
        resolvePendingRtmAutomatically(auction, career);
        resolveLotIfDone(auction, lot);
      }
      lotsInBatch++;

      // Yield event loop every 10 lots so other users never experience lag or timeouts
      if (lotsInBatch >= 10) {
        lotsInBatch = 0;
        await new Promise((resolve) => setImmediate(resolve));
      }
    } else {
      break;
    }
  }

}

auctionRouter.post("/:id/accelerated-decision", async (req, res) => {
  const auction = store.auctions[req.params.id];
  const career = req.body?.careerId ? store.careers[req.body.careerId] : undefined;
  if (!auction || !career || auction.seasonNumber !== career.currentSeason) return res.status(404).json({ error: "Current auction not found" });
  if (!auction.awaitingAcceleratedDecision) return res.status(409).json({ error: "Accelerated decision is not pending" });
  if (req.body?.mode !== "participate" && req.body?.mode !== "automate") return res.status(400).json({ error: "Choose participate or automate" });
  const count = startAcceleratedRound(auction, store.franchiseList(), store.players);
  if (count === 0) {
    ensureSquadCompletionAndBalance(auction);
    finalizeCareerAuction(auction);
    eventBus.publish({ type: "AuctionConcluded", auctionId: auction.id });
  }
  store.persist();
  res.json({ auction: sanitizeAuction(auction), recalled: count });
});

async function finishLegacyFirstSeasonDomesticRound(auction: AuctionState, careerId: string): Promise<void> {
  const state = store.careerWorlds[careerId];
  if (auction.status !== "completed" || auction.seasonNumber !== 2027 || state?.phase !== "preseason"
    || auction.lots.some(lot => store.players[lot.playerId]?.syntheticProspect)) return;
  try { continueFirstSeasonDomesticAuction(store.world, careerId, auction.id); }
  catch { return; } // A match has begun, or the archive has already moved on.
  await simulateRemainingAuction(auction, store.careers[careerId], true);
  store.persist();
}

function auctionContextFor(careerId: string, auction?: AuctionState) {
  const state = store.careerWorlds[careerId];
  const mode: "mini" | "mega" = auction?.auctionMode || (state ? state.rules.auctionType : "mega");
  const seasonNumber = auction?.seasonNumber || store.careers[careerId]?.currentSeason || 2027;
  const playerPerformanceImpact: Record<string, number> = {};
  const team = store.franchises[store.careers[careerId]?.currentFranchiseId || ""];
  if (state && team) for (const player of store.playerList()) {
    playerPerformanceImpact[player.id] = getCareerPlayerMarketPerformanceImpact(state, player);
  }
  return {mode, seasonNumber, calendarDate: state?.calendarDate || `${seasonNumber - 1}-12-01`,
    totalPurseCr: Math.max(120, ...store.franchiseList().map(f => f.purseCapCr)), playerPerformanceImpact};
}

function ensureAuctionEngine(auction: AuctionState, careerId: string) {
  extendCareerAuctionDomesticLots(store.world, careerId, auction);
  const saved = (auction.secretEngineState as any)?.auctionContext;
  const mode = auction.auctionMode || (store.careerWorlds[careerId] ? store.careerWorlds[careerId].rules.auctionType : "mega");
  if (saved?.mode === mode && saved.seasonNumber === auction.seasonNumber) { auction.auctionMode = mode; return; }
  const context = auctionContextFor(careerId, auction);
  auction.auctionMode = context.mode;
  if (!auction.secretEngineState) auction.secretEngineState = StrategicAuctionEngine.initializeAuction(store.franchiseList(), store.playerList(), careerId || auction.id, context) as any;
  else (auction.secretEngineState as any).auctionContext = context;
}

/** One real auctioneer turn, shared by live ticks and every automation path. */
function placeNextAIBid(auction: AuctionState, lot: AuctionLotState, userFranchiseId: string, careerId: string, includeUser = false) {
  if (auction.hasPendingRtm) return {bidPlaced: false, bidderFranchiseName: ""};
  ensureAuctionEngine(auction, careerId);
  const player = store.players[lot.playerId];
  if (!player || !isCareerAuctionRegistered(store.world, careerId, player.id)) return {bidPlaced: false, bidderFranchiseName: ""};
  const allFranchises = store.franchiseList();
  const allPlayers = store.playerList();
  const start = (lot.bidLog.length + (lot.setOrder || auction.currentLotIndex)) % allFranchises.length;
  for (let i = 0; i < allFranchises.length; i++) {
    const franchise = allFranchises[(start + i) % allFranchises.length];
    if ((!includeUser && franchise.id === userFranchiseId) || franchise.id === lot.currentBidderFranchiseId) continue;
    const ownedSquad = allPlayers.filter(p => p.franchiseId === franchise.id || franchise.squadPlayerIds.includes(p.id));
    if (wouldViolateHardCap(ownedSquad, player)) continue;
    const decision = StrategicAuctionEngine.decideAIBid({franchise, player, currentBidCr: lot.currentBidCr || lot.baseCr,
      currentBidderId: lot.currentBidderFranchiseId, allFranchises, allPlayers, lots: auction.lots, currentLotIndex: auction.currentLotIndex,
      engineState: auction.secretEngineState as any, seed: `${careerId || auction.id}:${lot.playerId}:${lot.bidLog.length + 1}:${lot.noBidTicks || 0}:${franchise.id}`,
      totalBidsOnLot: lot.bidLog.length, userFranchiseId: includeUser ? undefined : userFranchiseId});
    const expected = lot.currentBidderFranchiseId ? getNextBcciBid(lot.currentBidCr) : lot.baseCr;
    const reserve = Math.max(0, 18 - franchise.squadPlayerIds.length - 1) * .3;
    if (!decision.willBid || decision.nextBidCr !== expected || expected > decision.maxAcceptableBidCr + .001 || franchise.purseRemainingCr - expected < reserve - .001) continue;
    lot.currentBidCr = expected; lot.currentBidderFranchiseId = franchise.id; lot.noBidTicks = 0;
    lot.bidLog.push({franchiseId: franchise.id, amountCr: expected, timestamp: new Date().toISOString()});
    return {bidPlaced: true, bidderFranchiseName: franchise.name};
  }
  lot.noBidTicks = (lot.noBidTicks || 0) + 1;
  return {bidPlaced: false, bidderFranchiseName: ""};
}

function runFastAIBiddingLoop(auction: AuctionState, lot: AuctionLotState, userFranchiseId: string, careerId: string, includeUser = false) {
  runAIBiddingLoop(auction, lot, userFranchiseId, careerId, includeUser);
}

function runAIBiddingLoop(auction: AuctionState, lot: AuctionLotState, userFranchiseId: string, careerId: string, includeUser = false) {
  let quiet = 0;
  let turns = 0;
  // Safety guard exceeds the legal increment chain across the whole purse; it is not a price ceiling.
  while (quiet < 3 && turns++ < 2000) {
    if (placeNextAIBid(auction, lot, userFranchiseId, careerId, includeUser).bidPlaced) quiet = 0;
    else quiet++;
  }
  if (quiet < 3) throw new Error("Auction safety guard reached before bidding ended; the lot remains open.");
}

function resolveLotIfDone(auction: AuctionState, lot: AuctionLotState) {
  // Recheck the winning squad at commit time, including ownership records that
  // may be missing from a legacy squad array. Never charge for an illegal sale.
  if (lot.status !== "live") return;
  const winner = lot.currentBidderFranchiseId ? store.franchises[lot.currentBidderFranchiseId] : undefined;
  const incoming = store.players[lot.playerId];
  if (lot.currentBidderFranchiseId) {
    const owned = winner ? store.playerList().filter(p =>
      p.franchiseId === winner.id || winner.squadPlayerIds.includes(p.id)) : [];
    if (!winner || !incoming || owned.some(p => p.id === incoming.id)
      || wouldViolateHardCap(owned, incoming) || lot.currentBidCr > winner.purseRemainingCr) {
      lot.currentBidderFranchiseId = null;
      lot.currentBidCr = 0;
      lot.soldToFranchiseId = null;
      lot.soldForCr = null;
    }
  }
  const activeCareer = Object.values(store.careers).find(c => c.currentSeason === auction.seasonNumber && store.careerWorlds[c.id]);
  if (activeCareer && !isCareerAuctionRegistered(store.world, activeCareer.id, lot.playerId)) {
    lot.currentBidderFranchiseId = null;
    lot.bidLog = [];
  }
  const career = Object.values(store.careers).find(c => c.currentSeason === auction.seasonNumber && store.careerWorlds[c.id]?.rules.rtmEnabled);
  if (career && prepareCareerRtm(store.world, career.id, auction, lot)) {auction.hasPendingRtm = true; store.persist(); return;}
  auction.hasPendingRtm = false;
  if (lot.currentBidderFranchiseId) {
    lot.status = "sold";
    lot.soldToFranchiseId = lot.currentBidderFranchiseId;
    lot.soldForCr = lot.currentBidCr;

    const player = store.players[lot.playerId];
    const franchise = store.franchises[lot.currentBidderFranchiseId];
    if (player && franchise) {
      player.franchiseId = franchise.id;
      player.contractYearsRemaining = 1;
      player.acquisitionPriceCr = lot.soldForCr!;
      player.isRetained = false;
      if (!franchise.squadPlayerIds.includes(player.id) && franchise.squadPlayerIds.length < 25) {
        franchise.squadPlayerIds.push(player.id);
      }
      franchise.purseRemainingCr = +(franchise.purseRemainingCr - lot.soldForCr!).toFixed(2);
      franchise.wageBillCr = +(franchise.wageBillCr + lot.soldForCr!).toFixed(2);
      eventBus.publish({ type: "AuctionLotSold", playerId: player.id, franchiseId: franchise.id, amountCr: lot.soldForCr! });
    }
  } else {
    lot.status = "unsold";
    eventBus.publish({ type: "AuctionLotUnsold", playerId: lot.playerId, basePriceCr: lot.baseCr });
  }
  const currentCareer = Object.values(store.careers).find(c => c.currentSeason === auction.seasonNumber && store.careerWorlds[c.id]);
  if (currentCareer) hydrateCareerMarket(store.world, currentCareer.id);

  // Dynamic rebuild post-lot across all AI team profiles
  if (auction.secretEngineState) {
    StrategicAuctionEngine.rebuildPostLot({
      lot,
      allFranchises: store.franchiseList(),
      allPlayers: store.playerList(),
      engineState: auction.secretEngineState as any,
    });
  }

  const nextIndex = auction.currentLotIndex + 1;
  if (nextIndex >= auction.lots.length && currentCareer)
    appendFirstSeasonDomesticFinalRound(store.world, currentCareer.id, auction);
  if (nextIndex >= auction.lots.length && !(auction.secretEngineState as Record<string, unknown> | undefined)?.acceleratedRoundAdded) {
    const eligible = auction.lots.some(item => item.status === "unsold" && store.players[item.playerId]?.ratings.overall > 72);
    if (eligible) auction.awaitingAcceleratedDecision = true;
    else if (auction.secretEngineState) (auction.secretEngineState as Record<string, unknown>).acceleratedRoundAdded = true;
  }
  if (nextIndex < auction.lots.length) {
    auction.currentLotIndex = nextIndex;
    auction.lots[nextIndex].status = "live";
  } else if (!auction.awaitingAcceleratedDecision) {
    auction.status = "completed";
    ensureSquadCompletionAndBalance(auction);
    finalizeCareerAuction(auction);
    eventBus.publish({ type: "AuctionConcluded", auctionId: auction.id });
  }
}

auctionRouter.post("/:id/finalize", (req, res) => {
  const auction = store.auctions[req.params.id];
  const career = req.body?.careerId ? store.careers[req.body.careerId] : undefined;
  if (!auction || !career || auction.seasonNumber !== career.currentSeason) return res.status(404).json({ error: "Current career auction not found" });
  if (auction.status !== "completed") return res.status(409).json({ error: "Complete the auction before preseason" });
  try {
    const result = completeCareerPreseason(store.world, career.id);
    store.replaceWorld(result.world);
    res.json(result.dashboard);
  } catch (error) { res.status(409).json({ error: error instanceof Error ? error.message : "Squads are not ready" }); }
});

function finalizeCareerAuction(auction: AuctionState) {
  const career = Object.values(store.careers).find((c) => c.currentSeason === auction.seasonNumber && store.careerWorlds[c.id]?.phase === "auction");
  if (!career) return;
  store.careerWorlds[career.id].phase = "preseason";
  store.careerWorlds[career.id].revision++;
}

function ensureSquadCompletionAndBalance(auction: AuctionState) {
  const continuingCareer = Object.values(store.careers).find(c => c.currentSeason === auction.seasonNumber && ["auction", "preseason"].includes(store.careerWorlds[c.id]?.phase));
  if (continuingCareer) {
    ensureCareerAuctionMinimumSquads(store.world, continuingCareer.id, true);
    return;
  }
  const franchises = store.franchiseList();
  const unsoldLots = auction.lots.filter((l) => l.status === "unsold");
  const unassignedPlayers = store.playerList().filter((p) => p.franchiseId === null && (!p.retirementStatus || p.retirementStatus === "active"));

  const assignPlayerToFranchise = (f: Franchise, p: Player, baseCost: number, lot?: AuctionLotState) => {
    const squadPlayers = f.squadPlayerIds.map((id) => store.players[id]).filter(Boolean);
    if (f.squadPlayerIds.length >= 25 || wouldViolateHardCap(squadPlayers, p)) {
      return false;
    }

    const objectiveFloor = PlayerValuationEngine.getObjectiveBaseFloor(p, 1.0, 1.0, auction.id || "completion");
    const realisticFloor = Math.max(
      lot?.baseCr || 0,
      p.basePriceCr || 0,
      +(objectiveFloor * 0.75).toFixed(2),
      p.ratings?.overall >= 80 ? 2.00 : p.ratings?.overall >= 75 ? 1.00 : p.ratings?.overall >= 70 ? 0.50 : 0.30
    );
    const continuing = Object.values(store.careerWorlds).some((w) => w.phase === "auction");
    const priceCr = snapToBcciIncrement(Math.max(0.30, continuing ? (lot?.baseCr || p.basePriceCr || baseCost) : realisticFloor), "nearest");
    if (priceCr > f.purseRemainingCr || p.franchiseId !== null) return false;

    if (lot) {
      lot.status = "sold";
      lot.soldToFranchiseId = f.id;
      lot.soldForCr = priceCr;
    }
    p.franchiseId = f.id;
    p.contractYearsRemaining = 2;
    p.acquisitionPriceCr = priceCr;
    p.isRetained = false;

    if (!f.squadPlayerIds.includes(p.id)) {
      f.squadPlayerIds.push(p.id);
      f.purseRemainingCr = Math.max(0, +(f.purseRemainingCr - priceCr).toFixed(2));
    }
    eventBus.publish({ type: "AuctionLotSold", playerId: p.id, franchiseId: f.id, amountCr: priceCr });
    return true;
  };

  const matchesTargetRole = (p: Player, targetRole: string) => {
    if (p.role === targetRole) return true;
    const bStyle = p.bowlingStyle || "";
    const bType = p.bowlingType || "";
    const tags = (p.tags || []).join(" ");
    const sub = p.subRole || "";

    if (targetRole === "Spin Bowler") {
      if (p.role === "All-Rounder" && (/spin|orthodox|off-spin|leg-break|googly|chinaman|slow/i.test(bStyle) || /spin/i.test(bType) || /spin/i.test(tags))) return true;
    }
    if (targetRole === "Pace Bowler") {
      if (p.role === "All-Rounder" && (/fast|medium|seam|swing|pace/i.test(bStyle) || /pace|fast/i.test(bType) || /pacer|seam/i.test(tags))) return true;
    }
    if (targetRole === "Wicketkeeper-Batter") {
      if (
        p.role === "Wicketkeeper-Batter" ||
        sub === "WK_OPENER" ||
        sub === "WK_MIDDLE" ||
        /keeper|wicketkeeping|stumper|gloves/i.test(tags)
      ) return true;
    }
    return false;
  };

  // PHASE 1: Satisfy mandatory role rules (SQUAD_RULES) for every team
  for (const f of franchises) {
    let squad = f.squadPlayerIds.map((id) => store.players[id]).filter(Boolean);
    let squadNeeds = SquadNeedsAnalyzer.analyze(squad, f.id);

    let attempts = 0;
    while (squadNeeds.criticalMissingRoles.length > 0 && squad.length < 25 && attempts < 40) {
      attempts++;
      const targetRole = squadNeeds.criticalMissingRoles[0];

      // 1. Check unsold lots first for targetRole
      let lotIndex = unsoldLots.findIndex((l) => {
        const p = store.players[l.playerId];
        if (!p || !matchesTargetRole(p, targetRole)) return false;
        return !wouldViolateHardCap(squad, p);
      });

      if (lotIndex !== -1) {
        const lot = unsoldLots.splice(lotIndex, 1)[0];
        const p = store.players[lot.playerId];
        if (p) {
          if (!assignPlayerToFranchise(f, p, lot.baseCr || 0.30, lot)) break;
          const unassignedIdx = unassignedPlayers.findIndex((x) => x.id === p.id);
          if (unassignedIdx !== -1) unassignedPlayers.splice(unassignedIdx, 1);
          squad.push(p);
        }
      } else {
        // 2. Fallback: Check unassigned players pool for targetRole
        const freePlayerIndex = unassignedPlayers.findIndex((p) => {
          if (p.franchiseId !== null || !matchesTargetRole(p, targetRole)) return false;
          return !wouldViolateHardCap(squad, p);
        });

        if (freePlayerIndex !== -1) {
          const p = unassignedPlayers.splice(freePlayerIndex, 1)[0];
          const unassignedBase = p.cappedStatus === "Uncapped"
            ? (p.ratings?.overall >= 76 ? 0.50 : 0.30)
            : (p.ratings?.overall >= 80 ? 1.50 : p.ratings?.overall >= 72 ? 0.75 : 0.50);
          if (!assignPlayerToFranchise(f, p, unassignedBase)) break;
          const lotIdx = unsoldLots.findIndex((l) => l.playerId === p.id);
          if (lotIdx !== -1) unsoldLots.splice(lotIdx, 1);
          squad.push(p);
        } else {
          // If no player of targetRole available anywhere, skip to next missing role
          squadNeeds.criticalMissingRoles.shift();
        }
      }

      squadNeeds = SquadNeedsAnalyzer.analyze(squad, f.id);
    }
  }

  // PHASE 2: Round-robin squad fill
  // Step 2A: Bring ALL franchises to at least 18 players first (IPL minimum)
  let progress = true;
  while (progress) {
    progress = false;
    for (const f of franchises) {
      let squad = f.squadPlayerIds.map((id) => store.players[id]).filter(Boolean);
      if (squad.length >= 18) continue;

      const candidateLotIndex = unsoldLots.findIndex((l) => {
        const p = store.players[l.playerId];
        return p && p.franchiseId === null && (l.baseCr || p.basePriceCr || 0.30) <= f.purseRemainingCr && !wouldViolateHardCap(squad, p);
      });

      if (candidateLotIndex !== -1) {
        const lot = unsoldLots[candidateLotIndex];
        const p = store.players[lot.playerId];
        if (p && assignPlayerToFranchise(f, p, lot.baseCr || p.basePriceCr || 0.30, lot)) {
          unsoldLots.splice(candidateLotIndex, 1);
          progress = true;
          continue;
        }
      }

      const candidatePoolIndex = unassignedPlayers.findIndex((p) => {
        return p.franchiseId === null && (p.basePriceCr || 0.30) <= f.purseRemainingCr && !wouldViolateHardCap(squad, p);
      });

      if (candidatePoolIndex !== -1) {
        const p = unassignedPlayers[candidatePoolIndex];
        if (p && assignPlayerToFranchise(f, p, p.basePriceCr || 0.30)) {
          unassignedPlayers.splice(candidatePoolIndex, 1);
          progress = true;
          continue;
        }
      }
    }
  }

  // Step 2B: Fill remaining slots up to target squad size (22) round-robin
  progress = true;
  while (progress) {
    progress = false;
    for (const f of franchises) {
      let squad = f.squadPlayerIds.map((id) => store.players[id]).filter(Boolean);
      if (squad.length >= 22 || f.purseRemainingCr < 0.30) continue;

      const candidateLotIndex = unsoldLots.findIndex((l) => {
        const p = store.players[l.playerId];
        return p && p.franchiseId === null && (l.baseCr || p.basePriceCr || 0.30) <= f.purseRemainingCr && !wouldViolateHardCap(squad, p);
      });

      if (candidateLotIndex !== -1) {
        const lot = unsoldLots[candidateLotIndex];
        const p = store.players[lot.playerId];
        if (p) {
          const success = assignPlayerToFranchise(f, p, lot.baseCr || 0.30, lot);
          if (success) {
            unsoldLots.splice(candidateLotIndex, 1);
            progress = true;
          }
        }
      } else {
        const candidatePoolIndex = unassignedPlayers.findIndex((p) => {
          return p.franchiseId === null && (p.basePriceCr || 0.30) <= f.purseRemainingCr && !wouldViolateHardCap(squad, p);
        });

        if (candidatePoolIndex !== -1) {
          const p = unassignedPlayers[candidatePoolIndex];
          const poolBase = p.cappedStatus === "Uncapped"
            ? (p.ratings.overall >= 76 ? 0.50 : 0.30)
            : (p.ratings.overall >= 80 ? 1.50 : p.ratings.overall >= 72 ? 0.75 : 0.50);

          if (f.purseRemainingCr >= poolBase) {
            const success = assignPlayerToFranchise(f, p, poolBase);
            if (success) {
              unassignedPlayers.splice(candidatePoolIndex, 1);
              progress = true;
            }
          }
        }
      }
    }
  }

  // PHASE 2.5: Mandatory squad size floor enforcement (Strictly min 18 players)
  for (const f of franchises) {
    let squad = f.squadPlayerIds.map((id) => store.players[id]).filter(Boolean);
    let attempts = 0;
    while (squad.length < 18 && attempts < 50) {
      attempts++;
      const candidateLotIdx = unsoldLots.findIndex(l => {
        const p = store.players[l.playerId];
        return p && p.franchiseId === null && (l.baseCr || p.basePriceCr || 0.30) <= f.purseRemainingCr && !wouldViolateHardCap(squad, p);
      });

      if (candidateLotIdx !== -1) {
        const lot = unsoldLots[candidateLotIdx];
        const p = store.players[lot.playerId];
        if (p && assignPlayerToFranchise(f, p, lot.baseCr || p.basePriceCr || 0.30, lot)) {
          unsoldLots.splice(candidateLotIdx, 1);
          squad.push(p);
          continue;
        }
      }

      const candidatePoolIdx = unassignedPlayers.findIndex(p => p.franchiseId === null && !wouldViolateHardCap(squad, p));
      if (candidatePoolIdx !== -1) {
        const p = unassignedPlayers[candidatePoolIdx];
        if (p && assignPlayerToFranchise(f, p, p.basePriceCr || 0.30)) {
          unassignedPlayers.splice(candidatePoolIdx, 1);
          squad.push(p);
          continue;
        }
      }

      // If pool is exhausted of eligible Indian players, rebalance from a team with > 18 players
      const donor = franchises.find(d => {
        if (d.id === f.id) return false;
        const dSquad = d.squadPlayerIds.map(id => store.players[id]).filter(Boolean);
        return dSquad.length > 18;
      });

      if (donor && !Object.values(store.careerWorlds).some((w) => w.phase === "auction")) {
        const dSquad = donor.squadPlayerIds.map(id => store.players[id]).filter(Boolean);
        const donorPlayerIdx = dSquad.findIndex(p => p.isIndian && !p.isRetained && (p.acquisitionPriceCr || 0) <= 2.00);
        if (donorPlayerIdx !== -1) {
          const reallocated = dSquad[donorPlayerIdx];
          donor.squadPlayerIds.splice(donor.squadPlayerIds.indexOf(reallocated.id), 1);
          donor.purseRemainingCr = +(donor.purseRemainingCr + (reallocated.acquisitionPriceCr || 0.30)).toFixed(2);

          reallocated.franchiseId = f.id;
          reallocated.acquisitionPriceCr = 0.30;
          f.squadPlayerIds.push(reallocated.id);
          f.purseRemainingCr = Math.max(0, +(f.purseRemainingCr - 0.30).toFixed(2));
          squad.push(reallocated);
          continue;
        }
      }
      break;
    }
  }

  // Contracted fees are immutable: report overspend instead of discounting bids.
  for (const f of franchises) {
    const spent = f.squadPlayerIds.map((id) => store.players[id]).filter(Boolean).reduce((sum, p) => sum + (p.acquisitionPriceCr || 0), 0);
    f.purseRemainingCr = +(f.purseCapCr - spent).toFixed(2);
  }
}
