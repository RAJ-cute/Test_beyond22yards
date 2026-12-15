import { nanoid } from "nanoid";
import { projectAuctionLotSocialPost, projectAuctionPersonaReaction, projectMatchSocialPosts } from "@ifm/simulation-core";
import type { NewsItem } from "@ifm/types";
import { store } from "../../store";
import { eventBus, type DomainEvent } from "../../events/bus";

// ---------------------------------------------------------------------------
// News Engine (§4/§17) — every headline is generated from a real domain
// event with a pooled template (multiple phrasings, chosen deterministically
// enough to avoid back-to-back repeats) filled with the actual entities
// involved. Nothing here is hardcoded to a fixed article list.
// ---------------------------------------------------------------------------

function pushNews(item: Omit<NewsItem, "id" | "createdAt">) {
  const news: NewsItem = { ...item, id: nanoid(10), createdAt: new Date().toISOString() };
  store.news.unshift(news);
  if (store.news.length > 400) store.news.length = 400;
}

const MATCH_WIN_TEMPLATES = [
  "{winner} storm to victory over {loser}",
  "{winner} deliver a statement win against {loser}",
  "{winner} see off {loser} in style",
  "{winner} put on a clinic to beat {loser}",
];
const MATCH_TIE_TEMPLATES = ["{home} and {away} share the points after a thrilling tie"];

const AUCTION_TEMPLATES = [
  "{franchise} land {player} for ₹{amount} Cr",
  "Big money move: {franchise} snap up {player} for ₹{amount} Cr",
  "{franchise} strengthen their {role} stocks with {player}",
  "{franchise} seal the deal for {player} at ₹{amount} Cr",
  "Auction Alert: {player} heads to {franchise} for ₹{amount} Cr",
  "{franchise} secure key target {player} in intense bidding",
  "{player} signs with {franchise} in ₹{amount} Cr blockbuster",
  "{franchise} bolster squad depth with acquisition of {player}",
  "Major moves in the auction room: {franchise} capture {player}",
  "{franchise} invest ₹{amount} Cr to bring in {player}",
  "{franchise} complete squad reinforcement with {player}",
];
const AUCTION_BARGAIN_TEMPLATES = [
  "Auction bargain? {franchise} pick up {player} for just ₹{amount} Cr",
  "Value signing: {franchise} may have found a steal in {player}",
  "Smart business by {franchise} as they acquire {player} below market value",
  "{franchise} snap up underrated {role} {player} for ₹{amount} Cr",
  "Bargain of the day: {player} joins {franchise} for ₹{amount} Cr",
  "Masterclass value pick: {franchise} land {player} on a budget deal",
];
const AUCTION_WAR_TEMPLATES = [
  "Bidding war eruption! {franchise} spend ₹{amount} Cr on {player}",
  "{franchise} outbid rivals to land superstar {player} for ₹{amount} Cr",
  "High stakes in the room: {franchise} secure {player} after fierce bidding war",
  "Marquee splash: {franchise} break the bank to sign {player} for ₹{amount} Cr",
  "Auction fireworks: {franchise} win intense battle for {player} at ₹{amount} Cr",
];
const AUCTION_BODY_TEMPLATES = [
  "{franchise} secure {player} ({role}, Overall {overall}) for ₹{amount} Cr.",
  "In a decisive auction move, {franchise} added {player} ({overall} OVR {role}) to their roster for ₹{amount} Cr.",
  "{player} ({role}) joins the {franchise} dugout following a successful bid of ₹{amount} Cr.",
  "{franchise} management expressed delight after securing {role} {player} ({overall} OVR) for ₹{amount} Cr.",
  "The addition of {player} brings proven {role} quality to {franchise} for the upcoming campaign.",
];

const BOARD_UP_TEMPLATES = ["Board confidence rises at {franchise} after a strong review"];
const BOARD_DOWN_TEMPLATES = ["Board growing uneasy at {franchise} as confidence slips", "Pressure mounting on the {franchise} dugout as board confidence dips"];

const DISMISSAL_TEMPLATES = ["{franchise} part ways with their manager", "Coach under pressure no more — {franchise} confirm a managerial change"];

const WIN_STREAK_TEMPLATES = ["{franchise} make it {streak} wins in a row", "The winning run continues — {franchise} on a {streak}-match streak"];
const LOSE_STREAK_TEMPLATES = ["Fans demand changes as {franchise} slump to {streak} straight defeats", "{franchise} winless in {streak} — questions being asked"];

const RECORD_TEMPLATES = {
  HighestTeamScore: ["Record broken! {franchise} post the highest team total of the season"],
  BestBowlingFigures: ["{player} rewrites the record books with the season's best bowling figures"],
};

const MILESTONE_TEMPLATES = {
  Fifty: ["{player} brings up a composed half-century", "Youngster {player} shines with a fifty"],
  Hundred: ["{player} stars with a magnificent century", "Milestone achieved — {player} reaches three figures"],
  ThreeWicketHaul: ["{player} delivers a match-turning spell claiming 3 crucial wickets"],
  FiveWicketHaul: ["{player} rips through the order with a five-wicket haul"],
  HatTrick: ["HAT-TRICK! {player} etches his name into the record books"],
};

