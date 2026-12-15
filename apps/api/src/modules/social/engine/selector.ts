import type { TweetPost } from "@ifm/types";
import poolData from "../../../data/social/pool.json";
import personasData from "../../../data/social/personas.json";
import teamArchetypesData from "../team-archetypes.json";
import { buildThreadReplies } from "../thread-builder";
import type { PoolTemplate, PersonaMeta } from "./types";
import { seededRandom } from "./random";
import { fillPlaceholders } from "./placeholders";
import { isValidForContext, matchesTeamContext, FRANCHISE_LORE_DICT } from "./guards";

export const templates = poolData as PoolTemplate[];
export const personasMap = new Map<string, PersonaMeta>(
  (personasData as PersonaMeta[]).map((p) => [p.id, p])
);
export const archetypeRegistry = teamArchetypesData.archetypes as Record<string, any>;

export interface TeamSlangInfo {
  shortName: string;
  color: string;
  emoji: string;
  hyperfanNames: string[];
  hyperfanHandles: string[];
  doomerNames: string[];
  doomerHandles: string[];
  shitposterNames: string[];
  shitposterHandles: string[];
}

export const TEAM_SLANG_REGISTRY: Record<string, TeamSlangInfo> = {
  "Chennai Super Kings": {
    shortName: "CSK",
    color: "#FDB913",
    emoji: "🦁",
    hyperfanNames: ["CSK Yellove Army 🦁", "WhistlePodu Believer 📣", "Chennai SuperFan 💛", "Anbuden Loyalist 🦁"],
    hyperfanHandles: ["@CSK_WhistlePodu", "@Yellove_CSK", "@Anbuden_SuperFan", "@CSK_Hype24x7"],
    doomerNames: ["CSK Sufferer 😭", "CSK Fraud Watch 🤡", "Post-Dhoni Era Anxiety 💀"],
    doomerHandles: ["@CSK_FraudWatch", "@CSK_DepressedFan", "@Anbuden_Doomer"],
    shitposterNames: ["CSK Out Of Context 💀", "WhistlePodu Memes 🎭", "CSK Brainrot HQ 🗿"],
    shitposterHandles: ["@CSK_OOC", "@CSK_MemeMinistry", "@Whistle_Shitpost"],
  },
  "Royal Challengers Bengaluru": {
    shortName: "RCB",
    color: "#C8102E",
    emoji: "🔴",
    hyperfanNames: ["RCB PlayBold Brigade 🔴", "ESCN Army 👑", "Chinnaswamy Loyalist 🦁", "RCB Believer 🌟"],
    hyperfanHandles: ["@EeSalaCupNamde_RCB", "@PlayBold_RCB", "@Chinnaswamy_Red", "@RCB_Hype24x7"],
    doomerNames: ["RCB NRR Calculator Watch 💀", "RCB Depression Club 😭", "PlayBold Pain Era 📉"],
    doomerHandles: ["@RCB_CalculatorWatch", "@RCB_Depression_HQ", "@PlayBold_Pain"],
    shitposterNames: ["RCB Out Of Context 🤡", "Chinnaswamy Meme Page 🎭", "RCB Brainrot HQ 💀"],
    shitposterHandles: ["@RCB_OOC", "@RCB_MemePage", "@ESCN_Shitpost"],
  },
  "Mumbai Indians": {
    shortName: "MI",
    color: "#004BA0",
    emoji: "💙",
    hyperfanNames: ["MI Paltan 💙", "5-Time Champions Fan 🏆", "Wankhede Roar 💙", "MI Loyalist ⚡"],
    hyperfanHandles: ["@MI_Paltan", "@Wankhede_Blue", "@MI_Champions", "@MI_Hype24x7"],
    doomerNames: ["MI Meltdown Watch 🤡", "MI Trophy Drought Anxiety 💀", "Paltan Pain Club 😭"],
    doomerHandles: ["@MI_Meltdown", "@Paltan_Doomer", "@MI_DepressedFan"],
    shitposterNames: ["MI Out Of Context 🗿", "Wankhede Memes 🎭", "MI Brainrot HQ 💀"],
    shitposterHandles: ["@MI_OOC", "@MI_MemeMinistry", "@Paltan_Shitpost"],
  },
  "Kolkata Knight Riders": {
    shortName: "KKR",
    color: "#3A225D",
    emoji: "💜",
    hyperfanNames: ["KKR Korbo Lorbo Army 💜", "Eden Gardens Roar 🏟️", "Purple & Gold Loyalist 🏆", "KKR Believer ⚡"],
    hyperfanHandles: ["@KKR_KorboLorbo", "@EdenGardens_Purple", "@KKR_Champions", "@KKR_Hype24x7"],
    doomerNames: ["KKR Collapse Watch 😭", "Eden Gardens Pain Era 💀", "Korbo Lorbo Disappointment 🤡"],
    doomerHandles: ["@KKR_Collapse", "@KKR_Depression", "@Korbo_Doomer"],
    shitposterNames: ["KKR Out Of Context 🎭", "Eden Meme Brigade 🗿", "KKR Brainrot 💀"],
    shitposterHandles: ["@KKR_OOC", "@Eden_MemePage", "@KKR_Shitpost"],
  },
  "Rajasthan Royals": {
    shortName: "RR",
    color: "#EA1A85",
    emoji: "💖",
    hyperfanNames: ["RR Halla Bol Army 💖", "Pink City Royals 👑", "RR Believer 💖", "Royals Loyalist ⚡"],
    hyperfanHandles: ["@HallaBol_RR", "@PinkCity_Royals", "@RR_Champions", "@RR_Hype24x7"],
    doomerNames: ["RR Choke Watch 😭", "Pink Army Heartbreak 💔", "Halla Bol Pain Era 💀"],
    doomerHandles: ["@RR_ChokeWatch", "@PinkArmy_Pain", "@HallaBol_Doomer"],
    shitposterNames: ["RR Admin Fan Club 🗿", "Royals Out Of Context 🎭", "RR Brainrot HQ 💀"],
    shitposterHandles: ["@RR_AdminFan", "@RR_OOC", "@HallaBol_Shitpost"],
  },
  "Sunrisers Hyderabad": {
    shortName: "SRH",
    color: "#F26522",
    emoji: "🧡",
    hyperfanNames: ["SRH Orange Army 🧡", "Uppal Fortress Roar 🏟️", "SRH Fire Brigade 🔥", "Risers Loyalist ⚡"],
    hyperfanHandles: ["@OrangeArmy_SRH", "@Uppal_Fire", "@SRH_Champions", "@SRH_Hype24x7"],
    doomerNames: ["SRH Middle-Order Meltdown 😭", "Orange Army Pain 💀", "Uppal Silence Watch 🤡"],
    doomerHandles: ["@SRH_Meltdown", "@OrangeArmy_Pain", "@Uppal_Doomer"],
    shitposterNames: ["SRH Out Of Context 🗿", "Uppal Meme Ministry 🎭", "SRH Brainrot 💀"],
    shitposterHandles: ["@SRH_OOC", "@SRH_MemePage", "@Orange_Shitpost"],
  },
  "Delhi Capitals": {
    shortName: "DC",
    color: "#004B8D",
    emoji: "💙",
    hyperfanNames: ["DC Roar Macha 💙", "Delhi Capitals Brigade 🏛️", "DC Believer ⚡", "Capitals Loyalist 🌟"],
    hyperfanHandles: ["@RoarMacha_DC", "@DC_Capitals", "@Kotla_Blue", "@DC_Hype24x7"],
    doomerNames: ["DC Trophy-less Tears 😭", "DC Season Meltdown 💀", "Roar Macha Pain Era 🤡"],
    doomerHandles: ["@DC_Depression", "@DC_MeltdownWatch", "@RoarMacha_Doomer"],
    shitposterNames: ["DC Out Of Context 🎭", "Kotla Meme Army 🗿", "DC Brainrot 💀"],
    shitposterHandles: ["@DC_OOC", "@Kotla_Memes", "@DC_Shitpost"],
  },
  "Punjab Kings": {
    shortName: "PBKS",
    color: "#DD1F2D",
    emoji: "🔴",
    hyperfanNames: ["Sadda Punjab Kings 🔴", "PBKS Sher Brigade 🦁", "Mohali Magic Fan 🔴", "PBKS Loyalist ⚡"],
    hyperfanHandles: ["@SaddaPunjab_PBKS", "@PBKS_Sher", "@Mohali_RedRoar", "@PBKS_Hype24x7"],
    doomerNames: ["PBKS Heartbreak Club 💔", "PBKS 6th Place Specialist 💀", "Sadda Punjab Tears 😭"],
    doomerHandles: ["@PBKS_TearSupply", "@PBKS_Heartbreak", "@SaddaPunjab_Doomer"],
    shitposterNames: ["PBKS Out Of Context 🤡", "Mohali Meme Chaos 🎭", "PBKS Brainrot 💀"],
    shitposterHandles: ["@PBKS_OOC", "@PBKS_Chaos_OOC", "@Sadda_Shitpost"],
  },
  "Lucknow Super Giants": {
    shortName: "LSG",
    color: "#0057B8",
    emoji: "🩵",
    hyperfanNames: ["Nawabs of LSG 🩵", "LSG Super Giants Fan 🏙️", "Ekana Fortress Army 🩵", "LSG Loyalist ⚡"],
    hyperfanHandles: ["@LSG_Nawabs", "@LSG_SuperGiants", "@Ekana_BlueRoar", "@LSG_Hype24x7"],
    doomerNames: ["LSG Disappointment 🤡", "Ekana Low Score Suffering 💀", "Nawab Pain Era 📉"],
    doomerHandles: ["@LSG_Depression", "@LSG_EkanaPain", "@Nawab_Doomer"],
    shitposterNames: ["LSG Out Of Context 🗿", "Ekana Meme Page 🎭", "LSG Brainrot 💀"],
    shitposterHandles: ["@LSG_OOC", "@LSG_MemePage", "@LSG_Shitpost"],
  },
  "Gujarat Titans": {
    shortName: "GT",
    color: "#1B2133",
    emoji: "⚡",
    hyperfanNames: ["AavaDe GT Titans ⚡", "GT Titan Empire 🏆", "Ahmedabad Roar ⚡", "GT Loyalist ⚡"],
    hyperfanHandles: ["@AavaDe_GT", "@GT_TitanArmy", "@Ahmedabad_Roar", "@GT_Hype24x7"],
    doomerNames: ["GT Reality Check 📉", "AavaDe Choke Era 💀", "GT Pain Watch 😭"],
    doomerHandles: ["@GT_FraudWatch", "@GT_RealityCheck", "@AavaDe_Doomer"],
    shitposterNames: ["GT Out Of Context 💀", "Titan Meme Ministry 🗿", "GT Brainrot HQ 🎭"],
    shitposterHandles: ["@GT_OOC", "@GT_OOC_Memes", "@AavaDe_Shitpost"],
  },
};

