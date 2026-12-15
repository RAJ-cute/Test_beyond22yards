export interface PoolTemplate {
  id: string;
  persona: "hyperfan" | "doomer" | "shitposter" | "stat_bro";
  event: string;
  content: string;
  tone: "positive" | "negative" | "neutral" | "sarcastic";
  engagementTier: "low" | "mid" | "viral";
  isPlayerSpecific: boolean;
  targetArchetype?: string;
  targetTeam?: string;
  fragmentType?: "opener" | "core" | "finisher" | "full";
  tags?: string[];
}

export interface PersonaMeta {
  id: string;
  displayName: string;
  handle: string;
  avatarBg: string;
  avatarEmoji: string;
  verified: boolean;
  category: "fan" | "news" | "pundit" | "viral";
}
