import type { StrategicMatchSession } from "@ifm/simulation-core";
import fs from "fs";
import path from "path";
import zlib from "zlib";
import { AsyncLocalStorage } from "async_hooks";
import type {
  AuctionState,
  BoardMeeting,
  Franchise,
  ManagerCareer,
  LeadershipMeeting,
  LeadershipRelationship,
  MatchState,
  NewsItem,
  Player,
  PressConferenceTranscript,
  PressEvent,
  SeasonRecords,
  SeasonSchedule,
  SeasonStandingEntry,
  TweetPost,
} from "@ifm/types";
import { generateFranchises, generatePlayerPool } from "../data/seed";
import { createEmptySeasonStats, updatePlayerSeasonStatsFromMatch, reconcileDomesticProspectNames, projectCareerSocialPost, projectCareerBulletinPost } from "@ifm/simulation-core";

// ---------------------------------------------------------------------------
// Multi-Tenant / Session-Isolated In-Memory Store
// Zero-database architecture: each user/career has a dedicated isolated
// in-memory WorldState with sub-millisecond access and zero server disk lock.
// ---------------------------------------------------------------------------

export interface WorldState {
  players: Record<string, Player>;
  franchises: Record<string, Franchise>;
  careers: Record<string, ManagerCareer>;
  auctions: Record<string, AuctionState>;
  matches: Record<string, MatchState>;
  strategicMatches?: Record<string, StrategicMatchSession>;
  news: NewsItem[];
  boardMeetings: Record<string, BoardMeeting>;
  leadershipMeetings: Record<string, LeadershipMeeting>;
  leadershipRelationships: Record<string, LeadershipRelationship>;
  standings: Record<string, SeasonStandingEntry[]>; // keyed by `${careerId}:${seasonNumber}`
  schedules: Record<string, SeasonSchedule>; // keyed by `${careerId}:${seasonNumber}`
  records: SeasonRecords;
  socialFeed: TweetPost[];
  socialPublishedIds?: Record<string, true>;
  pendingSocialMatchIds?: string[];
  /** Completed user matches whose mandatory post-match press conference has not been handled. */
  pendingPressConferenceMatchIds?: string[];
  /** Completed user matches whose post-match conversations are waiting for the scorecard Continue action. */
  pendingPostMatchConversationMatchIds?: string[];
  /** Matches explicitly released by the scorecard Continue action. */
  postMatchConversationReleasedMatchIds?: string[];
  socialReplayCursorByMatch?: Record<string, number>;
  usedSocialTemplateIds: string[];
  careerWorlds?: Record<string, import("@ifm/types").CareerWorld>;
}

export type SessionRecord =
  | { type: "hot"; world: WorldState; lastAccessed: number }
  | { type: "cold"; buffer: Buffer; lastAccessed: number };

function compressWorld(world: WorldState): Buffer {
  return zlib.gzipSync(Buffer.from(JSON.stringify(world)), { level: 1 });
}

function decompressWorld(buffer: Buffer): WorldState {
  return JSON.parse(zlib.gunzipSync(buffer).toString("utf-8")) as WorldState;
}

const SAVE_DIR = (function() {
  const cwd = process.cwd();
  if (cwd.endsWith(path.join("apps", "api")) || cwd.endsWith("apps/api") || cwd.endsWith("apps\\api")) {
    return path.join(cwd, "data", "save");
  }
  return path.join(cwd, "apps", "api", "data", "save");
})();
const SLOT_FILE = (slotId: string) => path.join(SAVE_DIR, `${slotId}.json`);

export function freshWorld(): WorldState {
  const players = generatePlayerPool();
  const franchises = generateFranchises(players);
  return {
    players: Object.fromEntries(players.map((p) => [p.id, p])),
    franchises: Object.fromEntries(franchises.map((f) => [f.id, f])),
    careers: {},
    careerWorlds: {},
    auctions: {},
    matches: {},
    news: [],
    boardMeetings: {},
    leadershipMeetings: {},
    leadershipRelationships: {},
    standings: {},
    schedules: {},
    records: { highestTeamScore: null, bestBowlingFigures: null, mostRunsBatter: null, mostWicketsBowler: null },
    socialFeed: [],
    usedSocialTemplateIds: [],
  };
}