export function scoreTemplateForContext(template: PoolTemplate, context: Record<string, string>): number {
  let score = 10;
  const targetTeamShort = context.targetTeamShort || context.teamId;

  if (targetTeamShort && archetypeRegistry[targetTeamShort]) {
    const arch = archetypeRegistry[targetTeamShort];
    if (template.targetArchetype && template.targetArchetype === arch.archetype) {
      score += 100;
    }
    if (template.targetTeam && template.targetTeam === targetTeamShort) {
      score += 80;
    }

    const fullText = template.content.toLowerCase();
    for (const slang of arch.fanSlang || []) {
      if (fullText.includes(slang.toLowerCase())) score += 50;
    }
    for (const kw of arch.keywords || []) {
      if (fullText.includes(kw.toLowerCase())) score += 40;
    }
  }

  return score;
}

export function resolveSubjectTeamName(
  content: string,
  context: Record<string, string>,
  tpl?: PoolTemplate
): string | null {
  if (tpl?.targetTeam) {
    for (const [teamName, info] of Object.entries(TEAM_SLANG_REGISTRY)) {
      if (info.shortName.toUpperCase() === tpl.targetTeam.toUpperCase()) return teamName;
    }
  }

  const primaryTeam = context.teamName || context.targetTeamShort || context.teamId;
  if (primaryTeam) {
    for (const teamName of Object.keys(TEAM_SLANG_REGISTRY)) {
      if (matchesTeamContext(teamName, primaryTeam)) return teamName;
    }
  }

  const opponentTeam = context.opponent || context.opponentName || context.loser || context.loserName;
  const textLower = content.toLowerCase();

  for (const [teamName, loreKeywords] of Object.entries(FRANCHISE_LORE_DICT)) {
    if (opponentTeam && matchesTeamContext(teamName, opponentTeam)) {
      continue;
    }

    for (const kw of loreKeywords) {
      if (kw.length <= 4) {
        if (new RegExp(`\\b${kw}\\b`, "i").test(textLower)) return teamName;
      } else if (textLower.includes(kw)) {
        return teamName;
      }
    }
  }

  return null;
}