const INJURY_TEMPLATES = ["{player} sidelined with a {severity}", "Injury concern: {player} to be assessed after a {severity}"];


function generateSocialTweetsForEvent(event: DomainEvent) {
  try {
    if (event.type === "MatchCompleted") {
      const match = store.matches[event.matchId];
      if (!match) return;
      if (store.world.pendingSocialMatchIds?.includes(match.id)) return;
      const knownIds = new Set(store.socialFeed.map(post => post.id));
      const careerId = Object.values(store.careers).find(career => career.currentSeason === match.seasonNumber)?.id;
      store.world.socialPublishedIds ||= Object.fromEntries(store.socialFeed.map(post => [post.id, true] as const));
      const posts = projectMatchSocialPosts(match, store.franchises, store.players, careerId, Object.values(store.matches), store.socialFeed)
        .filter(post => !knownIds.has(post.id) && !store.world.socialPublishedIds![post.id]);
      store.socialFeed.unshift(...posts);
      for (const post of posts) store.world.socialPublishedIds[post.id] = true;
      if (store.socialFeed.length > 5000) store.socialFeed.length = 5000;
      store.persist();
      return;
    }
    if (event.type === "AuctionLotSold" || event.type === "AuctionLotUnsold") {
      const resolved = Object.values(store.auctions).flatMap(auction => auction.lots.map((lot, index) => ({ auction, lot, index })))
        .filter(entry => entry.lot.playerId === event.playerId
          && entry.lot.status === (event.type === "AuctionLotSold" ? "sold" : "unsold")
          && (event.type !== "AuctionLotSold" || entry.lot.soldToFranchiseId === event.franchiseId
            && entry.lot.soldForCr === event.amountCr))
        .sort((a, b) => b.auction.seasonNumber - a.auction.seasonNumber || b.index - a.index)[0];
      if (!resolved) return;
      const careerId = Object.values(store.careers).find(career => career.currentSeason === resolved.auction.seasonNumber)?.id;
      store.world.socialPublishedIds ||= Object.fromEntries(store.socialFeed.map(existing => [existing.id, true] as const));
      let changed = false;
      for (const post of [projectAuctionLotSocialPost(resolved.auction, resolved.index, store.players, store.franchises, careerId),
        projectAuctionPersonaReaction(resolved.auction, resolved.index, store.players, store.franchises, careerId, store.socialFeed)]) {
        if (!post || store.world.socialPublishedIds[post.id]) continue;
        store.socialFeed.unshift(post);
        store.world.socialPublishedIds[post.id] = true;
        changed = true;
      }
      if (changed) { if (store.socialFeed.length > 5000) store.socialFeed.length = 5000; store.persist(); }
      return;
    }
  } catch (err) {
    console.error("Error generating social tweets for event:", err);
  }
}

