import { selectTweets, fillPlaceholders, assembleGrammarTweet } from "./modules/social/pool-selector";
import { enrichPostWithThread } from "./modules/social/thread-builder";

let passCount = 0;
let failCount = 0;

function assert(condition: boolean, testName: string, detail?: string) {
  if (condition) {
    console.log(`  ✅ [PASS] ${testName}`);
    passCount++;
  } else {
    console.error(`  ❌ [FAIL] ${testName}${detail ? ` — ${detail}` : ""}`);
    failCount++;
  }
}

async function runVerificationSuite() {
  console.log("=================================================================");
  console.log(" 🧪 RUNNING SOCIAL ENGINE VERIFICATION & EVALUATION SUITE");
  console.log("=================================================================\n");

  // ---------------------------------------------------------------------------
  // 1. EVALUATION PLAN 1: String Parser & Resolution Integrity Suite
  // ---------------------------------------------------------------------------
  console.log("--- 1. String Parser & Resolution Integrity Suite ---");

  const marginTestContext = {
    margin: "Won by 45 runs",
    winMargin: "won by 6 wickets",
    teamName: "Chennai Super Kings",
    opponent: "Royal Challengers Bengaluru",
    playerName: "Virat Kohli",
    priceCr: "18.5",
  };

  const marginRes = fillPlaceholders("{teamName} beats {opponent} by {margin}", marginTestContext);
  assert(
    !marginRes.includes("won by Won by") &&
    !marginRes.includes("wins on the Won by") &&
    !marginRes.includes("won by by"),
    "Margin Double-Phrase Sanitization",
    `Resolved text: "${marginRes}"`
  );
  assert(marginRes.includes("by 45 runs") || marginRes.includes("45 runs"), "Margin Clean Value Resolution", `Resolved: "${marginRes}"`);

  const priceTestContext = {
    priceCr: "0",
    winningBidCr: "0",
    playerName: "Unsold Batter",
  };
  const priceRes = fillPlaceholders("{playerName} bought for ₹{priceCr} Cr", priceTestContext);
  assert(!priceRes.includes("₹0 Cr"), "Zero Price Resolution Fallback", `Resolved text: "${priceRes}"`);
  assert(priceRes.includes("₹1.0 Cr") || priceRes.includes("₹1 Cr"), "Valid Default Price Fallback", `Resolved text: "${priceRes}"`);

  const oppTestContext = {
    teamName: "Chennai Super Kings",
  };
  const oppRes = fillPlaceholders("{teamName} playing against {opponent}", oppTestContext);
  assert(oppRes.includes("Royal Challengers Bengaluru"), "Opponent H2H Mapping Fallback", `Resolved text: "${oppRes}"`);

  // ---------------------------------------------------------------------------
  // 2. EVALUATION PLAN 2: Fallacy & Persona Lore Guard Suite
  // ---------------------------------------------------------------------------
  console.log("\n--- 2. Fallacy & Persona Lore Guard Suite ---");

  const tweets = selectTweets({
    event: "match_dominant_win",
    count: 5,
    seed: "test-seed-123",
    context: {
      teamName: "Mumbai Indians",
      opponent: "Kolkata Knight Riders",
      playerName: "Jasprit Bumrah",
      wickets: "5",
    },
  });

  assert(tweets.length > 0, "Select Tweets Count Satisfaction", `Generated ${tweets.length} tweets`);
  for (const tweet of tweets) {
    assert(Boolean(tweet.id), `Tweet ID existence for ${tweet.id}`);
    assert(Boolean(tweet.authorName && tweet.authorHandle), `Author Metadata complete for ${tweet.authorHandle}`);
    assert(!tweet.content.includes("undefined") && !tweet.content.includes("null"), `Content null check for ${tweet.id}`);
  }

  // Test Thread Replies formatting
  const threadResult = enrichPostWithThread(tweets[0], { teamName: "Mumbai Indians" }, true);
  assert(Boolean(threadResult.threadReplies && threadResult.threadReplies.length > 0), "Thread replies generated when forced");
  if (threadResult.threadReplies) {
    for (const reply of threadResult.threadReplies) {
      assert(!reply.content.startsWith("Replying to @"), "Thread Reply clean text without redundant Replying to prefix", `Content: "${reply.content}"`);
    }
  }

  // ---------------------------------------------------------------------------
  // 3. EVALUATION PLAN 3: API Idempotency & Seed Determinism Matrix
  // ---------------------------------------------------------------------------
  console.log("\n--- 3. API Idempotency & Seed Determinism Matrix ---");

  const seedA = "fixed-seed-matrix-99";
  const run1 = selectTweets({
    event: "auction_bidding_war",
    count: 3,
    seed: seedA,
    context: { teamName: "Royal Challengers Bengaluru", playerName: "KL Rahul", priceCr: "14.0" },
  });

  const run2 = selectTweets({
    event: "auction_bidding_war",
    count: 3,
    seed: seedA,
    context: { teamName: "Royal Challengers Bengaluru", playerName: "KL Rahul", priceCr: "14.0" },
  });

  assert(run1.length === run2.length, "Seed Determinism - Equal Length");
  let identical = true;
  for (let i = 0; i < run1.length; i++) {
    if (run1[i].id !== run2[i].id || run1[i].content !== run2[i].content || run1[i].likes !== run2[i].likes) {
      identical = false;
      break;
    }
  }
  assert(identical, "Seed Determinism - Exact Identical Tweet Outputs");

  // Grammar engine determinism
  let s = 12345;
  const randFunc = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
  const grammar1 = assembleGrammarTweet("match_dominant_win", "hyperfan", { teamName: "CSK" }, randFunc);
  s = 12345;
  const grammar2 = assembleGrammarTweet("match_dominant_win", "hyperfan", { teamName: "CSK" }, randFunc);
  assert(grammar1 === grammar2, "Grammar Engine Determinism with Seeded PRNG", `G1: "${grammar1}", G2: "${grammar2}"`);

  // ---------------------------------------------------------------------------
  // 4. EVALUATION PLAN 4: Dynamic Hashtag & Keyword Matcher Test
  // ---------------------------------------------------------------------------
  console.log("\n--- 4. Dynamic Hashtag & Keyword Matcher Test ---");

  const sampleTweets = [
    { content: "Massive win for #CSK at Chepauk! #WhistlePodu", teamId: "CSK" },
    { content: "Huge auction bid for #OrangeCapRace contender!", teamId: "RCB" },
    { content: "Emergency injury draft update for bowler", teamId: "MI" },
  ];

  const testHashtagMatch = (activeTag: string, tweet: { content: string; teamId: string }) => {
    const cleanTag = activeTag.replace("#", "").toLowerCase();
    const fullText = (tweet.content + " " + tweet.teamId).toLowerCase();
    if (fullText.includes(`#${cleanTag}`) || fullText.includes(cleanTag)) return true;
    const keywords = cleanTag.replace(/([A-Z])/g, " $1").toLowerCase().split(/\s+/).filter(k => k.length >= 3);
    return keywords.some((kw) => fullText.includes(kw));
  };

  assert(testHashtagMatch("#WhistlePodu", sampleTweets[0]), "Hashtag Matcher — Direct #WhistlePodu");
  assert(testHashtagMatch("#OrangeCapRace", sampleTweets[1]), "Hashtag Matcher — Dynamic #OrangeCapRace");
  assert(!testHashtagMatch("#WhistlePodu", sampleTweets[1]), "Hashtag Matcher — Negative Non-matching Tag");

  // ---------------------------------------------------------------------------
  // SUMMARY RESULTS
  // ---------------------------------------------------------------------------
  console.log("\n=================================================================");
  console.log(` 📊 VERIFICATION RESULTS: ${passCount} PASSED, ${failCount} FAILED`);
  console.log("=================================================================\n");

  if (failCount > 0) {
    process.exit(1);
  }
}

runVerificationSuite().catch((err) => {
  console.error("Verification script execution error:", err);
  process.exit(1);
});
