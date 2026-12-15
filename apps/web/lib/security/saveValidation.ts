import crypto from "node:crypto";
import { getSaveSigningSecret, timingSafeEqualStr } from "./serverSession";

const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function hasDangerousKeys(value: unknown, depth = 0): boolean {
  if (depth > 25 || !value || typeof value !== "object") return false;
  if (Array.isArray(value)) {
    return value.some((item) => hasDangerousKeys(item, depth + 1));
  }
  const keys = Object.keys(value as Record<string, unknown>);
  for (const key of keys) {
    if (DANGEROUS_KEYS.has(key)) return true;
    if (hasDangerousKeys((value as Record<string, unknown>)[key], depth + 1)) return true;
  }
  return false;
}

/**
 * Deep-clone world state for export while stripping confidential AI auction internals.
 */
export function sanitizeWorldStateForExport<T extends Record<string, any>>(world: T): T {
  const cloned = JSON.parse(JSON.stringify(world)) as T;
  if (cloned && typeof cloned === "object" && cloned.auctions && typeof cloned.auctions === "object") {
    for (const auction of Object.values(cloned.auctions as Record<string, any>)) {
      if (auction && typeof auction === "object" && "secretEngineState" in auction) {
        delete auction.secretEngineState;
      }
    }
  }
  return cloned;
}

export function computeSaveHmac(sessionKey: string, worldState: any, exportedAt: string, version = "1.0"): string {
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

export function verifySaveHmac(
  sessionKey: string,
  worldState: any,
  exportedAt: string,
  version: string,
  signature: string
): boolean {
  if (!signature || !exportedAt || typeof signature !== "string" || typeof exportedAt !== "string") {
    return false;
  }
  const expected = computeSaveHmac(sessionKey, worldState, exportedAt, version || "1.0");
  return timingSafeEqualStr(signature, expected);
}

export function validateSaveImportBody(body: Record<string, any>, targetCareerId: string): { ok: true } | { ok: false; status: number; error: string } {
  if (!body || typeof body !== "object" || hasDangerousKeys(body)) {
    return { ok: false, status: 400, error: "Invalid save payload." };
  }

  const { worldState, signature, exportedAt, version } = body;
  if (!worldState || typeof worldState !== "object" || Array.isArray(worldState)) {
    return { ok: false, status: 400, error: "Invalid save file format: missing world state." };
  }

  // If a signature or timestamp is present, verify both strictly using timing-safe comparison.
  if (signature !== undefined || exportedAt !== undefined) {
    if (typeof signature !== "string" || typeof exportedAt !== "string" || !verifySaveHmac(targetCareerId, worldState, exportedAt, String(version || "1.0"), signature)) {
      return { ok: false, status: 403, error: "Cryptographic signature mismatch! Save state verification failed." };
    }
  } else if (process.env.REQUIRE_SIGNED_SAVES === "true") {
    return { ok: false, status: 403, error: "Signed save payload is required." };
  }

  const playersList = Array.isArray(worldState.players)
    ? worldState.players
    : worldState.players && typeof worldState.players === "object"
      ? Object.values(worldState.players)
      : [];

  const franchisesList = Array.isArray(worldState.franchises)
    ? worldState.franchises
    : worldState.franchises && typeof worldState.franchises === "object"
      ? Object.values(worldState.franchises)
      : [];

  if (playersList.length === 0 || franchisesList.length === 0) {
    return { ok: false, status: 400, error: "Invalid save file: missing players or franchises." };
  }

  const careerYear = Math.max(
    2025,
    ...Object.values(worldState.careers || {}).map((c: any) => Number(c?.currentSeason) || 2025)
  );
  const allowedPurseCr = careerYear >= 2026 ? 125 : 120;

  for (const f of franchisesList as any[]) {
    if (!f || typeof f.id !== "string" || !f.id || typeof f.name !== "string" || !f.name) {
      return { ok: false, status: 400, error: "Invalid franchise record in save file." };
    }
    if (typeof f.purseRemainingCr !== "number" || !Number.isFinite(f.purseRemainingCr) || f.purseRemainingCr < 0 || f.purseRemainingCr > allowedPurseCr + 0.05) {
      return { ok: false, status: 400, error: `Anti-Cheat Violation: Franchise "${f.name}" has an illegal purse balance.` };
    }
  }

  for (const p of playersList as any[]) {
    if (!p || typeof p.id !== "string" || !p.id || typeof p.name !== "string" || !p.name) {
      return { ok: false, status: 400, error: "Invalid player record in save file." };
    }
    const overall = p?.ratings?.overall;
    if (typeof overall !== "number" || !Number.isFinite(overall) || overall < 30 || overall > 99) {
      return { ok: false, status: 400, error: `Anti-Cheat Violation: Player "${p.name}" has an illegal overall rating.` };
    }
  }

  return { ok: true };
}