const MAX_ACTIVE_SESSIONS = 300; // Strictly fits within 512MB RAM free tier
const COLD_STORAGE_IDLE_MS = 3 * 60 * 1000; // 3 minutes idle -> compress to cold buffer
const SESSION_IDLE_TIMEOUT_MS = 25 * 60 * 1000; // 25 minutes idle -> evict from RAM (client vault hydrates on-demand)
const HEAP_PRESSURE_THRESHOLD_MB = 430; // Force compress all idle sessions
const HEAP_CRITICAL_THRESHOLD_MB = 460; // Evict oldest cold sessions to guarantee <512MB

class Store {
  private sessions = new Map<string, SessionRecord>();
  private defaultWorld: WorldState;
  private asyncLocalStorage = new AsyncLocalStorage<{ sessionKey: string; world: WorldState }>();

  constructor() {
    this.defaultWorld = freshWorld();
    if (fs.existsSync(SAVE_DIR)) {
      const loaded = this.loadSlotFromDisk("default");
      if (loaded) {
        this.defaultWorld = loaded;
      }
    }

    // Periodically maintain sessions (compress idle to cold, evict inactive)
    setInterval(() => {
      this.maintainSessions();
    }, 60 * 1000);
  }

  public getAsyncLocalStorage() {
    return this.asyncLocalStorage;
  }

  public hasSession(sessionKey: string): boolean {
    const cleanKey = sessionKey && sessionKey.trim() ? sessionKey.trim() : "default";
    return this.sessions.has(cleanKey);
  }

  public maintainSessions() {
    const now = Date.now();
    for (const [key, record] of this.sessions.entries()) {
      if (key === "default") continue;
      const idleTime = now - record.lastAccessed;

      // 1. Evict completely from RAM if idle > 25 minutes (client local vault will hydrate on return)
      if (idleTime > SESSION_IDLE_TIMEOUT_MS) {
        this.sessions.delete(key);
        continue;
      }

      // 2. Compress hot session to cold gzipped buffer if idle > 3 minutes
      if (record.type === "hot" && idleTime > COLD_STORAGE_IDLE_MS) {
        try {
          this.sessions.set(key, {
            type: "cold",
            buffer: compressWorld(record.world),
            lastAccessed: record.lastAccessed,
          });
        } catch (err) {
          console.warn(`[Store] Failed to compress idle session ${key}:`, err);
        }
      }
    }

    this.checkMemoryPressure();
  }

  public checkMemoryPressure() {
    try {
      const mem = process.memoryUsage();
      const heapUsedMb = mem.heapUsed / 1024 / 1024;

      if (heapUsedMb > HEAP_PRESSURE_THRESHOLD_MB) {
        // Force-compress all hot sessions idle for >30s
        const now = Date.now();
        for (const [key, record] of this.sessions.entries()) {
          if (key === "default" || record.type !== "hot") continue;
          if (now - record.lastAccessed > 30 * 1000) {
            try {
              this.sessions.set(key, {
                type: "cold",
                buffer: compressWorld(record.world),
                lastAccessed: record.lastAccessed,
              });
            } catch {}
          }
        }
      }

      // Critical memory relief: evict oldest cold sessions if near 460MB
      const updatedHeapMb = process.memoryUsage().heapUsed / 1024 / 1024;
      if (updatedHeapMb > HEAP_CRITICAL_THRESHOLD_MB) {
        const coldSessions = Array.from(this.sessions.entries())
          .filter(([k, r]) => k !== "default" && r.type === "cold")
          .sort((a, b) => a[1].lastAccessed - b[1].lastAccessed);

        for (let i = 0; i < Math.min(15, coldSessions.length); i++) {
          this.sessions.delete(coldSessions[i][0]);
        }
      }
    } catch {}
  }

  private evictOldestSessionIfNeeded() {
    if (this.sessions.size < MAX_ACTIVE_SESSIONS) return;

    // Find and evict the oldest accessed non-default session
    let oldestKey: string | null = null;
    let oldestTime = Infinity;

    for (const [key, record] of this.sessions.entries()) {
      if (key !== "default" && record.lastAccessed < oldestTime) {
        oldestTime = record.lastAccessed;
        oldestKey = key;
      }
    }

    if (oldestKey) {
      this.sessions.delete(oldestKey);
    }
  }

