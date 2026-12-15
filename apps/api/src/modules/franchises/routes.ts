import { Router } from "express";
import { store } from "../../store";
import { publicCareerPlayer } from "@ifm/simulation-core";

export const franchisesRouter = Router();

function canMutateFranchise(franchiseId: string, req: { headers?: Record<string, unknown> }): boolean {
  const headerCareer = typeof req.headers?.["x-career-id"] === "string" ? req.headers["x-career-id"] : "";
  const career = (headerCareer ? store.careers[headerCareer] : undefined) || Object.values(store.careers)[0];
  if (!career) return Object.keys(store.careers).length === 0;
  return career.currentFranchiseId === franchiseId;
}

franchisesRouter.get("/", (_req, res) => {
  res.setHeader("Cache-Control", "public, max-age=15, stale-while-revalidate=60");
  res.json({ franchises: store.franchiseList() });
});

franchisesRouter.get("/:id", (req, res) => {
  const franchise = store.franchises[req.params.id];
  if (!franchise) return res.status(404).json({ error: "Franchise not found" });
  res.setHeader("Cache-Control", "public, max-age=10, stale-while-revalidate=30");

  // Ensure facilities and staff defaults exist
  franchise.facilities ??= {
    medicalFacilityLevel: 2,
    trainingAcademyLevel: 2,
    analyticsSuiteLevel: 2,
    stadiumInfrastructureLevel: 2,
  };
  franchise.staff ??= {
    groundStaff: { name: "Ramesh Kumar (Curator)", pitchPreference: "Balanced" },
    medicalHead: { name: "Dr. Patrick Farhart", rehabSpeedBoostPct: 40 },
    battingCoach: { name: "Vikram Rathour", formBoostPct: 20 },
    bowlingCoach: { name: "Bharat Arun", economyBoostPct: 15 },
  };
  franchise.homePitchCondition ??= "Balanced";

  let squad = franchise.squadPlayerIds.map((id) => store.players[id]).filter(Boolean);
  if (squad.length === 0) {
    squad = store.playerList().filter((p) => p.franchiseId === franchise.id || p.preAuctionFranchiseId === franchise.id);
  }
  res.json({ franchise, squad: squad.map(publicCareerPlayer) });
});

franchisesRouter.get("/:id/board", (req, res) => {
  const franchise = store.franchises[req.params.id];
  if (!franchise) return res.status(404).json({ error: "Franchise not found" });
  res.json({
    boardConfidence: franchise.boardConfidence,
    mandates: franchise.boardMandates,
    firingRisk: franchise.boardConfidence < 35 ? "High" : franchise.boardConfidence < 55 ? "Moderate" : "Low",
  });
});

/** Upgrade Facility Level (Medical, Training, Analytics, Stadium) */
franchisesRouter.post("/:id/facilities/upgrade", (req, res) => {
  if (!canMutateFranchise(req.params.id, req)) return res.status(403).json({ error: "This franchise is not your current employer." });
  const franchise = store.franchises[req.params.id];
  if (!franchise) return res.status(404).json({ error: "Franchise not found" });

  const { facilityType } = req.body as { facilityType?: "medicalFacilityLevel" | "trainingAcademyLevel" | "analyticsSuiteLevel" | "stadiumInfrastructureLevel" };
  if (!facilityType) return res.status(400).json({ error: "Invalid facilityType" });

  franchise.facilities ??= {
    medicalFacilityLevel: 2,
    trainingAcademyLevel: 2,
    analyticsSuiteLevel: 2,
    stadiumInfrastructureLevel: 2,
  };

  const currentLevel = franchise.facilities[facilityType] || 1;
  if (currentLevel >= 5) return res.status(400).json({ error: "Facility already at maximum Level 5" });

  const upgradeCostCr = 2.5 * currentLevel;
  if (franchise.purseRemainingCr < upgradeCostCr) {
    return res.status(400).json({ error: `Insufficient purse. Upgrade requires ₹${upgradeCostCr.toFixed(1)} Cr` });
  }

  franchise.purseRemainingCr = +(franchise.purseRemainingCr - upgradeCostCr).toFixed(2);
  franchise.facilities[facilityType] = currentLevel + 1;

  res.json({ franchise });
});

