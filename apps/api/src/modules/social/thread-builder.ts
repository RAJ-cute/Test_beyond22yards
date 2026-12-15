import type { TweetPost, TweetReply } from "@ifm/types";

// ---------------------------------------------------------------------------
// Thread Builder — Generates multi-reply fan/pundit reaction threads
// for 25-30% of generated social media posts.
// ---------------------------------------------------------------------------

const REPLY_HANDLES = {
  hyperfan: [
    { name: "Cricket Lover 🇮🇳", handle: "@cricket_fanatic", avatarBg: "#2563EB", avatarText: "CF" },
    { name: "SuperFan Raj", handle: "@raj_ipl_crazy", avatarBg: "#D97706", avatarText: "SR" },
    { name: "Matchday Vibes", handle: "@matchday_vibes", avatarBg: "#DC2626", avatarText: "MV" },
  ],
  doomer: [
    { name: "Cynical Fan", handle: "@realistic_cricket", avatarBg: "#52525B", avatarText: "CF" },
    { name: "No Hope FC", handle: "@no_hope_ipl", avatarBg: "#334155", avatarText: "NH" },
    { name: "Mid Table Tears", handle: "@midtable_tears", avatarBg: "#44403C", avatarText: "MT" },
  ],
  shitposter: [
    { name: "Cricket Meme God", handle: "@cricket_memes_daily", avatarBg: "#7C3AED", avatarText: "MG" },
    { name: "T20 Shitposter", handle: "@t20_troll_master", avatarBg: "#059669", avatarText: "TM" },
    { name: "Cricket Out Of Context", handle: "@cricket_ooc", avatarBg: "#DB2777", avatarText: "OC" },
  ],
  stat_bro: [
    { name: "T20 Analytics Hub", handle: "@t20_stat_guru", avatarBg: "#4F46E5", avatarText: "SG" },
    { name: "Control % Bot", handle: "@control_metric", avatarBg: "#0E7490", avatarText: "CM" },
    { name: "WagonWheel Stats", handle: "@wagon_wheel_data", avatarBg: "#0F766E", avatarText: "WD" },
  ]
};

interface ThreadContext {
  teamName?: string;
  opponent?: string;
  playerName?: string;
  priceCr?: string;
  runs?: string;
  wickets?: string;
  archetype?: string;
  phase?: string;
}