  public getOrCreateWorld(sessionKey: string): WorldState {
    const cleanKey = sessionKey && sessionKey.trim() ? sessionKey.trim() : "default";
    const existing = this.sessions.get(cleanKey);
    if (existing) {
      existing.lastAccessed = Date.now();
      if (existing.type === "cold") {
        // Transparent decompression in 3-5ms
        const world = decompressWorld(existing.buffer);
        reconcileDomesticProspectNames(world);
        const hotRecord: SessionRecord = { type: "hot", world, lastAccessed: Date.now() };
        this.sessions.set(cleanKey, hotRecord);
        return world;
      }
      return existing.world;
    }

    // If "default" or matches a disk slot
    if (cleanKey === "default") {
      this.sessions.set("default", { type: "hot", world: this.defaultWorld, lastAccessed: Date.now() });
      return this.defaultWorld;
    }

    // If a saved slot exists on disk for this key, hydrate from disk
    const fromDisk = this.loadSlotFromDisk(cleanKey);
    if (fromDisk) {
      this.sessions.set(cleanKey, { type: "hot", world: fromDisk, lastAccessed: Date.now() });
      return fromDisk;
    }

    // Evict oldest session if at maximum capacity before creating a new one
    this.evictOldestSessionIfNeeded();
    this.checkMemoryPressure();

    // Create fresh independent world state for this session/career
    const world = freshWorld();
    this.sessions.set(cleanKey, { type: "hot", world, lastAccessed: Date.now() });
    return world;
  }

  public setSessionWorld(sessionKey: string, world: WorldState) {
    reconcileDomesticProspectNames(world);
    const cleanKey = sessionKey && sessionKey.trim() ? sessionKey.trim() : "default";
    if (!this.sessions.has(cleanKey)) {
      this.evictOldestSessionIfNeeded();
    }
    this.sessions.set(cleanKey, { type: "hot", world, lastAccessed: Date.now() });
    if (cleanKey === "default") {
      this.defaultWorld = world;
    }
  }

  public getActiveSessionKey(): string {
    return this.asyncLocalStorage.getStore()?.sessionKey ?? "default";
  }

  // Current active world context for the request
  public get world(): WorldState {
    const storeContext = this.asyncLocalStorage.getStore();
    if (storeContext?.world) {
      return storeContext.world;
    }
    return this.defaultWorld;
  }

  // -- raw accessors ---------------------------------------------------
  get players() { return this.world.players; }
  get franchises() { return this.world.franchises; }
  get careers() { return this.world.careers; }
  get careerWorlds() { return this.world.careerWorlds ??= {}; }
  get auctions() { return this.world.auctions; }
  get matches() { return this.world.matches; }
  get news() { return this.world.news; }
  get boardMeetings() { return this.world.boardMeetings; }
  get leadershipMeetings() { return this.world.leadershipMeetings ??= {}; }
  get leadershipRelationships() { return this.world.leadershipRelationships ??= {}; }
  get standings() { return this.world.standings; }
  get schedules() { return this.world.schedules; }
  get records() { return this.world.records; }
  get socialFeed() { return this.world.socialFeed || []; }
  get usedSocialTemplateIds() { return this.world.usedSocialTemplateIds || []; }

  playerList(): Player[] { return Object.values(this.world.players); }
  franchiseList(): Franchise[] { return Object.values(this.world.franchises); }

  // -- save-system interface (§18) -------------------------------------
  private loadSlotFromDisk(slotId: string): WorldState | null {
    const file = SLOT_FILE(slotId);
    if (!fs.existsSync(file)) return null;
    try {
      const world = JSON.parse(fs.readFileSync(file, "utf-8")) as WorldState;
      reconcileDomesticProspectNames(world);
      return world;
    } catch {
      return null;
    }
  }

