import type { StrategicMatchSession } from "@ifm/simulation-core";
import { AsyncLocalStorage } from "node:async_hooks";
import type { AuctionState, BoardMeeting, CareerWorld, Franchise, LeadershipMeeting, LeadershipRelationship, ManagerCareer, MatchState, NewsItem, Player, SeasonRecords, SeasonSchedule, SeasonStandingEntry, TweetPost } from "@ifm/types";
import { generateFranchises, generatePlayerPool } from "./engine/seed";
import { reconcileDomesticProspectNames } from "@ifm/simulation-core";

/** Request-scoped fallback worlds; saves remain the durable source on cold starts. */
export interface ServerCareerWorld {
  strategicMatches?: Record<string, StrategicMatchSession & { matchDate: string }>;
  players: Record<string, Player>;
  franchises: Record<string, Franchise>;
  careers: Record<string, ManagerCareer>;
  careerWorlds: Record<string, CareerWorld>;
  auctions: Record<string, AuctionState>;
  matches: Record<string, MatchState>;
  schedules: Record<string, SeasonSchedule>;
  standings: Record<string, SeasonStandingEntry[]>;
  boardMeetings: Record<string, BoardMeeting>;
  leadershipMeetings: Record<string, LeadershipMeeting>;
  leadershipRelationships: Record<string, LeadershipRelationship>;
  news: NewsItem[];
  socialFeed: TweetPost[];
  socialPublishedIds?: Record<string, true>;
  pendingSocialMatchIds?: string[];
  pendingPressConferenceMatchIds?: string[];
  pendingPostMatchConversationMatchIds?: string[];
  postMatchConversationReleasedMatchIds?: string[];
  socialReplayCursorByMatch?: Record<string, number>;
  records: SeasonRecords;
  usedSocialTemplateIds: string[];
}

const sessions = new Map<string, ServerCareerWorld>();
const careerOwners = new Map<string, string>();
const requestWorld = new AsyncLocalStorage<ServerCareerWorld>();

function freshWorld(): ServerCareerWorld {
  const players = generatePlayerPool();
  const franchises = generateFranchises(players);
  return {
    players: Object.fromEntries(players.map(p => [p.id, p])),
    franchises: Object.fromEntries(franchises.map(f => [f.id, f])),
    careers: {}, careerWorlds: {}, auctions: {}, matches: {}, schedules: {},
    standings: {}, boardMeetings: {}, leadershipMeetings: {}, leadershipRelationships: {}, news: [], socialFeed: [], socialPublishedIds: {}, pendingSocialMatchIds: [], pendingPressConferenceMatchIds: [], pendingPostMatchConversationMatchIds: [], postMatchConversationReleasedMatchIds: [], socialReplayCursorByMatch: {},
    records: {highestTeamScore: null, bestBowlingFigures: null, mostRunsBatter: null, mostWicketsBowler: null},
    usedSocialTemplateIds: [],
  };
}

export function activeServerWorld(): ServerCareerWorld {
  const world = requestWorld.getStore();
  if (!world) throw new Error("Fallback world requires a request context");
  return world;
}

export function registerServerCareer(careerId: string, ownerSid?: string): void {
  sessions.set(careerId, activeServerWorld());
  if (ownerSid) {
    careerOwners.set(careerId, ownerSid);
  }
}

export function isCareerOwnedByOther(careerId: string, ownerSid: string): boolean {
  const existingOwner = careerOwners.get(careerId);
  return Boolean(existingOwner && existingOwner !== ownerSid);
}

export function bindCareerOwner(careerId: string, ownerSid: string): boolean {
  const existingOwner = careerOwners.get(careerId);
  if (existingOwner && existingOwner !== ownerSid) return false;
  careerOwners.set(careerId, ownerSid);
  return true;
}

export function getServerWorld(sessionId: string): ServerCareerWorld | undefined {
  return sessions.get(sessionId);
}

export function setServerWorld(sessionId: string, world: ServerCareerWorld, ownerSid?: string): void {
  reconcileDomesticProspectNames(world);
  sessions.set(sessionId, world);
  if (ownerSid) {
    careerOwners.set(sessionId, ownerSid);
  }
}

export function replaceServerWorld(next: ServerCareerWorld): void {
  reconcileDomesticProspectNames(next);
  next.leadershipMeetings ||= {};
  next.pendingPressConferenceMatchIds ||= [];
  next.pendingPostMatchConversationMatchIds ||= [];
  next.postMatchConversationReleasedMatchIds ||= [];
  next.leadershipRelationships ||= {};
  // Preserve the context object so concurrent independent requests cannot change it.
  Object.assign(activeServerWorld(), next);
}

export function withServerWorld<T>(sessionId: string, action: () => Promise<T>): Promise<T> {
  let world = sessions.get(sessionId);
  if (!world) {
    world = freshWorld();
    sessions.set(sessionId, world);
  }
  reconcileDomesticProspectNames(world);
  return requestWorld.run(world, action);
}
