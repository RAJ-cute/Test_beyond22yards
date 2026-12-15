export function generateRoleAwarePlayerLine(
  playerName: string,
  playerRole?: string,
  context: Record<string, string> = {}
): string {
  const role = (playerRole || context["role"] || context["subRole"] || "").toLowerCase();

  if (role.includes("bowler") || role.includes("pacer") || role.includes("spinner")) {
    const wickets = context["topBowlerWickets"] || context["wickets"] || "3";
    const runs = context["topBowlerRuns"] || context["runsConceded"] || "24";
    return `${playerName} (${wickets}/${runs})`;
  }

  if (role.includes("batter") || role.includes("opener") || role.includes("finisher") || role.includes("keeper")) {
    const runs = context["topBatterRuns"] || context["runs"] || "50";
    const balls = context["topBatterBalls"] || context["balls"] || "30";
    return `${playerName} ${runs}(${balls})`;
  }

  if (role.includes("all-rounder")) {
    const runs = context["topBatterRuns"] || context["runs"];
    const wickets = context["topBowlerWickets"] || context["wickets"];
    if (runs && wickets && wickets !== "0") {
      return `${playerName} (${runs} runs & ${wickets} wkts)`;
    }
    if (runs) return `${playerName} ${runs} runs`;
    if (wickets) return `${playerName} ${wickets} wkts`;
  }

  // General fallback
  if (context["topBatterRuns"]) {
    return `${playerName} ${context["topBatterRuns"]}(${context["topBatterBalls"] || 30})`;
  }
  if (context["topBowlerWickets"]) {
    return `${playerName} (${context["topBowlerWickets"]}/${context["topBowlerRuns"] || 25})`;
  }

  return playerName;
}

export function fillPlaceholders(templateStr: string, context: Record<string, string>): string {
  const lowerTemplate = templateStr.toLowerCase();

  let resolved = templateStr.replace(/\{(\w+)\}/g, (_, key) => {
    // Opponent resolution
    if (key === "opponent" || key === "opponentName") {
      const opp = context["opponent"] || context["opponentName"] || context["loserName"] || context["loser"] || context["awayTeam"];
      if (opp && opp.toLowerCase() !== "the opponent" && opp.toLowerCase() !== "the opposition") {
        return opp;
      }
      return "the opposition";
    }

    // Player Name Resolution: Evaluate template role target FIRST before falling back to generic playerName
    if (key === "player" || key === "playerName") {
      const isBowlingTemplate = /wicket|bowled|economy|overs|spell|bowler|3-wicket|5-wicket|fifer|threefer|dot-ball|dot ball/i.test(lowerTemplate);
      const isBattingTemplate = /runs|fifty|century|hundred|half-century|strike rate|boundary|chase|scored|batter|batsman|balls/i.test(lowerTemplate);

      if (isBowlingTemplate && context["topBowlerName"]) {
        return context["topBowlerName"];
      }
      if (isBattingTemplate && context["topBatterName"]) {
        return context["topBatterName"];
      }

      if (context["playerName"] && context["playerName"] !== "the key player" && context["playerName"] !== "the star player") {
        return context["playerName"];
      }

      return context["potmName"] || context["topBatterName"] || context["topBowlerName"] || "the star player";
    }

    // Player Line Resolution
    if (key === "playerLine") {
      if (context["playerName"]) {
        return generateRoleAwarePlayerLine(context["playerName"], context["playerRole"], context);
      }
      return "";
    }

    if (key === "margin") {
      let marginVal = context["margin"] || context["winMargin"];
      if (!marginVal || marginVal === "a decisive victory") {
        if (context["marginRuns"] && context["marginRuns"] !== "") {
          marginVal = `${context["marginRuns"]} runs`;
        } else if (context["marginWickets"] && context["marginWickets"] !== "") {
          marginVal = `${context["marginWickets"]} wickets`;
        } else {
          marginVal = "a decisive victory";
        }
      }
      marginVal = marginVal.replace(/^(won by|wins by|by)\s+/i, "");
      return marginVal;
    }

    // Explicit keys if provided
    if (context[key] !== undefined && context[key] !== "") return context[key];

    // Fallback values for common keys
    switch (key) {
      case "teamName": return context["teamName"] || "The Team";
      case "topBatterName": return context["topBatterName"] || context["playerName"] || "the batter";
      case "topBowlerName": return context["topBowlerName"] || context["playerName"] || "the bowler";
      case "potmName": return context["potmName"] || context["playerName"] || "the star player";
      case "runs":
      case "topBatterRuns": return context["topBatterRuns"] || context["runs"] || "50";
      case "balls":
      case "topBatterBalls": return context["topBatterBalls"] || context["balls"] || "30";
      case "sr":
      case "topBatterSR": return context["topBatterSR"] || context["sr"] || "150.0";
      case "wickets":
      case "topBowlerWickets": return context["topBowlerWickets"] || context["wickets"] || "3";
      case "streak": return context["streak"] || "3";
      case "winnerOvers":
      case "overs": return context["winnerOvers"] || context["overs"] || "20";
      case "severity": return context["severity"] || "minor injury";
      default: return "";
    }
  });

  // Clean up margin double phrase errors like "wins on the Won by 45 runs" or "won by Won by"
  resolved = resolved
    .replace(/wins on the Won by/gi, "wins by")
    .replace(/won by Won by/gi, "won by")
    .replace(/won by by/gi, "won by")
    .replace(/beats (.+?) by Won by/gi, "beats $1 by")
    .replace(/won by a decisive victory/gi, "secured a decisive victory")
    .replace(/\s+/g, " ");

  return resolved;
}