/** Ground Staff Pitch Preparation for Home Matches */
franchisesRouter.post("/:id/pitch/prepare", (req, res) => {
  if (!canMutateFranchise(req.params.id, req)) return res.status(403).json({ error: "This franchise is not your current employer." });
  const franchise = store.franchises[req.params.id];
  if (!franchise) return res.status(404).json({ error: "Franchise not found" });

  const { pitchCondition } = req.body as { pitchCondition?: "Batting" | "Balanced" | "Bowling" | "Spin-friendly" };
  if (!pitchCondition) return res.status(400).json({ error: "Invalid pitchCondition" });

  franchise.homePitchCondition = pitchCondition;
  if (franchise.staff?.groundStaff) {
    franchise.staff.groundStaff.pitchPreference = pitchCondition;
  }

  res.json({ franchise, message: `Home pitch condition set to ${pitchCondition} by Ground Curator.` });
});

/** Medical Rehab Room: Accelerate Injured Player Recovery */
franchisesRouter.post("/:id/medical/rehab", (req, res) => {
  if (!canMutateFranchise(req.params.id, req)) return res.status(403).json({ error: "This franchise is not your current employer." });
  const franchise = store.franchises[req.params.id];
  if (!franchise) return res.status(404).json({ error: "Franchise not found" });

  const { playerId } = req.body as { playerId?: string };
  const player = playerId ? store.players[playerId] : undefined;
  if (!player || player.franchiseId !== franchise.id) return res.status(400).json({ error: "Player not found in franchise squad" });

  if (player.injuryStatus === "Fit" || player.injuryWeeksRemaining <= 0) {
    return res.status(400).json({ error: "Player is currently fully fit" });
  }

  const medicalLevel = franchise.facilities?.medicalFacilityLevel ?? 2;
  const reductionWeeks = medicalLevel >= 4 ? 2 : 1;
  player.injuryWeeksRemaining = Math.max(0, player.injuryWeeksRemaining - reductionWeeks);
  if (player.injuryWeeksRemaining === 0) {
    player.injuryStatus = "Fit";
    player.injuryType = null;
  }

  res.json({ player: publicCareerPlayer(player), message: `Medical Rehab session complete. Injury reduced by ${reductionWeeks} week(s).` });
});

/** Staff Recruitment */
franchisesRouter.post("/:id/staff/hire", (req, res) => {
  if (!canMutateFranchise(req.params.id, req)) return res.status(403).json({ error: "This franchise is not your current employer." });
  const franchise = store.franchises[req.params.id];
  if (!franchise) return res.status(404).json({ error: "Franchise not found" });

  const { role, name } = req.body as { role?: "groundStaff" | "medicalHead" | "battingCoach" | "bowlingCoach"; name?: string };
  if (!role || !name) return res.status(400).json({ error: "Missing staff role or name" });

  franchise.staff ??= {
    groundStaff: { name: "Ramesh Kumar (Curator)", pitchPreference: "Balanced" },
    medicalHead: { name: "Dr. Patrick Farhart", rehabSpeedBoostPct: 40 },
    battingCoach: { name: "Vikram Rathour", formBoostPct: 20 },
    bowlingCoach: { name: "Bharat Arun", economyBoostPct: 15 },
  };

  if (role === "groundStaff") franchise.staff.groundStaff.name = name;
  if (role === "medicalHead") franchise.staff.medicalHead.name = name;
  if (role === "battingCoach") franchise.staff.battingCoach.name = name;
  if (role === "bowlingCoach") franchise.staff.bowlingCoach.name = name;

  res.json({ franchise });
});
