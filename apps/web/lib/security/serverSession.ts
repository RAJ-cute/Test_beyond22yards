import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const SESSION_COOKIE_NAME = "ifm_sid";
export const CSRF_COOKIE_NAME = "ifm_csrf";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_CAREERS_PER_SESSION = 25;

export interface SessionPayload {
  sid: string;
  careers: string[];
  iat: number;
  exp: number;
}

const g = globalThis as unknown as {
  __ifmSessionSecret?: string;
  __ifmSaveSecret?: string;
  __ifmInternalSecret?: string;
  __ifmRateBuckets?: Map<string, Map<string, { count: number; resetAt: number }>>;
};

function getOrCreateRuntimeSecret(envKey: string, cacheKey: "__ifmSessionSecret" | "__ifmSaveSecret" | "__ifmInternalSecret", devFileName: string): string {
  const fromEnv = process.env[envKey]?.trim();
  if (fromEnv) return fromEnv;

  if (g[cacheKey]) return g[cacheKey]!;

  if (process.env.NODE_ENV !== "production") {
    try {
      const secretPath = path.join(os.tmpdir(), devFileName);
      if (fs.existsSync(secretPath)) {
        const stored = fs.readFileSync(secretPath, "utf8").trim();
        if (stored.length >= 32) {
          g[cacheKey] = stored;
          return stored;
        }
      }
      const generated = crypto.randomBytes(32).toString("hex");
      fs.writeFileSync(secretPath, generated, { mode: 0o600 });
      g[cacheKey] = generated;
      return generated;
    } catch {
      // Fallback to in-memory random secret if tmpdir is read-only
    }
  }

  const ephemeral = crypto.randomBytes(32).toString("hex");
  g[cacheKey] = ephemeral;
  return ephemeral;
}

export function getSessionSecret(): string {
  return getOrCreateRuntimeSecret("SESSION_SECRET", "__ifmSessionSecret", ".ifm-dev-session-secret");
}

export function getSaveSigningSecret(): string {
  const fromEnv = process.env.SAVE_SIGNING_SECRET?.trim();
  if (fromEnv) return fromEnv;
  return getOrCreateRuntimeSecret("SESSION_SECRET", "__ifmSaveSecret", ".ifm-dev-save-secret");
}

export function getInternalGatewaySecret(): string {
  return getOrCreateRuntimeSecret("INTERNAL_API_SECRET", "__ifmInternalSecret", ".ifm-dev-internal-secret");
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function hmacSign(data: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(data).digest("base64url");
}

export function createSessionPayload(sid?: string, careers: string[] = []): SessionPayload {
  const now = Date.now();
  return {
    sid: sid || crypto.randomBytes(16).toString("hex"),
    careers: Array.from(new Set(careers.filter((c) => typeof c === "string" && c.length > 0))).slice(-MAX_CAREERS_PER_SESSION),
    iat: now,
    exp: now + SESSION_TTL_MS,
  };
}

export function signSessionToken(payload: SessionPayload): string {
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = hmacSign(body, getSessionSecret());
  return `${body}.${sig}`;
}

export function verifySessionToken(token: string | undefined | null): SessionPayload | null {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;

  const expectedSig = hmacSign(body, getSessionSecret());
  if (!timingSafeEqualStr(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as SessionPayload;
    if (!parsed || typeof parsed.sid !== "string" || !Array.isArray(parsed.careers)) return null;
    if (typeof parsed.exp !== "number" || Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function createCsrfToken(): string {
  return crypto.randomBytes(24).toString("base64url");
}

export function checkRateLimit(bucketName: string, key: string, maxRequests: number, windowMs: number): { allowed: boolean; retryAfterSec: number } {
  const buckets = (g.__ifmRateBuckets ??= new Map());
  let bucket = buckets.get(bucketName);
  if (!bucket) {
    bucket = new Map();
    buckets.set(bucketName, bucket);
  }

  const now = Date.now();
  if (bucket.size > 5000) {
    for (const [k, v] of bucket.entries()) {
      if (now > v.resetAt) bucket.delete(k);
    }
    if (bucket.size > 5000) {
      let removed = 0;
      for (const k of bucket.keys()) {
        bucket.delete(k);
        if (++removed >= 1000) break;
      }
    }
  }

  const record = bucket.get(key);
  if (!record || now > record.resetAt) {
    bucket.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }

  record.count++;
  if (record.count > maxRequests) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((record.resetAt - now) / 1000)) };
  }
  return { allowed: true, retryAfterSec: 0 };
}