export function buildThreadReplies(
  mainPost: TweetPost,
  context: ThreadContext = {},
  rand: () => number = Math.random
): TweetReply[] {
  const mainPersona = mainPost.persona || "hyperfan";
  const replies: TweetReply[] = [];
  const team = mainPost.contextData?.teamName || context.teamName || "Team";
  const player = mainPost.contextData?.playerName || context.playerName || "this player";
  const opp = context.opponent || "opponent";
  const price = context.priceCr && context.priceCr !== "0" ? `₹${context.priceCr} Cr` : "big money";
  const phase =
    mainPost.phase || context.phase || ((mainPost as any).event?.startsWith("auction_") ? "auction" : "matchday");

  // Pick 2-3 counter personas
  const personaPool: Array<"hyperfan" | "doomer" | "shitposter" | "stat_bro"> = [
    "hyperfan",
    "doomer",
    "shitposter",
    "stat_bro",
  ].filter((p) => p !== mainPersona) as any;

  // Shuffle pool using PRNG
  const selectedPersonas = personaPool
    .map((p) => ({ p, sortKey: rand() }))
    .sort((a, b) => a.sortKey - b.sortKey)
    .map((x) => x.p)
    .slice(0, 2);

  const isUnsold =
    (mainPost as any).event === "auction_unsold" ||
    context.priceCr === "0" ||
    (mainPost.content || "").toLowerCase().includes("unsold");

  // First reply: Counter argument / Reaction
  const firstPersona = selectedPersonas[0];
  const firstAuthor = REPLY_HANDLES[firstPersona][Math.floor(rand() * REPLY_HANDLES[firstPersona].length)];

  let text1 = "";
  if (phase === "auction") {
    if (isUnsold) {
      if (firstPersona === "doomer") {
        text1 = `Unsold at base price? His T20 career at the top level might genuinely be over.`;
      } else if (firstPersona === "stat_bro") {
        text1 = `Base price set too high relative to his recent T20 strike rate metrics. Market spoke clearly.`;
      } else if (firstPersona === "shitposter") {
        text1 = `Bro really thought someone was gonna open their purse for him in 2025 💀💀`;
      } else {
        text1 = `Unbelievable that no franchise picked up ${player}! Massive steal missed by everyone.`;
      }
    } else {
      if (firstPersona === "doomer") {
        text1 = `Overpaid big time for ${player}. Our remaining purse balance is severely compromised now.`;
      } else if (firstPersona === "stat_bro") {
        text1 = `${player} at ${price} represents a high-risk allocation based on underlying role replacement value.`;
      } else if (firstPersona === "shitposter") {
        text1 = `The bidding paddle was moving faster than his T20 strike rate 💀💀 management cooking as usual`;
      } else {
        text1 = `WHAT A SIGNING! ${team} secured the exact marquee addition we needed! 🔥🔥`;
      }
    }
  } else {
    if (firstPersona === "doomer") {
      text1 = `Don't get too excited. Remember what happened last season against ${opp}? We collapse when pressure hits.`;
    } else if (firstPersona === "stat_bro") {
      text1 = `Expected Run Rate in overs 16-20 was 11.4 RPO. ${player}'s false shot percentage was actually 28% today. Context matters.`;
    } else if (firstPersona === "shitposter") {
      text1 = `Bro thinks ${team} is winning the trophy after 1 game 💀💀 scriptwriters cooking as usual`;
    } else {
      text1 = `ABSOLUTE CINEMA! ${team} is cooking this year. Everyone stay calm!! 🔥🔥`;
    }
  }

  replies.push({
    id: `${mainPost.id}-r1`,
    authorName: firstAuthor.name,
    authorHandle: firstAuthor.handle,
    avatarBg: firstAuthor.avatarBg,
    avatarText: firstAuthor.avatarText,
    verified: rand() > 0.7,
    timestamp: "12m ago",
    content: text1,
    likes: Math.floor(rand() * 45) + 5,
    persona: firstPersona,
  });

  // Second reply: Escalation / Meme
  const secondPersona = selectedPersonas[1];
  const secondAuthor = REPLY_HANDLES[secondPersona][Math.floor(rand() * REPLY_HANDLES[secondPersona].length)];

  let text2 = "";
  if (phase === "auction") {
    if (isUnsold) {
      if (secondPersona === "stat_bro") {
        text2 = `Dynamic role valuation has moved sharply away from anchor batters. Data is clear.`;
      } else if (secondPersona === "shitposter") {
        text2 = `Ratio + unsold FC strikes again 🤡`;
      } else if (secondPersona === "doomer") {
        text2 = `Ageing star with zero T20 demand, writing was on the wall.`;
      } else {
        text2 = `He will definitely get picked up as an injury replacement mid-season!`;
      }
    } else {
      if (secondPersona === "stat_bro") {
        text2 = `Historical auction data shows high-priced buys only outperform expectation 38% of the time.`;
      } else if (secondPersona === "shitposter") {
        text2 = `Ratio + ${player} is carrying this entire franchise budget single handedly 🤡`;
      } else if (secondPersona === "doomer") {
        text2 = `Management will still bench him after spending all that purse, just wait and watch.`;
      } else {
        text2 = `Ignore the noise, we are building a championship squad here! 🏆`;
      }
    }
  } else {
    if (secondPersona === "stat_bro") {
      text2 = `Actually, over the last 3 seasons at this venue, teams chasing >180 have an 82% win rate. Data speaks louder than vibes.`;
    } else if (secondPersona === "shitposter") {
      text2 = `Ratio + ${player} owns your entire franchise fraud admin 🤡`;
    } else if (secondPersona === "doomer") {
      text2 = `Management will still drop him next match for no reason, just wait and watch.`;
    } else {
      text2 = `Speak for yourself, we are going all the way to the final! 🏆`;
    }
  }

  replies.push({
    id: `${mainPost.id}-r2`,
    authorName: secondAuthor.name,
    authorHandle: secondAuthor.handle,
    avatarBg: secondAuthor.avatarBg,
    avatarText: secondAuthor.avatarText,
    verified: rand() > 0.8,
    timestamp: "8m ago",
    content: text2,
    likes: Math.floor(rand() * 85) + 12,
    persona: secondPersona,
  });

  return replies;
}

export function enrichPostWithThread(
  post: TweetPost,
  context: ThreadContext = {},
  forceThread = false,
  rand: () => number = Math.random
): TweetPost {
  const shouldThread = forceThread || rand() < 0.30;
  if (!shouldThread) return post;

  const replies = buildThreadReplies(post, context, rand);
  return {
    ...post,
    replies: post.replies + replies.length,
    threadReplies: replies
  };
}
