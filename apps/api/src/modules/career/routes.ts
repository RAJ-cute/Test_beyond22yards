import { Router } from "express";
import { nanoid } from "nanoid";
import { jobMarketTier, generateJobOffers, getCareerDashboard, hydrateCareerWorld, runOffseasonTransition, submitCareerRetentions, scoutCareerPlayer, respondCareerNarrative, completeCareerPreseason, initializeCareerPreseason, projectCareerSocialPost, projectCareerBulletinPost } from "@ifm/simulation-core";
import type { ManagerCareer, ManagerStrategyStyle } from "@ifm/types";
import { store } from "../../store";
import { eventBus } from "../../events/bus";
import { runCareerUniverseCommand } from "@ifm/simulation-core";

interface CareerCreationEntry {
  count: number;
  resetAt: number;
}
const careerCreationMap = new Map<string, CareerCreationEntry>();
const MAX_CAREER_CREATIONS_PER_WINDOW = 10;
const CAREER_CREATION_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

// Periodic cleanup of expired career creation rate limit records
setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of careerCreationMap.entries()) {
    if (now > entry.resetAt) {
      careerCreationMap.delete(ip);
    }
  }
}, 5 * 60 * 1000);

export const careerRouter = Router();
careerRouter.use("/:id", (req, res, next) => {
  const headerCareer = typeof req.headers?.["x-career-id"] === "string" ? req.headers["x-career-id"] : "";
  if (headerCareer && req.params.id && headerCareer !== req.params.id) {
    return res.status(403).json({ error: "Career does not belong to this session" });
  }
  next();
});
function syncCareerSocial(careerId: string): void {
  const state = store.careerWorlds[careerId];
  if (!state) return;
  store.world.socialPublishedIds ||= Object.fromEntries(store.socialFeed.map(post => [post.id, true] as const));
  const known = new Set(store.socialFeed.map(post => post.id));
  for (const event of state.events || []) {
    const post = projectCareerSocialPost(event, store.franchises, careerId, store.players);
    if (post && !known.has(post.id) && !store.world.socialPublishedIds[post.id]) {
      store.socialFeed.unshift(post); known.add(post.id); store.world.socialPublishedIds[post.id] = true;
    }
  }
  for (const bulletin of state.universe?.calendar?.bulletins || []) {
    const post = projectCareerBulletinPost(bulletin, careerId, store.players);
    if (!post) continue;
    if (!known.has(post.id) && !store.world.socialPublishedIds[post.id]) {
      store.socialFeed.unshift(post); known.add(post.id); store.world.socialPublishedIds[post.id] = true;
    }
  }
  if (store.socialFeed.length > 5000) store.socialFeed.length = 5000;
  store.persist();
}
careerRouter.post("/:id/offseason/calendar/advance", (req, res) => universeCommand(req, res, "calendar/advance"));
careerRouter.post("/:id/offseason/cycle/configure", (req, res) => universeCommand(req, res, "cycle/configure"));
careerRouter.post("/:id/offseason/trades/propose", (req, res) => universeCommand(req, res, "trades/propose"));
careerRouter.post("/:id/offseason/trades/:tradeId/respond", (req, res) => universeCommand(req, res, "trades/respond", {tradeId: req.params.tradeId}));
careerRouter.post("/:id/offseason/registration", (req, res) => universeCommand(req, res, "registration"));
careerRouter.post("/:id/offseason/replacement", (req, res) => universeCommand(req, res, "replacement"));
careerRouter.post("/:id/offseason/story/respond", (req, res) => universeCommand(req, res, "story/respond"));
careerRouter.post("/:id/offseason/retirement/reconsider", (req, res) => universeCommand(req, res, "retirement/reconsider"));
function universeCommand(req: any, res: any, command: Parameters<typeof runCareerUniverseCommand>[2], extra = {}) {
  try { const result = runCareerUniverseCommand(store.world, req.params.id, command, {...req.body, ...extra}); store.replaceWorld(result.world); syncCareerSocial(req.params.id); res.json(result.dashboard); }
  catch (error) { res.status(409).json({error: error instanceof Error ? error.message : "Career command failed"}); }
}

