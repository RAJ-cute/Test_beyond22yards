// Facade re-exporting modular engine modules for backward compatibility
export type { PoolTemplate, PersonaMeta } from "./engine/types";
export { seededRandom } from "./engine/random";
export { generateRoleAwarePlayerLine, fillPlaceholders } from "./engine/placeholders";
export {
  FRANCHISE_LORE_DICT,
  normalizeTeamIdentifier,
  matchesTeamContext,
  isValidForContext,
} from "./engine/guards";
export {
  templates,
  personasMap,
  archetypeRegistry,
  TEAM_SLANG_REGISTRY,
  scoreTemplateForContext,
  resolveSubjectTeamName,
  getPersonaBranding,
  generateEngagement,
  assembleGrammarTweet,
  selectTweets,
} from "./engine/selector";
