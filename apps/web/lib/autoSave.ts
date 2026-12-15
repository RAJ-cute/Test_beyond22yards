"use client";

import { api } from "./api";
import { encryptState, decryptState } from "./security/tamperProofStore";
import { useCareerStore } from "../stores/useCareerStore";

const AUTOSAVE_STORAGE_PREFIX = "ifm_vault_autosave_";

export interface SignedSavePayload {
  version: string;
  exportedAt: string;
  sessionKey: string;
  signature?: string;
  worldState: any;
}

let saveQueue: Promise<void> = Promise.resolve();
let autoSaveDebounceTimer: NodeJS.Timeout | null = null;

const DB_NAME = "ifm_game_vault";
const STORE_NAME = "career_saves";
const DB_VERSION = 1;

function openVaultDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !window.indexedDB) {
      return reject(new Error("IndexedDB not available"));
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function setInIndexedDB(key: string, value: string): Promise<void> {
  try {
    const db = await openVaultDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      store.put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Safe fallback to localStorage
  }
}

async function getFromIndexedDB(key: string): Promise<string | null> {
  try {
    const db = await openVaultDB();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

/**
 * Check if a saved career exists on this device
 */
export async function hasLocalVaultSave(careerId: string): Promise<boolean> {
  if (typeof window === "undefined" || !careerId) return false;
  try {
    const idbVal = await getFromIndexedDB(`${AUTOSAVE_STORAGE_PREFIX}${careerId}`);
    if (idbVal) return true;
    const localVal = localStorage.getItem(`${AUTOSAVE_STORAGE_PREFIX}${careerId}`);
    return !!localVal;
  } catch {
    return false;
  }
}

/**
 * Permanently purge a career save from device-bound local vault
 */
export async function clearLocalVault(careerId?: string | null): Promise<void> {
  if (typeof window === "undefined" || !careerId) return;
  try {
    localStorage.removeItem(`${AUTOSAVE_STORAGE_PREFIX}${careerId}`);
    try {
      const db = await openVaultDB();
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(`${AUTOSAVE_STORAGE_PREFIX}${careerId}`);
    } catch {}
  } catch (err) {
    console.warn("[AutoSave] Failed to clear local vault:", err);
  }
}

/**
 * Save cryptographically signed state into device-bound encrypted IndexedDB + localStorage vault
 */
export async function saveToLocalVault(careerId: string, payload: SignedSavePayload): Promise<void> {
  if (typeof window === "undefined" || !careerId) return;
  try {
    const raw = JSON.stringify(payload);
    const encrypted = await encryptState(raw);

    // 1. Primary high-capacity storage: IndexedDB (never blocked by 5MB quota)
    await setInIndexedDB(`${AUTOSAVE_STORAGE_PREFIX}${careerId}`, encrypted);

    // 2. Redundant mirror in localStorage (fast sync access)
    try {
      localStorage.setItem(`${AUTOSAVE_STORAGE_PREFIX}${careerId}`, encrypted);
    } catch {
      // LocalStorage quota may be tight; IndexedDB already has the full backup safely
    }
  } catch (err) {
    console.warn("[AutoSave] Failed to encrypt state into local vault:", err);
  }
}

/**
 * Load and decrypt state from device-bound local vault (IndexedDB primary, localStorage fallback)
 */
export async function loadFromLocalVault(careerId: string): Promise<SignedSavePayload | null> {
  if (typeof window === "undefined" || !careerId) return null;
  try {
    // 1. Check IndexedDB first
    let encrypted = await getFromIndexedDB(`${AUTOSAVE_STORAGE_PREFIX}${careerId}`);

    // 2. Fallback to localStorage
    if (!encrypted) {
      encrypted = localStorage.getItem(`${AUTOSAVE_STORAGE_PREFIX}${careerId}`);
    }

    if (!encrypted) return null;
    const decrypted = await decryptState(encrypted);
    return JSON.parse(decrypted) as SignedSavePayload;
  } catch (err) {
    console.warn("[AutoSave] Failed to decrypt state from local vault (tampering detected):", err);
    return null;
  }
}

/**
 * Immediately snapshot the server state into local vault (e.g. on milestones or visibilitychange)
 */
export async function triggerImmediateSave(targetCareerId?: string | null): Promise<void> {
  if (typeof window === "undefined") return;
  const careerId = targetCareerId || useCareerStore.getState().careerId;
  if (!careerId) return;
  if (autoSaveDebounceTimer) {
    clearTimeout(autoSaveDebounceTimer);
    autoSaveDebounceTimer = null;
  }
  // A milestone must export after any older snapshot, never disappear behind it.
  // Serial writes also prevent an earlier export overwriting newer career state.
  const snapshot = saveQueue.then(async () => {
    try {
      const data = await api.post<SignedSavePayload>("/save/export", { careerId });
      if (data?.worldState) await saveToLocalVault(careerId, data);
    } catch (err) {
      console.warn("[AutoSave] Immediate snapshot failed:", err);
    }
  });
  saveQueue = snapshot;
  await snapshot;
}

/**
 * Trigger a debounced automatic background snapshot of the server world into local encrypted storage
 */
export async function triggerAutoSave(targetCareerId?: string | null): Promise<void> {
  if (typeof window === "undefined") return;
  const careerId = targetCareerId || useCareerStore.getState().careerId;
  if (!careerId) return;

  if (autoSaveDebounceTimer) {
    clearTimeout(autoSaveDebounceTimer);
  }

  // 30-second debounce during active play to keep server outbound bandwidth low while keeping saves fresh
  autoSaveDebounceTimer = setTimeout(() => {
    triggerImmediateSave(careerId);
  }, 30 * 1000);
}

/**
 * Save immediately when user switches tabs, minimizes window, or locks phone screen
 */
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      const careerId = useCareerStore.getState().careerId;
      if (careerId) {
        triggerImmediateSave(careerId);
      }
    }
  });
}

/**
 * Silently restore a career from local encrypted vault into the server session
 * (Invoked automatically when Render wakes up, on 404s, or when returning after 10 days)
 */
export async function autoRestoreCareer(careerId: string): Promise<boolean> {
  if (typeof window === "undefined" || !careerId) return false;
  try {
    const saved = await loadFromLocalVault(careerId);
    if (!saved || !saved.worldState) return false;

    const res = await api.post<{ success: boolean; sessionKey: string }>("/save/import", {
      careerId,
      worldState: saved.worldState,
      signature: saved.signature,
      exportedAt: saved.exportedAt,
      version: saved.version,
    });

    return !!res.success;
  } catch (err) {
    console.warn("[AutoSave] Silent restoration failed:", err);
    return false;
  }
}
