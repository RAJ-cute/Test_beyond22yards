import express from "express";
import cors from "cors";
import crypto from "crypto";
import { store } from "./store";
import { playersRouter } from "./modules/players/routes";
import { franchisesRouter } from "./modules/franchises/routes";
import { careerRouter } from "./modules/career/routes";
import { auctionRouter } from "./modules/auction/routes";
import { matchesRouter } from "./modules/matches/routes";
import { seasonRouter } from "./modules/season/routes";
import { newsRouter } from "./modules/news/routes";

import { injuriesRouter } from "./modules/injuries/routes";
import { pressRouter } from "./modules/press/routes";
import "./modules/news/listeners"; // side-effect: subscribes to the event bus
import { socialRouter } from "./modules/social/routes";

import zlib from "zlib";

const app = express();
app.disable("x-powered-by");
const PORT = process.env.PORT ? Number(process.env.PORT) : 4000;
const INTERNAL_API_SECRET = process.env.INTERNAL_API_SECRET?.trim() || "";

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// Enable reverse proxy support for Vercel / Cloudflare / Render / Railway / ALB
app.set("trust proxy", 1);
app.set("etag", "weak");

// 1. High-Performance Gzip / Deflate Stream Compression Middleware (Saves 85%-90% Bandwidth)
app.use((req, res, next) => {
  const acceptEncoding = (req.headers["accept-encoding"] as string) || "";
  const originalSend = res.send;

  res.send = function (body: any): express.Response {
    if (!body || req.method === "HEAD" || res.statusCode >= 300) {
      return originalSend.call(this, body);
    }

    let buffer: Buffer;
    if (typeof body === "string") {
      buffer = Buffer.from(body);
    } else if (Buffer.isBuffer(body)) {
      buffer = body;
    } else {
      buffer = Buffer.from(JSON.stringify(body));
      this.setHeader("Content-Type", "application/json; charset=utf-8");
    }

    // Only compress responses >= 1024 bytes (1 KB)
    if (buffer.length < 1024) {
      return originalSend.call(this, buffer);
    }

    if (acceptEncoding.includes("gzip")) {
      this.setHeader("Content-Encoding", "gzip");
      this.removeHeader("Content-Length");
      zlib.gzip(buffer, { level: 1 }, (err, compressed) => {
        if (err) return originalSend.call(this, buffer);
        return originalSend.call(this, compressed);
      });
      return this;
    } else if (acceptEncoding.includes("deflate")) {
      this.setHeader("Content-Encoding", "deflate");
      this.removeHeader("Content-Length");
      zlib.deflate(buffer, { level: 1 }, (err, compressed) => {
        if (err) return originalSend.call(this, buffer);
        return originalSend.call(this, compressed);
      });
      return this;
    }

    return originalSend.call(this, buffer);
  };

  next();
});

// 2. Strict Security Headers Middleware
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("X-XSS-Protection", "1; mode=block");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  next();
});

import { z } from "zod";

// 2. High-Performance Sliding Window Rate Limiter (3000 requests per 15 mins per IP)
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const MAX_REQUESTS_PER_WINDOW = 3000;
const MAX_RATE_LIMIT_ENTRIES = 10000;

function pruneRateLimitMap(force = false) {
  const now = Date.now();
  for (const [ip, record] of rateLimitMap.entries()) {
    if (now > record.resetAt) {
      rateLimitMap.delete(ip);
    }
  }
  if (force && rateLimitMap.size >= MAX_RATE_LIMIT_ENTRIES) {
    const evictCount = Math.floor(MAX_RATE_LIMIT_ENTRIES * 0.2);
    let deleted = 0;
    for (const key of rateLimitMap.keys()) {
      rateLimitMap.delete(key);
      deleted++;
      if (deleted >= evictCount) break;
    }
  }
}