export function getPersonaBranding(
  persona: string,
  context: Record<string, string>,
  filledContent: string,
  rand: () => number,
  fallbackMeta: PersonaMeta,
  tpl?: PoolTemplate
): { authorName: string; authorHandle: string; avatarBg: string; avatarText: string; shortName?: string } {
  if (persona === "stat_bro") {
    return {
      authorName: "CricMetrics Pro 📊",
      authorHandle: "@CricMetrics_",
      avatarBg: "#3B82F6",
      avatarText: "📊",
    };
  }

  const subjectTeam = resolveSubjectTeamName(filledContent, context, tpl);
  if (!subjectTeam || !TEAM_SLANG_REGISTRY[subjectTeam]) {
    return {
      authorName: fallbackMeta.displayName,
      authorHandle: fallbackMeta.handle,
      avatarBg: fallbackMeta.avatarBg,
      avatarText: fallbackMeta.avatarEmoji,
    };
  }

  const info = TEAM_SLANG_REGISTRY[subjectTeam];
  const idx = Math.floor(rand() * 4);

  if (persona === "hyperfan") {
    return {
      authorName: info.hyperfanNames[idx % info.hyperfanNames.length],
      authorHandle: info.hyperfanHandles[idx % info.hyperfanHandles.length],
      avatarBg: info.color,
      avatarText: info.emoji,
      shortName: info.shortName,
    };
  } else if (persona === "doomer") {
    return {
      authorName: info.doomerNames[idx % info.doomerNames.length],
      authorHandle: info.doomerHandles[idx % info.doomerHandles.length],
      avatarBg: "#4B5563",
      avatarText: "🤡",
      shortName: info.shortName,
    };
  } else if (persona === "shitposter") {
    return {
      authorName: info.shitposterNames[idx % info.shitposterNames.length],
      authorHandle: info.shitposterHandles[idx % info.shitposterHandles.length],
      avatarBg: "#F59E0B",
      avatarText: "💀",
      shortName: info.shortName,
    };
  }

  return {
    authorName: fallbackMeta.displayName,
    authorHandle: fallbackMeta.handle,
    avatarBg: fallbackMeta.avatarBg,
    avatarText: fallbackMeta.avatarEmoji,
  };
}

