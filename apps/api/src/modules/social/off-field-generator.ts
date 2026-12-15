import type { TweetPost } from "@ifm/types";
import { store } from "../../store";
import { selectTweets } from "./pool-selector";
import teamArchetypes from "./team-archetypes.json";
import { enrichPostWithThread } from "./thread-builder";

// ---------------------------------------------------------------------------
// Off-Field & Personal Life Derived Generator
// Computes dynamic off-field tweets based on game state (form slumps,
// contract rumors, captain/coach dynamics, training ground leaks).
// ---------------------------------------------------------------------------

function seededRandom(seedStr: string) {
  let h = 0;
  for (let i = 0; i < seedStr.length; i++) {
    h = Math.imul(31, h) + seedStr.charCodeAt(i) | 0;
  }
  return function () {
    h = Math.imul(h ^ (h >>> 15), h | 1);
    h ^= h + Math.imul(h ^ (h >>> 7), h | 61);
    return ((h ^ (h >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateDerivedOffFieldTweets(matchDay?: number): TweetPost[] {
  const players = Object.values(store.players || {});
  const franchises = store.franchises || {};

  if (players.length === 0) return [];

  const completedMatchDays = Object.values(store.matches || {})
    .filter((m) => m.status === "completed" && m.matchDay !== undefined)
    .map((m) => m.matchDay as number);

  const hasActiveAuction = Object.values(store.auctions || {}).some((a) => a.status === "pending" || a.status === "completed");
  const isPreSeason = completedMatchDays.length === 0 && (matchDay === undefined || matchDay === 0);
  const currentMatchDay = isPreSeason ? undefined : (matchDay ?? Math.max(...completedMatchDays));
  const isAuctionPhase = hasActiveAuction || isPreSeason;
  const currentPhase = isAuctionPhase ? "auction" : "matchday";

  const seed = `offfield-m${currentMatchDay ?? 0}-s${(store as any).seasonNumber ?? 1}-${players.length}`;
  const rand = seededRandom(seed);

  // Pick a player deterministically (preferring players with low fitness, form slump, or high market value)
  const slumpPlayers = players.filter((p: any) => p.formDetails?.tier === "Deep Slump" || p.formDetails?.tier === "Cold");
  const targetPlayer = slumpPlayers.length > 0 && rand() < 0.6
    ? slumpPlayers[Math.floor(rand() * slumpPlayers.length)]
    : players[Math.floor(rand() * players.length)];

  const team = targetPlayer.franchiseId ? franchises[targetPlayer.franchiseId] : null;
  const teamName = team ? team.name : "their franchise";
  const teamShort = team ? team.shortName : "TEAM";

  const context: Record<string, string> = {
    playerName: targetPlayer.name,
    teamName,
    role: targetPlayer.role,
    playerRole: targetPlayer.role,
    priceCr: String(targetPlayer.market?.marketValueCr || targetPlayer.acquisitionPriceCr || "8"),
    matchDay: currentMatchDay !== undefined ? String(currentMatchDay) : "",
    phase: currentPhase,
  };

  const offFieldEvents = ["off_field_drama", "off_field_scandal", "off_field_troll", "off_field_rumor"];
  const selectedEvent = offFieldEvents[Math.floor(rand() * offFieldEvents.length)];

  const poolTweets = selectTweets({
    event: selectedEvent,
    count: 1,
    seed: `offfield-tweet-${targetPlayer.id}-${currentMatchDay ?? 0}-${Date.now()}-${Math.floor(rand() * 10000)}`,
    context,
    usedIds: store.usedSocialTemplateIds,
  });

  if (poolTweets.length === 0) return [];

  const rawPost = poolTweets[0];
  const archetypeData = teamShort && (teamArchetypes.archetypes as any)[teamShort]
    ? (teamArchetypes.archetypes as any)[teamShort]
    : null;

  const basePost: TweetPost = {
    ...rawPost,
    category: "off_field", // Explicitly tag as off_field category for UI category filtering
    avatarBg: rawPost.avatarBg.startsWith("#") ? rawPost.avatarBg : "#8B5CF6",
    teamId: teamShort,
    archetype: archetypeData?.archetype,
    matchDay: currentMatchDay,
    phase: currentPhase as any,
    contextData: {
      playerId: targetPlayer.id,
      playerName: targetPlayer.name,
      teamName,
    },
  };

  const enriched = enrichPostWithThread(
    basePost,
    { teamName, playerName: targetPlayer.name, priceCr: context.priceCr, phase: currentPhase },
    true,
    rand
  );
  return [enriched];
}
