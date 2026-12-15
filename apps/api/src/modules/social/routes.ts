import { Router } from "express";
import { store } from "../../store";

export const socialRouter = Router();

// GET /api/social/feed?franchiseId=xxx&category=all
socialRouter.get("/feed", (req, res) => {
  const franchiseId = req.query.franchiseId as string | undefined;
  const category = req.query.category as string | undefined;

  let feed = store.socialFeed;

  const filterTeam = req.query.filterTeam === "true";

  if (filterTeam && franchiseId && franchiseId !== "all") {
    const targetFranchise = store.franchises[franchiseId];
    const targetShortName = targetFranchise?.shortName || franchiseId;
    feed = feed.filter((t) => !t.teamId || t.teamId.toUpperCase() === targetShortName.toUpperCase() || t.teamId === franchiseId);
  }

  if (category && category !== "all") {
    feed = feed.filter((t) => t.category === category);
  }

  const total = feed.length;
  const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : undefined;
  const offset = req.query.offset ? parseInt(req.query.offset as string, 10) : 0;

  const paginatedFeed = limit !== undefined ? feed.slice(offset, offset + limit) : feed;
  const hasMore = limit !== undefined ? offset + paginatedFeed.length < total : false;

  res.json({ tweets: paginatedFeed, total, hasMore });
});

// Posts are projected from recorded domain events, not caller-supplied claims.
socialRouter.post("/generate", (_req, res) => {
  res.status(410).json({ error: "Social generation now follows recorded match, auction and career events." });
});