export function generateEngagement(tier: "low" | "mid" | "viral", rand: () => number) {
  let baseLikes = 100;
  let baseRTs = 25;
  let baseReplies = 10;

  if (tier === "mid") {
    baseLikes = 500 + Math.floor(rand() * 1500);
    baseRTs = 100 + Math.floor(rand() * 400);
    baseReplies = 40 + Math.floor(rand() * 150);
  } else if (tier === "viral") {
    baseLikes = 2500 + Math.floor(rand() * 8000);
    baseRTs = 500 + Math.floor(rand() * 2000);
    baseReplies = 150 + Math.floor(rand() * 600);
  } else {
    baseLikes = 40 + Math.floor(rand() * 200);
    baseRTs = 10 + Math.floor(rand() * 50);
    baseReplies = 5 + Math.floor(rand() * 30);
  }

  return { likes: baseLikes, retweets: baseRTs, replies: baseReplies };
}

export function assembleGrammarTweet(
  event: string,
  persona: string,
  context: Record<string, string> = {},
  rand: () => number = Math.random
): string {
  const matching = templates.filter(
    (t) =>
      t.event === event &&
      t.persona === persona &&
      t.fragmentType &&
      t.fragmentType !== "full" &&
      isValidForContext(t, context)
  );

  if (matching.length > 0) {
    const openers = matching.filter((t) => t.fragmentType === "opener");
    const cores = matching.filter((t) => t.fragmentType === "core");
    const finishers = matching.filter((t) => t.fragmentType === "finisher");

    const opener = openers.length > 0 ? openers[Math.floor(rand() * openers.length)].content : "";
    const core = cores.length > 0 ? cores[Math.floor(rand() * cores.length)].content : "";
    const finisher = finishers.length > 0 ? finishers[Math.floor(rand() * finishers.length)].content : "";

    let assembled = [opener, core, finisher]
      .map((s) => s.trim())
      .filter(Boolean)
      .join(" ");

    assembled = assembled.replace(/\s+/g, " ").replace(/\s+([.,!?])/g, "$1");
    if (assembled) {
      return fillPlaceholders(assembled, context);
    }
  }

  const isAuction = event.startsWith("auction_") || context["phase"] === "auction";
  const validFullTpl =
    templates.find((t) => t.event === event && t.persona === persona && isValidForContext(t, context)) ||
    templates.find((t) => t.event === event && isValidForContext(t, context)) ||
    templates.find(
      (t) =>
        (isAuction
          ? t.event.startsWith("auction_") || t.event === "pre_season_hype" || t.event.startsWith("off_field_")
          : t.event === "match_routine" || t.event === "off_field_hype") &&
        isValidForContext(t, context)
    );

  if (validFullTpl) {
    return fillPlaceholders(validFullTpl.content, context);
  }

  const team = context["teamName"] || "the franchise";
  const player = context["playerName"] || "The player";
  const price = context["priceCr"] && context["priceCr"] !== "0" ? ` for ₹${context["priceCr"]} Cr` : "";
  if (isAuction) {
    return `${player} has officially signed with ${team}${price}! Massive addition for the squad! 🔥`;
  }
  return `Statement performance from ${team}! ${player} stepped up when it mattered most! 🔥`;
}