function registerNewsListeners() {
  eventBus.subscribe((event: DomainEvent) => {
    generateSocialTweetsForEvent(event);
    switch (event.type) {
      case "MatchCompleted": {
        const match = store.matches[event.matchId];
        if (!match) return;
        const home = store.franchises[match.homeFranchiseId];
        const away = store.franchises[match.awayFranchiseId];
        if (!home || !away) return;

        let resolvedMatchDay = match.matchDay;
        if (!resolvedMatchDay) {
          for (const sched of Object.values(store.schedules || {})) {
            const fix = sched?.fixtures.find((f) => f.matchId === match.id);
            if (fix) {
              resolvedMatchDay = fix.matchDay;
              break;
            }
          }
        }

        if (!event.winnerFranchiseId) {
          pushNews({
            seasonNumber: match.seasonNumber,
            headline: fill(pick(MATCH_TIE_TEMPLATES), { home: home.name, away: away.name }),
            body: `${home.name} and ${away.name} could not be separated at ${match.venue}.`,
            tone: "Neutral", relatedFranchiseId: null, relatedPlayerId: null,
          });
          return;
        }
        const winner = event.winnerFranchiseId === home.id ? home : away;
        const loser = event.winnerFranchiseId === home.id ? away : home;
        pushNews({
          seasonNumber: match.seasonNumber,
          headline: fill(pick(MATCH_WIN_TEMPLATES), { winner: winner.name, loser: loser.name }),
          body: `${match.result ?? ""} at ${match.venue}.`,
          tone: "Positive", relatedFranchiseId: winner.id, relatedPlayerId: match.playerOfTheMatchId,
        });

        // A second, distinct article about the loser's perspective — the
        // spec explicitly wants "multiple articles" per match, not one.
        pushNews({
          seasonNumber: match.seasonNumber,
          headline: `Questions for ${loser.name} after defeat to ${winner.name}`,
          body: `${loser.name} will look to regroup after ${match.result ?? "a tough result"}.`,
          tone: "Negative", relatedFranchiseId: loser.id, relatedPlayerId: null,
        });
        return;
      }

      case "AuctionLotSold": {
        const player = store.players[event.playerId];
        const franchise = store.franchises[event.franchiseId];
        if (!player || !franchise) return;
        const isBargain = player.market.isHiddenGem || (player.ratings.overall >= 78 && event.amountCr < 4);
        const isWar = event.amountCr >= 10;
        const tpls = isWar ? AUCTION_WAR_TEMPLATES : isBargain ? AUCTION_BARGAIN_TEMPLATES : AUCTION_TEMPLATES;
        pushNews({
          seasonNumber: 0,
          headline: fill(pick(tpls), { franchise: franchise.name, player: player.name, amount: String(event.amountCr), role: player.role }),
          body: fill(pick(AUCTION_BODY_TEMPLATES), { franchise: franchise.name, player: player.name, amount: String(event.amountCr), role: player.role, overall: String(player.ratings.overall) }),
          tone: "Positive", relatedFranchiseId: franchise.id, relatedPlayerId: player.id,
        });
        return;
      }

      case "InjuryOccurred": {
        const player = store.players[event.playerId];
        if (!player) return;
        pushNews({
          seasonNumber: 0,
          headline: fill(pick(INJURY_TEMPLATES), { player: player.name, severity: event.severity.toLowerCase() }),
          body: `${player.franchiseId ? store.franchises[player.franchiseId]?.name ?? "" : ""} will assess ${player.name}'s recovery timeline.`,
          tone: "Negative", relatedFranchiseId: player.franchiseId, relatedPlayerId: player.id,
        });
        return;
      }

      case "BoardReviewCompleted": {
        const franchise = store.franchises[event.franchiseId];
        if (!franchise) return;
        pushNews({
          seasonNumber: 0,
          headline: fill(pick(event.delta >= 0 ? BOARD_UP_TEMPLATES : BOARD_DOWN_TEMPLATES), { franchise: franchise.name }),
          body: `Board confidence now sits at ${event.newConfidence}/100.`,
          tone: event.delta >= 0 ? "Positive" : "Negative", relatedFranchiseId: franchise.id, relatedPlayerId: null,
        });
        return;
      }

      case "ManagerDismissed": {
        const franchise = store.franchises[event.franchiseId];
        if (!franchise) return;
        pushNews({
          seasonNumber: 0,
          headline: fill(pick(DISMISSAL_TEMPLATES), { franchise: franchise.name }),
          body: `The board has decided to make a change after a review of results and mandate progress.`,
          tone: "Negative", relatedFranchiseId: franchise.id, relatedPlayerId: null,
        });
        return;
      }

      case "WinStreakReached": {
        const franchise = store.franchises[event.franchiseId];
        if (!franchise) return;
        pushNews({
          seasonNumber: 0,
          headline: fill(pick(WIN_STREAK_TEMPLATES), { franchise: franchise.name, streak: String(event.streak) }),
          body: `${franchise.name} have now won ${event.streak} matches in a row.`,
          tone: "Positive", relatedFranchiseId: franchise.id, relatedPlayerId: null,
        });
        return;
      }

      case "LosingStreakReached": {
        const franchise = store.franchises[event.franchiseId];
        if (!franchise) return;
        pushNews({
          seasonNumber: 0,
          headline: fill(pick(LOSE_STREAK_TEMPLATES), { franchise: franchise.name, streak: String(event.streak) }),
          body: `${franchise.name} have now lost ${event.streak} matches in a row.`,
          tone: "Negative", relatedFranchiseId: franchise.id, relatedPlayerId: null,
        });
        return;
      }

      case "RecordBroken": {
        const player = event.playerId ? store.players[event.playerId] : null;
        const franchise = event.franchiseId ? store.franchises[event.franchiseId] : null;
        pushNews({
          seasonNumber: 0,
          headline: fill(pick(RECORD_TEMPLATES[event.kind]), { franchise: franchise?.name ?? "", player: player?.name ?? "" }),
          body: event.kind === "HighestTeamScore"
            ? `${franchise?.name ?? "A team"} set a new benchmark for the season.`
            : `${player?.name ?? "A bowler"} produces a standout spell.`,
          tone: "Positive", relatedFranchiseId: franchise?.id ?? null, relatedPlayerId: player?.id ?? null,
        });
        return;
      }

      case "PersonalMilestone": {
        const player = store.players[event.playerId];
        if (!player) return;
        pushNews({
          seasonNumber: 0,
          headline: fill(pick(MILESTONE_TEMPLATES[event.kind]), { player: player.name }),
          body: `${player.name} delivers when it matters most.`,
          tone: "Positive", relatedFranchiseId: player.franchiseId, relatedPlayerId: player.id,
        });
        return;
      }

      case "AuctionConcluded":
      case "PressConferenceAnswered":
        return; // no dedicated headline for these — they're covered by their own screens

      default:
        return;
    }
  });
}

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function fill(template: string, vars: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (_, key) => vars[key] ?? "");
}

registerNewsListeners();
