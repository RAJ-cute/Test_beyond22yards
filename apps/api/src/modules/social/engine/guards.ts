import type { PoolTemplate } from "./types";
import teamArchetypes from "../team-archetypes.json";

export const FRANCHISE_LORE_DICT: Record<string, string[]> = {
  "Chennai Super Kings": ["thala", "whistle podu", "whistlepodu", "yellove", "csk", "dhoni", "msd", "anbuden"],
  "Royal Challengers Bengaluru": ["rcb", "ee sala", "escn", "play bold", "king kohli", "bengaluru", "namma rcb", "chinnaswamy"],
  "Mumbai Indians": ["mi", "paltan", "hitman", "mumbai indians", "amchi mumbai", "wankhede"],
  "Kolkata Knight Riders": ["kkr", "korbo lorbo", "ami kkr", "kolkata", "eden gardens"],
  "Rajasthan Royals": ["rr", "halla bol", "royals", "pink army"],
  "Sunrisers Hyderabad": ["srh", "orange army", "risers", "hyderabad", "uppal"],
  "Delhi Capitals": ["dc", "roar macha", "capitals", "delhi", "kotla"],
  "Punjab Kings": ["pbks", "sadda punjab", "punjab", "mohali"],
  "Lucknow Super Giants": ["lsg", "super giants", "nawab", "lucknow", "ekana"],
  "Gujarat Titans": ["gt", "titans", "aava de", "gujarat", "ahmedabad"],
};