export function selectTweets(params: {
  event: string;
  count: number;
  seed: string;
  context: Record<string, string>;
  usedIds?: string[];
}): TweetPost[] {
  const { event, count, seed, context, usedIds = [] } = params;
  const rand = seededRandom(seed);

  let matches = templates.filter(
    (t) => t.event === event && (!t.fragmentType || t.fragmentType === "full") && isValidForContext(t, context)
  );

  if (matches.length === 0) {
    const isAuction = event.startsWith("auction_") || context["phase"] === "auction";
    if (isAuction) {
      matches = templates.filter(
        (t) =>
          (t.event.startsWith("auction_") || t.event === "pre_season_hype" || t.event.startsWith("off_field_")) &&
          (!t.fragmentType || t.fragmentType === "full") &&
          isValidForContext(t, context)
      );
    } else {
      matches = templates.filter(
        (t) =>
          (t.event === event || t.event === "match_routine" || t.event === "off_field_hype") &&
          (!t.fragmentType || t.fragmentType === "full") &&
          isValidForContext(t, context)
      );
    }
  }

  const unusedMatches = matches.filter((t) => !usedIds.includes(t.id));
  if (unusedMatches.length >= count) {
    matches = unusedMatches;
  }

  if (matches.length === 0) {
    const team = context["teamName"] || "the franchise";
    const player = context["playerName"] || "The player";
    const price = context["priceCr"] && context["priceCr"] !== "0" ? ` for ₹${context["priceCr"]} Cr` : "";
    const isAuction = event.startsWith("auction_") || context["phase"] === "auction";

    if (isAuction) {
      matches = [
        {
          id: `synthetic-1-${event}`,
          persona: "hyperfan",
          event,
          content: `WHAT A SIGNING!! ${player} joins ${team}${price}! Absolute cinema for our squad!! 🔥`,
          tone: "positive",
          engagementTier: "viral",
          isPlayerSpecific: true,
          fragmentType: "full",
        },
        {
          id: `synthetic-2-${event}`,
          persona: "stat_bro",
          event,
          content: `Official: ${team} complete the deal for ${player}${price}. Strong tactical addition to the core roster.`,
          tone: "neutral",
          engagementTier: "mid",
          isPlayerSpecific: true,
          fragmentType: "full",
        },
        {
          id: `synthetic-3-${event}`,
          persona: "doomer",
          event,
          content: `Spending${price} on ${player}? Not convinced this solves our core squad balance issues...`,
          tone: "negative",
          engagementTier: "low",
          isPlayerSpecific: true,
          fragmentType: "full",
        },
        {
          id: `synthetic-4-${event}`,
          persona: "shitposter",
          event,
          content: `The auction room wasn't ready for ${team} dropping${price} on ${player} 💀💀 masterclass or disasterclass?`,
          tone: "sarcastic",
          engagementTier: "viral",
          isPlayerSpecific: true,
          fragmentType: "full",
        },
      ];
    } else {
      matches = [
        {
          id: `synthetic-1-${event}`,
          persona: "hyperfan",
          event,
          content: `WHAT A GAME!! ${team} stepped up and delivered when it mattered most! 🔥`,
          tone: "positive",
          engagementTier: "viral",
          isPlayerSpecific: false,
          fragmentType: "full",
        },
        {
          id: `synthetic-2-${event}`,
          persona: "stat_bro",
          event,
          content: `Key match metrics: ${team} maintained high execution standards across all departments today.`,
          tone: "neutral",
          engagementTier: "mid",
          isPlayerSpecific: false,
          fragmentType: "full",
        },
        {
          id: `synthetic-3-${event}`,
          persona: "doomer",
          event,
          content: `Still not sold on this performance from ${team}. Same structural flaws will haunt us later.`,
          tone: "negative",
          engagementTier: "low",
          isPlayerSpecific: false,
          fragmentType: "full",
        },
        {
          id: `synthetic-4-${event}`,
          persona: "shitposter",
          event,
          content: `${team} cooking or just getting lucky? 💀💀 debate in the comments`,
          tone: "sarcastic",
          engagementTier: "viral",
          isPlayerSpecific: false,
          fragmentType: "full",
        },
      ];
    }
  }

  const scoredMatches = matches.map((t) => ({
    template: t,
    score: scoreTemplateForContext(t, context) + rand() * 60,
  }));

  scoredMatches.sort((a, b) => b.score - a.score);
  const sortedTemplates = scoredMatches.map((m) => m.template);

  const personaGroups: Record<string, PoolTemplate[]> = {};
  for (const item of sortedTemplates) {
    if (!personaGroups[item.persona]) personaGroups[item.persona] = [];
    personaGroups[item.persona].push(item);
  }

  const selected: PoolTemplate[] = [];
  const availablePersonas = Object.keys(personaGroups);

  for (let i = 0; i < count; i++) {
    const persona = availablePersonas[i % availablePersonas.length];
    const group = personaGroups[persona];
    if (group && group.length > 0) {
      selected.push(group.shift()!);
    } else if (sortedTemplates.length > 0) {
      selected.push(sortedTemplates.shift()!);
    }
  }

  return selected.map((tpl, idx) => {
    const personaMeta = personasMap.get(tpl.persona) || {
      id: tpl.persona,
      displayName: "Cricket Fan",
      handle: "@CricketFan",
      avatarBg: "#3B82F6",
      avatarEmoji: "🏏",
      verified: false,
      category: "fan" as const,
    };

    let filledContent = "";
    const hasFragments = templates.some(
      (t) => t.event === tpl.event && t.persona === tpl.persona && t.fragmentType && t.fragmentType !== "full" && isValidForContext(t, context)
    );

    if (hasFragments && rand() < 0.5) {
      filledContent = assembleGrammarTweet(tpl.event, tpl.persona, context, rand);
    } else {
      filledContent = fillPlaceholders(tpl.content, context);
    }

    const engagement = generateEngagement(tpl.engagementTier, rand);
    const branding = getPersonaBranding(tpl.persona, context, filledContent, rand, personaMeta, tpl);

    const resolvedPlayerName =
      (context["topBowlerName"] && filledContent.includes(context["topBowlerName"]))
        ? context["topBowlerName"]
        : (context["topBatterName"] && filledContent.includes(context["topBatterName"]))
        ? context["topBatterName"]
        : context["playerName"] || context["potmName"];

    const uniqueSuffix = Math.random().toString(36).substring(2, 7);
    const post: TweetPost = {
      id: `tweet-${seed}-${tpl.id}-${idx}-${uniqueSuffix}`,
      authorName: branding.authorName,
      authorHandle: branding.authorHandle,
      avatarBg: branding.avatarBg,
      avatarText: branding.avatarText,
      verified: personaMeta.verified,
      timestamp: "Just now",
      createdAt: new Date().toISOString(),
      content: filledContent,
      category: personaMeta.category,
      likes: engagement.likes,
      retweets: engagement.retweets,
      replies: engagement.replies,
      teamId: context.targetTeamShort || context.teamId || branding.shortName,
      archetype: tpl.targetArchetype,
      persona: tpl.persona,
      matchDay: context["matchDay"] ? Number(context["matchDay"]) : undefined,
      phase:
        (context["phase"] as any) ||
        (tpl.event.startsWith("auction_") ? "auction" : context["matchDay"] ? "matchday" : "auction"),
      contextData: {
        playerId: context["playerId"],
        playerName: resolvedPlayerName,
        teamName: context["teamName"],
      },
    };

    (post as any).templateId = tpl.id;
    (post as any).event = tpl.event;

    const shouldAttachThread = rand() < 0.35;
    if (shouldAttachThread) {
      const threadReplies = buildThreadReplies(post, context, rand);
      return {
        ...post,
        replies: post.replies + threadReplies.length,
        threadReplies,
      };
    }

    return post;
  });
}
