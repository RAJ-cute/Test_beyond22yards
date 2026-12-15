import { Router } from "express";
import { correctCareerPressClassification, hydrateCareerWorld, startCareerPress, respondCareerPress, getCareerPress } from "@ifm/simulation-core";
import type { PressManagerStance } from "@ifm/types";
import { store } from "../../store";

export const pressRouter = Router();
function careerFor(req: any): string {
  const header = req.headers?.["x-career-id"];
  const requested = req.body?.careerId || req.query?.careerId || (typeof header === "string" ? header : undefined);
  if (requested && header && requested !== header) throw new Error("Press conference career does not match the active session.");
  const ids = Object.keys(store.careers);
  const id = requested || (ids.length === 1 ? ids[0] : undefined);
  if (!id || !store.careers[id]) throw new Error("Select a valid active career for this press conference.");
  return id;
}
pressRouter.post("/start", (req, res) => {
  try {
    const id = careerFor(req), world = hydrateCareerWorld(store.exportWorld(), id);
    if (typeof req.body.matchId !== "string") throw new Error("A stored completed matchId is required.");
    const result = startCareerPress(world, id, req.body.matchId, req.body.userFranchiseId);
    store.replaceWorld(world);
    return res.json(result);
  } catch (err: any) { return res.status(409).json({ error: err.message || "Unable to start press conference" }); }
});
pressRouter.post("/respond", (req, res) => {
  try {
    const id = careerFor(req), world = hydrateCareerWorld(store.exportWorld(), id);
    if (typeof req.body.matchId !== "string") throw new Error("A stored matchId is required; client press sessions are not accepted.");
    const result = respondCareerPress(world, id, req.body.matchId, req.body.responseText, req.body.expectedTurn, req.body.responseId);
    store.replaceWorld(world);
    return res.json(result);
  } catch (err: any) { return res.status(409).json({ error: err.message || "Unable to submit press response" }); }
});
pressRouter.post("/feedback", (req, res) => {
  try {
    const id = careerFor(req), world = hydrateCareerWorld(store.exportWorld(), id);
    if (typeof req.body.matchId !== "string" || typeof req.body.turnId !== "string" || typeof req.body.correctedStance !== "string")
      throw new Error("matchId, turnId and correctedStance are required.");
    const result = correctCareerPressClassification(world, id, req.body.matchId, req.body.turnId, req.body.correctedStance as PressManagerStance);
    store.replaceWorld(world);
    return res.json(result);
  } catch (err: any) { return res.status(409).json({ error: err.message || "Unable to record press feedback" }); }
});
pressRouter.get("/:matchId", (req, res) => {
  try {
    const id = careerFor(req), world = hydrateCareerWorld(store.exportWorld(), id);
    const session = getCareerPress(world, id, req.params.matchId);
    if (!session) return res.status(404).json({ error: "Press session not found" });
    return res.json({ session });
  } catch (err: any) { return res.status(409).json({ error: err.message || "Unable to resume press conference" }); }
});
