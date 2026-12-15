import { Router } from "express";
import { seededRandom, advancePlayerInjuryRecovery, runCareerUniverseCommand, publicCareerPlayer } from "@ifm/simulation-core";
import { INJURY_TYPES } from "../../data/seed";
import { store } from "../../store";
import { eventBus } from "../../events/bus";

export const injuriesRouter = Router();

/**
 * §8 — explainable injury risk: lower current fitness and higher age raise
 * risk; nothing here is a flat league-average coin flip per player.
 */
function injuryProbability(fitnessPct: number, age: number): number {
  const fitnessRisk = (100 - fitnessPct) / 100; // 0-1, higher when unfit
  const ageRisk = age > 32 ? (age - 32) * 0.01 : 0;
  return Math.min(0.18, 0.02 + fitnessRisk * 0.2 + ageRisk);
}

/**
 * Advances one "week" of the season for a franchise: existing injuries
 * recover a little, and fit players face a fitness-driven injury risk.
 * Call this after simulating a match (workload) to tie injuries to actual
 * playing time rather than a background dice roll.
 */
injuriesRouter.post("/:franchiseId/advance-week", (req, res) => {
  const franchise = store.franchises[req.params.franchiseId];
  if (!franchise) return res.status(404).json({ error: "Franchise not found" });

  // Security: Prevent targeting/sabotaging opponent franchises via unauthenticated API calls
  const activeCareer = Object.values(store.careers).find((c) => c.currentFranchiseId === req.params.franchiseId);
  if (!activeCareer && Object.keys(store.careers).length > 0) {
    return res.status(403).json({ error: "Injury simulation can only be triggered for your active franchise." });
  }

  const squad = franchise.squadPlayerIds.map((id) => store.players[id]).filter(Boolean);
  const updates: { playerId: string; event: "injured" | "recovered" | "none" }[] = [];

  for (const player of squad) {
    const rand = seededRandom(`${player.id}:${Date.now()}:${Math.random()}`);

    if (player.injuryStatus !== "Fit") {
      const recovered = advancePlayerInjuryRecovery(player, 1);
      player.injuryStatus = recovered.injuryStatus;
      player.injuryWeeksRemaining = recovered.injuryWeeksRemaining;
      player.injuryType = recovered.injuryType;
      player.injuryDetails = recovered.injuryDetails;

      if (player.injuryStatus === "Fit") {
        player.fitnessPct = Math.min(100, player.fitnessPct + 15);
        updates.push({ playerId: player.id, event: "recovered" });
      } else {
        updates.push({ playerId: player.id, event: "none" });
      }
      continue;
    }

    player.fitnessPct = Math.min(100, player.fitnessPct + 3);
    const prob = injuryProbability(player.fitnessPct, player.age);
    if (rand() < prob) {
      const isMajor = rand() < 0.3;
      player.injuryStatus = isMajor ? "Major Injury" : "Minor Injury";
      player.injuryType = isMajor
        ? INJURY_TYPES.major[Math.floor(rand() * INJURY_TYPES.major.length)]
        : INJURY_TYPES.minor[Math.floor(rand() * INJURY_TYPES.minor.length)];
      player.injuryWeeksRemaining = isMajor ? Math.round(4 + rand() * 6) : Math.round(1 + rand() * 2);
      player.fitnessPct = Math.max(20, player.fitnessPct - (isMajor ? 35 : 15));
      updates.push({ playerId: player.id, event: "injured" });
      eventBus.publish({ type: "InjuryOccurred", playerId: player.id, severity: player.injuryStatus });
    } else {
      updates.push({ playerId: player.id, event: "none" });
    }
  }

  store.persist();
  res.json({ updates });
});

injuriesRouter.get("/:franchiseId", (req, res) => {
  const franchise = store.franchises[req.params.franchiseId];
  if (!franchise) return res.status(404).json({ error: "Franchise not found" });
  const injured = franchise.squadPlayerIds
    .map((id) => store.players[id])
    .filter((p) => p && p.injuryStatus !== "Fit");
  res.json({ injuredPlayers: injured.map(publicCareerPlayer) });
});

/**
 * Drafts an unsold free agent replacement for a Season-Ending Injured player.
 */
injuriesRouter.post("/:franchiseId/emergency-replacement", (req, res) => {
  try {
    const careerId = String(req.body.careerId || req.headers["x-career-id"] || "");
    if (store.careers[careerId]?.currentFranchiseId !== req.params.franchiseId) return res.status(403).json({error:"This franchise is not your current employer."});
    const result = runCareerUniverseCommand(store.world, careerId, "replacement", req.body);
    store.replaceWorld(result.world);
    res.json({success:true, franchise:store.franchises[req.params.franchiseId], replacementPlayer:publicCareerPlayer(store.players[req.body.replacementPlayerId]), injuredPlayer:publicCareerPlayer(store.players[req.body.injuredPlayerId])});
  } catch (error) {res.status(409).json({error:error instanceof Error ? error.message : "Replacement registration failed"});}
});