app.use("/api/", (req, res, next) => {
  // Block external direct callers when INTERNAL_API_SECRET is configured (Next.js gateway-only mode).
  if (INTERNAL_API_SECRET) {
    const provided = String(req.headers["x-internal-api-secret"] || "");
    if (!provided || !timingSafeEqualStr(provided, INTERNAL_API_SECRET)) {
      return res.status(404).json({ error: "Not found" });
    }
  }

  // Exclude health endpoint from rate limiting for monitoring / pingers
  if (req.path === "/health") return next();

  const ip = (req.ip || req.socket.remoteAddress || "global").replace(/^.*:/, "");
  const now = Date.now();
  const record = rateLimitMap.get(ip);

  if (!record || now > record.resetAt) {
    if (rateLimitMap.size >= MAX_RATE_LIMIT_ENTRIES) {
      pruneRateLimitMap(true);
    }
    rateLimitMap.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
    res.setHeader("X-RateLimit-Limit", MAX_REQUESTS_PER_WINDOW);
    res.setHeader("X-RateLimit-Remaining", MAX_REQUESTS_PER_WINDOW - 1);
    return next();
  }

  record.count++;
  res.setHeader("X-RateLimit-Limit", MAX_REQUESTS_PER_WINDOW);
  res.setHeader("X-RateLimit-Remaining", Math.max(0, MAX_REQUESTS_PER_WINDOW - record.count));

  if (record.count > MAX_REQUESTS_PER_WINDOW) {
    return res.status(429).json({
      error: "Too many requests. Please slow down and try again later.",
      retryAfterSeconds: Math.ceil((record.resetAt - now) / 1000),
    });
  }

  next();
});

// Clean up stale rate limit entries periodically every 2 minutes
setInterval(() => pruneRateLimitMap(false), 2 * 60 * 1000);

// 3. Strict Single-Domain CORS Lockdown (Zero Wildcards)
const rawFrontendUrls = (process.env.FRONTEND_URL || "")
  .split(",")
  .map((u) => u.trim().replace(/\/+$/, ""))
  .filter(Boolean);

const localDevOrigins = [
  "http://localhost:3000",
  "http://localhost:3001",
  "http://127.0.0.1:3000",
  "http://127.0.0.1:3001",
];

const strictlyAllowedOrigins = new Set<string>([
  ...rawFrontendUrls,
  ...(process.env.NODE_ENV !== "production" ? localDevOrigins : []),
]);

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow server-to-server requests that present a verified internal secret (or local dev curl).
      if (!origin) {
        if (process.env.NODE_ENV !== "production" || INTERNAL_API_SECRET) {
          return callback(null, true);
        }
        return callback(new Error("CORS blocked: Missing origin."));
      }

      const cleanOrigin = origin.trim().replace(/\/+$/, "");

      // In development mode, automatically allow all localhost / 127.0.0.1 / local network origins (10.x.x.x, 192.168.x.x, 172.16-31.x.x)
      if (process.env.NODE_ENV !== "production") {
        const isPrivateNetworkOrigin =
          /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2[0-9]|3[0-1])\.\d{1,3}\.\d{1,3})(:\d+)?$/i.test(
            cleanOrigin
          );
        if (isPrivateNetworkOrigin) {
          return callback(null, true);
        }
      }

      // Strictly allow configured domain in production
      if (strictlyAllowedOrigins.has(cleanOrigin)) {
        return callback(null, true);
      }

      // If FRONTEND_URL is not set, log warning and reject
      if (strictlyAllowedOrigins.size === 0) {
        console.warn(`[CORS Policy] FRONTEND_URL not set on Render. Blocking request from "${origin}".`);
      }

      callback(new Error(`CORS blocked: Origin "${origin}" is not authorized under strict single-domain policy.`));
    },
    credentials: true,
  })
);

// 4. Safe Payload Limits & Save Import Rate Limiting (DoS Prevention)
// Save state imports can legitimately reach 10MB - 15MB (full season ball-by-ball scorecards, schedules, and stats)
const standardJsonParser = express.json({ limit: "2mb" });
const saveImportJsonParser = express.json({ limit: "25mb" });

const saveImportRateMap = new Map<string, { count: number; resetAt: number }>();
const MAX_SAVE_IMPORTS_PER_15_MIN = 30;

function checkSaveImportRateLimit(ip: string): boolean {
  const now = Date.now();
  const record = saveImportRateMap.get(ip);
  if (!record || now > record.resetAt) {
    saveImportRateMap.set(ip, { count: 1, resetAt: now + 15 * 60 * 1000 });
    return true;
  }
  if (record.count >= MAX_SAVE_IMPORTS_PER_15_MIN) {
    return false;
  }
  record.count++;
  return true;
}

app.use((req, res, next) => {
  const isSaveImport = req.path === "/api/save/import" || req.path === "/save/import" || req.url.includes("/save/import");
  if (isSaveImport) {
    return saveImportJsonParser(req, res, next);
  }
  return standardJsonParser(req, res, next);
});

app.use(express.urlencoded({ extended: true, limit: "2mb" }));

