import { Router } from "express";
import { getCareerJourneyStats, getCareerJourneyStatsByTeam, getCumulativeIPLStats, publicCareerPlayer, rebuildPlayerSeasonStats } from "@ifm/simulation-core";
import { store } from "../../store";

export const playersRouter = Router();

playersRouter.get("/", (req, res) => {
  const { role, franchiseId, search, freeAgent, seasonNumber } = req.query as Record<string, string | undefined>;
  const requestedSeason = Number(seasonNumber);
  const careerId = req.header("x-career-id");
  const career = careerId ? store.careers[careerId] : undefined;
  if (Number.isInteger(requestedSeason) && requestedSeason > 0 && career?.currentSeason === requestedSeason) {
    const schedule = store.schedules[`${careerId}:${requestedSeason}`];
    if (schedule) rebuildPlayerSeasonStats(store.players, store.matches, schedule);
    const archives = store.careerWorlds[careerId!]?.archives;
    for (const player of Object.values(store.players)) player.careerStats = getCumulativeIPLStats(player, archives);
  }
  let list = store.playerList().filter((p) => !p.retirementStatus || p.retirementStatus === "active");

  if (role) list = list.filter((p) => p.role === role);
  if (franchiseId) {
    const franchise = store.franchises[franchiseId];
    if (franchise && franchise.squadPlayerIds && franchise.squadPlayerIds.length > 0) {
      const squadSet = new Set(franchise.squadPlayerIds);
      list = list.filter((p) => squadSet.has(p.id));
    } else {
      list = list.filter((p) => p.franchiseId === franchiseId || (!p.franchiseId && p.preAuctionFranchiseId === franchiseId));
    }
  }
  if (freeAgent === "true") list = list.filter((p) => p.franchiseId === null);
  if (search) {
    const q = search.toLowerCase();
    list = list.filter((p) => p.name.toLowerCase().includes(q));
  }

  list = [...list].sort((a, b) => b.ratings.overall - a.ratings.overall);
  // Auction final sets can create and sell domestic prospects immediately.
  // A cached player list would omit them from the post-auction squad reveal.
  res.setHeader("Cache-Control", "no-store");
  res.json({ players: list.map(publicCareerPlayer), total: list.length });
});

playersRouter.get("/:id", (req, res) => {
  const player = store.players[req.params.id];
  if (!player) return res.status(404).json({ error: "Player not found" });
  const careerId = req.header("x-career-id");
  if (careerId && store.careers[careerId]) {
    const archives = store.careerWorlds[careerId]?.archives;
    player.careerStats = getCumulativeIPLStats(player, archives);
    player.careerModeStats = getCareerJourneyStats(player, archives);
    player.careerJourneyTeams = getCareerJourneyStatsByTeam(player, archives).map(entry => {
      const franchise = store.franchises[entry.franchiseId];
      return {
        ...entry,
        franchiseName: franchise?.name ?? entry.franchiseId,
        franchiseShortName: franchise?.shortName ?? franchise?.name ?? entry.franchiseId,
        primaryColor: franchise?.primaryColor ?? "#14142B",
        secondaryColor: franchise?.secondaryColor ?? "#FFFFFF",
      };
    });
  }
  res.setHeader("Cache-Control", "private, max-age=30, stale-while-revalidate=120");
  res.json({ player: publicCareerPlayer(player) });
});
