import zlib from "node:zlib";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  computeSaveHmac,
  sanitizeWorldStateForExport,
  verifySaveHmac,
} from "../security/saveValidation";
import type { ServerCareerWorld } from "../serverCareerWorld";

const SAVE_BUCKET = "career-saves";
const CAREER_ID_RE = /^[a-zA-Z0-9_-]{3,64}$/;

export interface CloudCareerSummary {
  id: string;
  managerName: string;
  franchiseId: string | null;
  franchiseName: string | null;
  currentSeason: number;
  phase: string;
  revision: number;
  updatedAt: string;
}

export function isValidCareerId(careerId: string): boolean {
  return CAREER_ID_RE.test(careerId);
}

export function getStoragePath(userId: string, careerId: string): string {
  return `${userId}/${careerId}.json.gz`;
}

export async function listUserCloudCareers(
  supabase: SupabaseClient,
  userId: string
): Promise<CloudCareerSummary[]> {
  const { data, error } = await supabase
    .from("careers")
    .select("id, manager_name, franchise_id, franchise_name, current_season, phase, revision, updated_at")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false })
    .limit(25);

  if (error || !data) {
    throw new Error(error?.message || "Failed to list cloud careers");
  }

  return data.map((row: any) => ({
    id: String(row.id),
    managerName: String(row.manager_name || "Manager"),
    franchiseId: row.franchise_id ? String(row.franchise_id) : null,
    franchiseName: row.franchise_name ? String(row.franchise_name) : null,
    currentSeason: Number(row.current_season || 2027),
    phase: String(row.phase || "onboarding"),
    revision: Number(row.revision || 1),
    updatedAt: String(row.updated_at),
  }));
}

export async function saveCareerToCloud(
  supabase: SupabaseClient,
  userId: string,
  careerId: string,
  worldState: ServerCareerWorld
): Promise<CloudCareerSummary> {
  if (!isValidCareerId(careerId)) {
    throw new Error("Invalid careerId");
  }

  const career = worldState.careers?.[careerId];
  if (!career) {
    throw new Error("Career state not found for cloud save");
  }

  const lifecycle = worldState.careerWorlds?.[careerId];
  const franchise = career.currentFranchiseId
    ? worldState.franchises?.[career.currentFranchiseId]
    : undefined;

  const exportedAt = new Date().toISOString();
  const version = "1.0";
  const sanitized = sanitizeWorldStateForExport(worldState);
  const signature = computeSaveHmac(careerId, sanitized, exportedAt, version);

  const envelope = {
    version,
    exportedAt,
    sessionKey: careerId,
    signature,
    worldState: sanitized,
  };

  const compressed = zlib.gzipSync(Buffer.from(JSON.stringify(envelope), "utf8"), { level: 6 });
  const storagePath = getStoragePath(userId, careerId);

  const { error: uploadError } = await supabase.storage
    .from(SAVE_BUCKET)
    .upload(storagePath, compressed, {
      contentType: "application/gzip",
      upsert: true,
    });

  if (uploadError) {
    throw new Error(`Cloud storage upload failed: ${uploadError.message}`);
  }

  const { data: existingRow } = await supabase
    .from("careers")
    .select("revision")
    .eq("id", careerId)
    .eq("user_id", userId)
    .maybeSingle();

  const nextRevision = existingRow ? Number(existingRow.revision || 1) + 1 : 1;
  const phase = lifecycle?.phase || (career.currentFranchiseId ? "preseason" : "onboarding");

  const { data: upserted, error: dbError } = await supabase
    .from("careers")
    .upsert(
      {
        id: careerId,
        user_id: userId,
        manager_name: String(career.managerName || "Manager").slice(0, 40),
        franchise_id: career.currentFranchiseId || null,
        franchise_name: franchise?.name || null,
        current_season: Number(career.currentSeason || 2027),
        phase,
        storage_path: storagePath,
        save_hmac: signature,
        revision: nextRevision,
        updated_at: exportedAt,
      },
      { onConflict: "id" }
    )
    .select("id, manager_name, franchise_id, franchise_name, current_season, phase, revision, updated_at")
    .single();

  if (dbError || !upserted) {
    throw new Error(`Cloud metadata save failed: ${dbError?.message || "Unknown error"}`);
  }

  return {
    id: String(upserted.id),
    managerName: String(upserted.manager_name),
    franchiseId: upserted.franchise_id ? String(upserted.franchise_id) : null,
    franchiseName: upserted.franchise_name ? String(upserted.franchise_name) : null,
    currentSeason: Number(upserted.current_season),
    phase: String(upserted.phase),
    revision: Number(upserted.revision),
    updatedAt: String(upserted.updated_at),
  };
}

export async function loadCareerFromCloud(
  supabase: SupabaseClient,
  userId: string,
  careerId: string
): Promise<{ worldState: ServerCareerWorld; summary: CloudCareerSummary }> {
  if (!isValidCareerId(careerId)) {
    throw new Error("Invalid careerId");
  }

  const { data: row, error: dbError } = await supabase
    .from("careers")
    .select("id, user_id, manager_name, franchise_id, franchise_name, current_season, phase, storage_path, save_hmac, revision, updated_at")
    .eq("id", careerId)
    .eq("user_id", userId)
    .maybeSingle();

  if (dbError || !row) {
    throw new Error("Cloud career not found");
  }

  const { data: blob, error: downloadError } = await supabase.storage
    .from(SAVE_BUCKET)
    .download(String(row.storage_path));

  if (downloadError || !blob) {
    throw new Error("Failed to download cloud career save");
  }

  const buf = Buffer.from(await blob.arrayBuffer());
  const rawJson = zlib.gunzipSync(buf).toString("utf8");
  const parsed = JSON.parse(rawJson) as {
    version?: string;
    exportedAt?: string;
    signature?: string;
    worldState?: ServerCareerWorld;
  };

  if (!parsed?.worldState || !parsed?.exportedAt || !parsed?.signature) {
    throw new Error("Corrupted cloud save envelope");
  }

  if (!verifySaveHmac(careerId, parsed.worldState, parsed.exportedAt, parsed.version || "1.0", parsed.signature)) {
    throw new Error("Cloud save integrity check failed");
  }

  return {
    worldState: parsed.worldState,
    summary: {
      id: String(row.id),
      managerName: String(row.manager_name),
      franchiseId: row.franchise_id ? String(row.franchise_id) : null,
      franchiseName: row.franchise_name ? String(row.franchise_name) : null,
      currentSeason: Number(row.current_season),
      phase: String(row.phase),
      revision: Number(row.revision),
      updatedAt: String(row.updated_at),
    },
  };
}

export async function deleteCloudCareer(
  supabase: SupabaseClient,
  userId: string,
  careerId: string
): Promise<void> {
  if (!isValidCareerId(careerId)) {
    throw new Error("Invalid careerId");
  }

  const storagePath = getStoragePath(userId, careerId);
  await supabase.storage.from(SAVE_BUCKET).remove([storagePath]);

  const { error } = await supabase
    .from("careers")
    .delete()
    .eq("id", careerId)
    .eq("user_id", userId);

  if (error) {
    throw new Error(error.message || "Failed to delete cloud career");
  }
}