export function normalizeTeamIdentifier(str: string): string {
  return str.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function matchesTeamContext(teamLoreKey: string, contextVal?: string): boolean {
  if (!contextVal || !teamLoreKey) return false;
  const normVal = normalizeTeamIdentifier(contextVal);
  const normKey = normalizeTeamIdentifier(teamLoreKey);
  if (normVal.includes(normKey) || normKey.includes(normVal)) return true;

  const shortMap: Record<string, string[]> = {
    "Chennai Super Kings": ["csk", "chennai"],
    "Royal Challengers Bengaluru": ["rcb", "bengaluru", "bangalore"],
    "Mumbai Indians": ["mi", "mumbai"],
    "Kolkata Knight Riders": ["kkr", "kolkata"],
    "Rajasthan Royals": ["rr", "rajasthan", "jaipur"],
    "Sunrisers Hyderabad": ["srh", "hyderabad"],
    "Delhi Capitals": ["dc", "delhi"],
    "Punjab Kings": ["pbks", "punjab"],
    "Lucknow Super Giants": ["lsg", "lucknow"],
    "Gujarat Titans": ["gt", "gujarat"],
  };

  for (const [fullTeam, aliases] of Object.entries(shortMap)) {
    const fullNorm = normalizeTeamIdentifier(fullTeam);
    const keyMatches = normKey === fullNorm || aliases.some((a) => normKey === a);
    const valMatches = normVal === fullNorm || aliases.some((a) => normVal === a);
    if (keyMatches && valMatches) return true;
  }

  const aliases = shortMap[teamLoreKey] || [];
  return aliases.some((alias) => normVal.includes(alias));
}

const TEAM_SLANG_REGISTRY: Record<string, { shortName: string }> = teamArchetypes as any;

export function isValidForContext(template: PoolTemplate, context: Record<string, string>): boolean {
  const fullText = (template.content + " " + (template.tags || []).join(" ")).toLowerCase();

  // Price fallacy guard: don't use price templates if priceCr is missing or zero for non-unsold events
  if (template.content.includes("{priceCr}") && (!context["priceCr"] || context["priceCr"] === "0") && template.event !== "auction_unsold") {
    return false;
  }

  // Win margin type guards: block wicket templates for run wins and vice versa
  const hasMarginWicketTemplate = /by \{wickets\} wickets|wickets in hand|wickets left|\{marginWickets\}/i.test(template.content);
  if (hasMarginWicketTemplate && (!context["marginWickets"] || context["marginWickets"] === "0")) {
    return false;
  }

  const hasMarginRunTemplate = /by \{runs\} runs|needed \{runs\}|\{marginRuns\}/i.test(template.content);
  if (hasMarginRunTemplate && (!context["marginRuns"] || context["marginRuns"] === "0")) {
    return false;
  }

  // Role consistency guard: prevent assigning batting-specific templates to pure bowlers and vice-versa
  const userRole = (context["role"] || context["playerRole"] || "").toLowerCase();
  if (userRole) {
    const isPureBowler = (userRole.includes("bowler") || userRole.includes("pacer") || userRole.includes("spinner")) && !userRole.includes("all-rounder");
    const isPureBatter = (userRole.includes("batter") || userRole.includes("opening") || userRole.includes("top-order") || userRole.includes("middle-order") || userRole.includes("finisher") || userRole.includes("keeper") || userRole.includes("wicketkeeper")) && !userRole.includes("all-rounder");

    if (isPureBowler) {
      const hasBattingOnlyKeywords = /spin-hitting|batting deficiency|middle-overs spin|off-spin|leg-spin hitting|strike rate against|chase master|boundary hitter|career fifty|career century|highest run getter|top-order option|middle-order option/i.test(fullText);
      if (hasBattingOnlyKeywords) return false;
    }

    if (isPureBatter) {
      const hasBowlingOnlyKeywords = /bowling spell|death overs economy|bowling deficiency|bowling attack|fast bowler|pacer|spin web|wickets in the powerplay|spearhead bowler/i.test(fullText);
      if (hasBowlingOnlyKeywords) return false;
    }
  }

  // Target Team Guard: If template explicitly specifies targetTeam, it MUST match the context's primary team
  const primaryTeam = context["teamName"] || context["targetTeamShort"] || context["teamId"];
  if (template.targetTeam && primaryTeam) {
    const isMatching = matchesTeamContext(primaryTeam, template.targetTeam) || matchesTeamContext(template.targetTeam, primaryTeam);
    if (!isMatching) {
      return false;
    }
  }

  // Team Slogan Fallacy Guard: Slogans in template content MUST match the primary team in context, NOT the opponent
  const TEAM_SLOGANS_MAP: Record<string, string> = {
    "roar macha": "Delhi Capitals",
    "roarmacha": "Delhi Capitals",
    "whistle podu": "Chennai Super Kings",
    "whistlepodu": "Chennai Super Kings",
    "ee sala": "Royal Challengers Bengaluru",
    "escn": "Royal Challengers Bengaluru",
    "play bold": "Royal Challengers Bengaluru",
    "halla bol": "Rajasthan Royals",
    "hallabol": "Rajasthan Royals",
    "aava de": "Gujarat Titans",
    "aavade": "Gujarat Titans",
    "korbo lorbo": "Kolkata Knight Riders",
    "korbolorbo": "Kolkata Knight Riders",
    "sadda punjab": "Punjab Kings",
    "saddapunjab": "Punjab Kings",
    "orange army": "Sunrisers Hyderabad",
    "orangearmy": "Sunrisers Hyderabad",
    "5trophyflex": "Mumbai Indians",
  };

  if (primaryTeam) {
    for (const [slogan, sloganTeam] of Object.entries(TEAM_SLOGANS_MAP)) {
      if (fullText.includes(slogan)) {
        if (!matchesTeamContext(sloganTeam, primaryTeam)) {
          return false; // Reject slogan meant for team A when tweet is generated for team B
        }
      }
    }
  }

  for (const [teamName, loreKeywords] of Object.entries(FRANCHISE_LORE_DICT)) {
    for (const kw of loreKeywords) {
      let isMatch = false;
      if (kw.length <= 4) {
        isMatch = new RegExp(`\\b${kw}\\b`, "i").test(fullText);
      } else {
        isMatch = fullText.includes(kw);
      }

      if (isMatch) {
        const involvedInContext =
          matchesTeamContext(teamName, context.teamName) ||
          matchesTeamContext(teamName, context.opponent);

        if (!involvedInContext) {
          return false; // Prevent lore fallacy
        }
      }
    }
  }

  // 5. Future/Pending Bowling Leak Guard
  const isFutureBowlingLeakTemplate =
    /will leak|bowling lineup will leak|leak twice those runs|leak runs in the powerplay/i.test(fullText);
  if (isFutureBowlingLeakTemplate) {
    if (
      context["phase"] === "pre_season" ||
      context["phase"] === "auction" ||
      !context["matchDay"] ||
      context["isChasing"] === "true" ||
      context["inningsOrder"] === "batting_second" ||
      context["matchOutcome"] === "win" ||
      context["isWinner"] === "true"
    ) {
      return false;
    }
  }

  // 6. Innings & Chasing vs Defending Explicit Keyword Guards
  const isChasingTemplate = /in the chase|chasing \{runs\}|chased down|while chasing/i.test(fullText);
  if (isChasingTemplate) {
    if (
      context["phase"] === "pre_season" ||
      context["phase"] === "auction" ||
      !context["matchDay"] ||
      context["isBattingFirst"] === "true" ||
      context["inningsOrder"] === "batting_first"
    ) {
      return false;
    }
  }

  const isDefendingTemplate = /defending \{runs\}|in the defense|while defending|to defend/i.test(fullText);
  if (isDefendingTemplate) {
    if (
      context["phase"] === "pre_season" ||
      context["phase"] === "auction" ||
      !context["matchDay"] ||
      context["isChasing"] === "true" ||
      context["inningsOrder"] === "batting_second"
    ) {
      return false;
    }
  }

  // Margin Type compatibility checks
  const needsRunMargin = /\{marginRuns\}|by \{runs\} runs|won by \{runs\} runs/i.test(fullText);
  if (needsRunMargin && context["marginWickets"] && !context["marginRuns"]) {
    return false;
  }
  const needsWicketMargin = /\{marginWickets\}|by \{wickets\} wickets|won by \{wickets\} wickets/i.test(fullText);
  if (needsWicketMargin && context["marginRuns"] && !context["marginWickets"]) {
    return false;
  }

  // 7. Phase Segregation: Auction vs Pre-Season vs Matchday Guards
  const isAuctionPhase = context["phase"] === "auction" || template.event.startsWith("auction_");
  const isMatchPhase = context["phase"] === "matchday" || context["phase"] === "playoffs";

  if (isAuctionPhase) {
    const isMatchEvent =
      template.event.startsWith("match_") ||
      template.event.startsWith("milestone_") ||
      template.event.startsWith("streak_") ||
      template.event.startsWith("playoff_") ||
      template.event === "player_flop" ||
      template.event === "player_comeback";
    if (isMatchEvent) return false;

    if (!template.event.startsWith("auction_")) {
      const hasMatchKeywords =
        /chased down|won by \{margin\}|lost by \{margin\}|scorecard|points table|playing 11|playing xi|toss|super over|last ball|umpires?/i.test(
          fullText
        );
      if (hasMatchKeywords) return false;
    }
  }

  if (isMatchPhase) {
    if (template.event.startsWith("auction_") && !context["event"]?.startsWith("auction_")) {
      return false;
    }
  }

  if (
    (context["phase"] === "pre_season" ||
    context["phase"] === "auction" ||
    !context["matchDay"] ||
    context["matchDay"] === "") &&
    !template.event.startsWith("auction_")
  ) {
    const hasInMatchOrSeasonKeywords =
      /in the powerplay|in the death overs|wankhede magic is dead|chased down by|won by \{margin\}|lost by \{margin\}|bail us out of a \{runs\} run hole|all season|umpire confrontation|match fee|per run scored|dot-ball %|dot ball %|spin-matchup average|true economic value|true run-rate contribution|bottom of the table|playoff probability|single-digit score|conceded only singles|owner-captain|gaming stream|net session|power struggle|unfollowed|expected win percentage|reaction time|umpire's wide-ball|wide-ball call|after the match|post-match|net run rate|nrr|depreciated by|trade rumors|trade deadline/i.test(
        fullText
      );
    if (hasInMatchOrSeasonKeywords) {
      return false;
    }
  }

  return true;
}