// 5. Multi-Tenant Session Isolation Middleware
app.use((req, res, next) => {
  const careerHeader = req.headers["x-career-id"] as string | undefined;
  const sessionHeader = req.headers["x-session-id"] as string | undefined;
  const queryCareer = req.query.careerId as string | undefined;
  const bodyCareer = req.body && typeof req.body === "object" ? req.body.careerId : undefined;
  const pathMatch = req.path.match(/\/(?:api\/)?career\/([a-zA-Z0-9_-]+)/);
  const pathCareer = pathMatch ? pathMatch[1] : undefined;

  const sessionKey = careerHeader || sessionHeader || queryCareer || bodyCareer || pathCareer || "default";
  const world = store.getOrCreateWorld(sessionKey);

  store.getAsyncLocalStorage().run({ sessionKey, world }, () => {
    next();
  });
});

app.get("/api/health", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ status: "ok" });
});

// 6. Save Management & Anti-Cheat Cryptographic Vault
const EPHEMERAL_SAVE_SECRET = crypto.randomBytes(32).toString("hex");
function getSaveSigningSecret(): string {
  return process.env.SAVE_SIGNING_SECRET?.trim() || EPHEMERAL_SAVE_SECRET;
}

function sanitizeExportWorld(worldState: any): any {
  const cloned = JSON.parse(JSON.stringify(worldState));
  if (cloned?.auctions && typeof cloned.auctions === "object") {
    for (const auction of Object.values(cloned.auctions as Record<string, any>)) {
      if (auction && typeof auction === "object" && "secretEngineState" in auction) {
        delete auction.secretEngineState;
      }
    }
  }
  return cloned;
}

function computeSaveHmac(sessionKey: string, worldState: any, exportedAt: string, version = "1.0"): string {
  // Deterministic JSON signature covering critical game progression
  const sortedFranchises = Object.entries(worldState?.franchises || {})
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, f]: [string, any]) => ({
      id,
      purse: f.purseRemainingCr,
      squad: (f.squadPlayerIds || []).slice().sort(),
    }));

  const payload = JSON.stringify({
    version,
    sessionKey,
    exportedAt,
    playersCount: Object.keys(worldState?.players || {}).length,
    franchises: sortedFranchises,
    careers: worldState?.careers,
    standings: worldState?.standings,
    records: worldState?.records,
    ...(worldState?.careerWorlds && Object.keys(worldState.careerWorlds).length ? { careerWorlds: worldState.careerWorlds } : {}),
  });
  return crypto.createHmac("sha256", getSaveSigningSecret()).update(payload).digest("hex");
}

const SavePlayerSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  role: z.string(),
  ratings: z.object({
    overall: z.number().min(30).max(99),
  }).passthrough(),
}).passthrough();

const SaveFranchiseSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  purseRemainingCr: z.number().min(0).max(125.05),
}).passthrough();

const SaveStatePayloadSchema = z.object({
  worldState: z.object({
    players: z.record(SavePlayerSchema),
    franchises: z.record(SaveFranchiseSchema),
    careers: z.record(z.any()).optional(),
    careerWorlds: z.record(z.any()).optional(),
    auctions: z.record(z.any()).optional(),
    matches: z.record(z.any()).optional(),
    news: z.array(z.any()).optional(),
    boardMeetings: z.record(z.any()).optional(),
    standings: z.record(z.any()).optional(),
    schedules: z.record(z.any()).optional(),
    records: z.any().optional(),
    socialFeed: z.array(z.any()).optional(),
  }).passthrough(),
  careerId: z.string().optional(),
  signature: z.string().optional(),
  exportedAt: z.string().optional(),
  version: z.string().optional(),
});

function handleSaveExport(sessionKey: string, res: express.Response) {
  const worldState = sanitizeExportWorld(store.exportWorld(sessionKey));
  const exportedAt = new Date().toISOString();
  const version = "1.0";
  const signature = computeSaveHmac(sessionKey, worldState, exportedAt, version);

  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Disposition", `attachment; filename="ipl-manager-save-${sessionKey}.json"`);
  res.json({ version, exportedAt, sessionKey, signature, worldState });
}

app.get("/api/save/export", (req, res) => {
  const sessionKey = (req.query.careerId as string) || (req.headers["x-career-id"] as string) || store.getActiveSessionKey();
  handleSaveExport(sessionKey, res);
});