careerRouter.post("/", (req, res) => {
  // 1. Strict IP-Level Career Creation Rate Limit (Max 10 per 15 min)
  const clientIp =
    (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim() ||
    req.socket.remoteAddress ||
    "unknown_ip";

  const now = Date.now();
  const entry = careerCreationMap.get(clientIp);

  if (!entry || now > entry.resetAt) {
    careerCreationMap.set(clientIp, { count: 1, resetAt: now + CAREER_CREATION_WINDOW_MS });
  } else if (entry.count >= MAX_CAREER_CREATIONS_PER_WINDOW) {
    return res.status(429).json({
      error: "Career creation limit reached (max 10 careers per 15 minutes). Please try again later.",
      retryAfterMinutes: Math.ceil((entry.resetAt - now) / 60000),
    });
  } else {
    entry.count++;
  }

  const { managerName, nationality, strategyStyle } = req.body as {
    managerName?: string;
    nationality?: string;
    strategyStyle?: ManagerStrategyStyle;
  };

  if (!managerName || !managerName.trim() || !strategyStyle) {
    return res.status(400).json({ error: "managerName and strategyStyle are required" });
  }

  const cleanManagerName = managerName.trim().replace(/[<>"/\\`]/g, "").slice(0, 40);
  const cleanNationality = (nationality || "Indian").trim().replace(/[<>"/\\`]/g, "").slice(0, 30);

  const id = nanoid(10);
  const career: ManagerCareer = {
    id,
    managerName: cleanManagerName,
    nationality: cleanNationality,
    strategyStyle,
    reputation: 30, // §1.2 — every career starts unknown, no reputation
    currentFranchiseId: null,
    currentSeason: 2027,
    jobHistory: [],
    trophyCabinet: [],
    createdAt: new Date().toISOString(),
  };

  const userWorld = store.getOrCreateWorld(id);
  userWorld.careers[id] = career;
  store.setSessionWorld(id, userWorld);
  store.careers[id] = career;
  res.status(201).json({ career });
});

careerRouter.get("/", (_req, res) => {
  res.json({ careers: Object.values(store.careers) });
});

careerRouter.get("/:id", (req, res) => {
  const career = store.careers[req.params.id];
  if (!career) return res.status(404).json({ error: "Career not found" });
  res.json({ career });
});

/** Which franchises can this (new or dismissed) manager currently take a job at? */
careerRouter.get("/:id/job-offers", (req, res) => {
  const career = store.careers[req.params.id];
  if (!career) return res.status(404).json({ error: "Career not found" });

  const tier = jobMarketTier(career.reputation);
  const tacticalOffers = generateJobOffers(career, store.franchiseList());
  const offers = tacticalOffers.map((o) => ({
    ...o.franchise,
    compatibilityScore: o.compatibilityScore,
    matchReason: o.matchReason,
  }));

  res.json({ tier: career.currentFranchiseId ? tier : "Open Market", offers });
});

careerRouter.post("/:id/accept-job", (req, res) => {
  const career = store.careers[req.params.id];
  if (!career) return res.status(404).json({ error: "Career not found" });
  const { franchiseId } = req.body as { franchiseId?: string };
  const franchise = franchiseId ? store.franchises[franchiseId] : undefined;
  if (!franchise) return res.status(400).json({ error: "Unknown franchiseId" });

  // Employment changes preserve the continuing universe and every historical season.
  if (career.currentFranchiseId === franchise.id) return res.json({ career, franchise });
  // Close out any prior job.
  if (career.currentFranchiseId) {
    const prior = career.jobHistory.find((j) => j.franchiseId === career.currentFranchiseId && j.outcome === "In Progress");
    if (prior) {
      prior.outcome = "Resigned";
      prior.seasonEnd = career.currentSeason;
    }
  }

  career.currentFranchiseId = franchise.id;
  career.jobHistory.push({
    franchiseId: franchise.id,
    franchiseName: franchise.name,
    seasonStart: career.currentSeason,
    seasonEnd: null,
    outcome: "In Progress",
    trophiesWon: 0,
  });

  // First onboarding opens the authentic mini-auction retention hub; job changes preserve the league.
  const key = `${career.id}:${career.currentSeason}`;
  if (!store.careerWorlds[career.id] && !store.schedules[key] && Object.keys(store.matches).length === 0) {
    const result = initializeCareerPreseason(store.world, career.id);
    store.replaceWorld(result.world);
    return res.json({ career: store.careers[career.id], franchise: store.franchises[franchise.id], dashboard: result.dashboard });
  }
  store.persist();
  res.json({ career, franchise });
});

// The legacy review endpoint now delegates to the authoritative, replay-safe transition.
careerRouter.post("/:id/season-review", (req, res) => {
  try {
    const result = runOffseasonTransition(store.world, req.params.id, req.body?.expectedSeason, req.body?.expectedRevision);
    store.replaceWorld(result.world);
    syncCareerSocial(req.params.id);
    res.json({ ...result.dashboard, career: store.careers[req.params.id], replayed: result.replayed });
  } catch (error) {
    res.status(409).json({ error: error instanceof Error ? error.message : "Cannot review season" });
  }
});

careerRouter.get("/:id/offseason", (req, res) => {
  try {
    const migrated = hydrateCareerWorld(store.world, req.params.id);
    if (Object.values(migrated.players).some(p => p.acquisitionPriceCr !== store.players[p.id]?.acquisitionPriceCr)) store.replaceWorld(migrated);
    res.json(getCareerDashboard(store.world, req.params.id));
  }
  catch (error) { res.status(404).json({ error: error instanceof Error ? error.message : "Career not found" }); }
});

careerRouter.get("/:id/history", (req, res) => {
  try { res.json({ archives: getCareerDashboard(store.world, req.params.id).archives }); }
  catch (error) { res.status(404).json({ error: error instanceof Error ? error.message : "Career not found" }); }
});

careerRouter.post("/:id/offseason/advance", (req, res) => {
  try {
    const result = runOffseasonTransition(store.world, req.params.id, req.body?.expectedSeason, req.body?.expectedRevision);
    store.replaceWorld(result.world);
    syncCareerSocial(req.params.id);
    res.json(result.dashboard);
  } catch (error) { res.status(409).json({ error: error instanceof Error ? error.message : "Cannot advance offseason" }); }
});

careerRouter.post("/:id/offseason/retentions", (req, res) => {
  if (!Array.isArray(req.body?.retainedPlayerIds) || req.body.retainedPlayerIds.some((id: unknown) => typeof id !== "string"))
    return res.status(400).json({ error: "retainedPlayerIds must be an array of player IDs" });
  try {
    const result = submitCareerRetentions(store.world, req.params.id, req.body.retainedPlayerIds);
    store.replaceWorld(result.world);
    syncCareerSocial(req.params.id);
    res.json(result.dashboard);
  } catch (error) { res.status(409).json({ error: error instanceof Error ? error.message : "Invalid retentions" }); }
});

careerRouter.post("/:id/offseason/scout", (req, res) => {
  if (typeof req.body?.playerId !== "string") return res.status(400).json({ error: "playerId is required" });
  try {
    const result = scoutCareerPlayer(store.world, req.params.id, req.body.playerId);
    store.replaceWorld(result.world);
    syncCareerSocial(req.params.id);
    res.json(result.dashboard);
  } catch (error) { res.status(409).json({ error: error instanceof Error ? error.message : "Cannot scout player" }); }
});

careerRouter.post("/:id/offseason/respond", (req, res) => {
  if (typeof req.body?.eventId !== "string" || !["support", "accountability", "measured"].includes(req.body?.response))
    return res.status(400).json({ error: "eventId and a valid response are required" });
  try {
    const result = respondCareerNarrative(store.world, req.params.id, req.body.eventId, req.body.response);
    store.replaceWorld(result.world);
    syncCareerSocial(req.params.id);
    res.json(result.dashboard);
  } catch (error) { res.status(409).json({ error: error instanceof Error ? error.message : "Cannot respond" }); }
});

careerRouter.post("/:id/preseason/complete", (req, res) => {
  try {
    const result = completeCareerPreseason(store.world, req.params.id);
    store.replaceWorld(result.world);
    syncCareerSocial(req.params.id);
    res.json(result.dashboard);
  } catch (error) { res.status(409).json({ error: error instanceof Error ? error.message : "Squads are not ready for preseason" }); }
});
