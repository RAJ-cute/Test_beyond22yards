import { Router } from "express";
import { store } from "../../store";

export const newsRouter = Router();

newsRouter.get("/", (req, res) => {
  const { franchiseId, limit } = req.query as { franchiseId?: string; limit?: string };
  let list = store.news;
  if (franchiseId) list = list.filter((n) => n.relatedFranchiseId === franchiseId);
  const max = limit ? parseInt(limit, 10) : 30;
  res.json({ news: list.slice(0, max) });
});