  persist() {
    const sessionKey = this.getActiveSessionKey();
    const record = this.sessions.get(sessionKey);
    if (record) {
      record.lastAccessed = Date.now();
    }

    // Optional local disk persist if running in dev environment
    if (process.env.NODE_ENV !== "production") {
      try {
        if (!fs.existsSync(SAVE_DIR)) fs.mkdirSync(SAVE_DIR, { recursive: true });
        const filePath = SLOT_FILE(sessionKey === "default" ? "default" : sessionKey);
        const tempPath = `${filePath}.tmp`;
        fs.writeFileSync(tempPath, JSON.stringify(this.world, null, 2));
        fs.renameSync(tempPath, filePath);
      } catch {
        // Safe ignore on readonly/ephemeral environments
      }
    }
  }

  resetWorld() {
    const sessionKey = this.getActiveSessionKey();
    const fresh = freshWorld();
    this.setSessionWorld(sessionKey, fresh);
    const storeContext = this.asyncLocalStorage.getStore();
    if (storeContext) {
      storeContext.world = fresh;
    }
    this.persist();
  }

  resetPlayerSeasonStats(seasonNumber = 1) {
    for (const p of Object.values(this.world.players)) {
      p.currentSeasonStats = createEmptySeasonStats(seasonNumber);
    }
    this.persist();
  }

  exportWorld(sessionKey?: string): WorldState {
    const targetKey = sessionKey ?? this.getActiveSessionKey();
    const target = this.sessions.get(targetKey);
    if (target) {
      if (target.type === "cold") {
        return JSON.parse(JSON.stringify(decompressWorld(target.buffer)));
      }
      return JSON.parse(JSON.stringify(target.world));
    }
    return JSON.parse(JSON.stringify(this.world));
  }

  importWorld(sessionKey: string, importedWorld: WorldState): boolean {
    if (!importedWorld || typeof importedWorld !== "object" || !importedWorld.players || !importedWorld.franchises) {
      return false;
    }
    this.setSessionWorld(sessionKey, importedWorld);
    const context = this.asyncLocalStorage.getStore();
    if (context?.sessionKey === sessionKey) context.world = importedWorld;
    return true;
  }

  replaceWorld(world: WorldState) {
    reconcileDomesticProspectNames(world);
    // Materialize committed lifecycle facts once; private ownership reviews stay private.
    world.news ||= [];
    world.socialFeed ||= [];
    world.socialFeed = world.socialFeed.filter(post => !post.id.startsWith("career-event:"));
    world.socialPublishedIds ||= Object.fromEntries(world.socialFeed.map(post => [post.id, true] as const));
    world.boardMeetings ||= {};
    world.leadershipMeetings ||= {};
    world.leadershipRelationships ||= {};
    for (const [careerId, lifecycle] of Object.entries(world.careerWorlds || {})) {
      for (const event of lifecycle.events) {
        const id = `career-event:${event.id}`;
        const createdAt = `${lifecycle.calendarDate}T12:00:00.000Z`;
        if (event.visibility === "public") {
          if (!world.news.some((n) => n.id === id)) world.news.unshift({
            id, seasonNumber: event.seasonNumber, headline: event.title, body: event.body,
            tone: "Neutral", relatedFranchiseId: event.franchiseId || null,
            relatedPlayerId: event.playerId || null, createdAt,
          });
          const post = projectCareerSocialPost(event, world.franchises, careerId, world.players);
          if (post) {
            const existingIndex = world.socialFeed.findIndex(existing => existing.id === post.id);
            if (existingIndex < 0 && !world.socialPublishedIds[post.id]) world.socialFeed.unshift(post);
            else if (existingIndex >= 0 && !world.socialFeed[existingIndex].sourceEventId) world.socialFeed[existingIndex] = post;
            world.socialPublishedIds[post.id] = true;
          }
        }
      }
      for (const bulletin of lifecycle.universe?.calendar?.bulletins || []) {
        const post = projectCareerBulletinPost(bulletin, careerId, world.players);
        if (!post) continue;
        if (!world.socialPublishedIds[post.id]) { world.socialFeed.unshift(post); world.socialPublishedIds[post.id] = true; }
      }
    }
    if (world.socialFeed.length > 5000) world.socialFeed.length = 5000;
    this.setSessionWorld(this.getActiveSessionKey(), world);
    const context = this.asyncLocalStorage.getStore();
    if (context) context.world = world;
    this.persist();
  }
}

export const store = new Store();