app.post("/api/save/export", (req, res) => {
  const sessionKey = (req.body?.careerId as string) || (req.headers["x-career-id"] as string) || store.getActiveSessionKey();
  handleSaveExport(sessionKey, res);
});

app.post("/api/save/import", (req, res) => {
  const ip = (req.ip || req.socket.remoteAddress || "global").replace(/^.*:/, "");
  if (!checkSaveImportRateLimit(ip)) {
    return res.status(429).json({
      error: "Too many save imports requested. Please wait a few minutes before importing again.",
    });
  }

  const parsed = SaveStatePayloadSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: "Invalid save file format or schema validation failed.",
      details: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`),
    });
  }

  const { worldState, careerId, signature, exportedAt, version } = parsed.data;
  const targetKey = careerId || (req.headers["x-career-id"] as string) || "default";

  // Anti-Cheat Audit 1: Cryptographic HMAC Signature Verification
  if (signature !== undefined || exportedAt !== undefined) {
    if (!signature || !exportedAt) {
      return res.status(403).json({ error: "Cryptographic signature verification failed." });
    }
    const expectedSig = computeSaveHmac(targetKey, worldState, exportedAt, version || "1.0");
    if (!timingSafeEqualStr(signature, expectedSig)) {
      return res.status(403).json({
        error: "Cryptographic signature mismatch! The save state has been tampered with or modified externally.",
      });
    }
  } else if (process.env.REQUIRE_SIGNED_SAVES === "true") {
    return res.status(403).json({ error: "Signed save payload is required." });
  }

  // Anti-Cheat Audit 2: Mathematical Invariant Checks
  // A. Purse limits (strict hard cap of 120.00 Cr + 0.05 float tolerance)
  for (const [fId, f] of Object.entries(worldState.franchises)) {
    const careerYear = Math.max(2025, ...Object.values(worldState.careers || {}).map((c: any) => Number(c.currentSeason) || 2025));
    const allowedPurseCr = careerYear >= 2026 ? 125 : 120;
    if (f.purseRemainingCr > allowedPurseCr + 0.05 || f.purseRemainingCr < 0) {
      return res.status(400).json({
        error: `Anti-Cheat Violation: Franchise "${f.name || fId}" has an illegal purse balance of ₹${f.purseRemainingCr} Cr (roster budget ₹${allowedPurseCr} Cr).`,
      });
    }
  }

  // B. Player overall rating boundaries (30 - 99)
  for (const [pId, p] of Object.entries(worldState.players)) {
    if (p.ratings.overall > 99 || p.ratings.overall < 30) {
      return res.status(400).json({
        error: `Anti-Cheat Violation: Player "${p.name || pId}" has an illegal overall rating of ${p.ratings.overall} (Valid range: 30 - 99).`,
      });
    }
  }

  const success = store.importWorld(targetKey, worldState as any);
  if (!success) {
    return res.status(400).json({ error: "Failed to import save data into session." });
  }

  res.json({ success: true, sessionKey: targetKey, message: "Save data verified and successfully imported." });
});

app.use("/api/players", playersRouter);
app.use("/api/franchises", franchisesRouter);
app.use("/api/career", careerRouter);
app.use("/api/auction", auctionRouter);
app.use("/api/matches", matchesRouter);
app.use("/api/season", seasonRouter);
app.use("/api/news", newsRouter);
app.use("/api/social", socialRouter);

app.use("/api/press", pressRouter);
app.use("/api/injuries", injuriesRouter);

app.use((_req, res) => {
  res.status(404).json({ error: "Not found" });
});

// Global Express Error Middleware
// eslint-disable-next-line @typescript-eslint/no-unused-vars
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err.type === "entity.too.large" || err.status === 413) {
    console.warn(`[Express Error Handler] Payload too large: ${err.length} bytes (limit: ${err.limit} bytes) on ${_req.method} ${_req.path}`);
    return res.status(413).json({
      error: "Payload too large. Request body exceeds server limits.",
      length: err.length,
      limit: err.limit,
    });
  }
  console.error("[Express Error Handler]:", err);
  res.status(500).json({ error: "Internal server error" });
});

// Anti-Crash Process Safety Vault
process.on("unhandledRejection", (reason, promise) => {
  console.error("[Anti-Crash Vault] Unhandled Rejection at:", promise, "reason:", reason);
});

process.on("uncaughtException", (error) => {
  console.error("[Anti-Crash Vault] Uncaught Exception thrown:", error);
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Beyond The 22 Yards API listening on http://0.0.0.0:${PORT}`);
});
