import { useCareerStore } from "../stores/useCareerStore";

const GATEWAY_ENDPOINT = "/gateway";
const CSRF_COOKIE_NAME = "ifm_csrf";

function generateSecureGuestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `guest_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  }
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    return `guest_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
  }
  return "guest_session";
}

function getSessionId(): string {
  if (typeof window === "undefined") return "default";
  const careerId = useCareerStore.getState().careerId;
  if (careerId) return careerId;

  let tempId = sessionStorage.getItem("ifm_temp_session_id");
  if (!tempId) {
    tempId = generateSecureGuestId();
    sessionStorage.setItem("ifm_temp_session_id", tempId);
  }
  return tempId;
}

function readCookie(name: string): string {
  if (typeof document === "undefined") return "";
  const prefix = `${name}=`;
  const parts = document.cookie.split(";");
  for (const part of parts) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      return decodeURIComponent(trimmed.slice(prefix.length));
    }
  }
  return "";
}

async function ensureCsrfToken(): Promise<string> {
  let token = readCookie(CSRF_COOKIE_NAME);
  if (token) return token;
  if (typeof window !== "undefined") {
    await fetch(window.location.pathname || "/", {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    }).catch(() => null);
    token = readCookie(CSRF_COOKIE_NAME);
  }
  return token;
}

const inFlightGetRequests = new Map<string, Promise<any>>();

async function gatewayFetch(
  method: "GET" | "POST",
  path: string,
  sessionId: string,
  bodyObj?: unknown,
  extraHeaders?: Record<string, string>,
  signal?: AbortSignal | null,
  maxRetries = 2
): Promise<Response> {
  let lastError: any = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const csrf = await ensureCsrfToken();
      const res = await fetch(GATEWAY_ENDPOINT, {
        method: "POST",
        credentials: "same-origin",
        signal,
        headers: {
          "Content-Type": "application/json",
          "x-ifm-client": "1",
          ...(csrf ? { "x-ifm-csrf": csrf } : {}),
          ...(extraHeaders ?? {}),
        },
        body: JSON.stringify({
          method,
          path,
          careerId: sessionId,
          ...(bodyObj !== undefined ? { body: bodyObj } : {}),
        }),
      });
      if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
        continue;
      }
      return res;
    } catch (err: any) {
      if (err?.name === "AbortError") throw err;
      lastError = err;
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
      }
    }
  }
  throw lastError ?? new Error("Connection failed. Server might be waking up, please retry.");
}

let restorePromise: Promise<boolean> | null = null;

async function attemptSilentSessionRestore(careerId: string): Promise<boolean> {
  if (!careerId || typeof window === "undefined") return false;
  if (restorePromise) return restorePromise;

  restorePromise = (async () => {
    try {
      const { loadFromLocalVault } = await import("./autoSave");
      const saved = await loadFromLocalVault(careerId);
      if (!saved || !saved.worldState) return false;

      const res = await gatewayFetch("POST", "/save/import", careerId, {
        careerId,
        worldState: saved.worldState,
        signature: saved.signature,
        exportedAt: saved.exportedAt,
        version: saved.version,
      });

      const data = await res.json().catch(() => ({}));
      return !!data.success;
    } catch {
      return false;
    } finally {
      restorePromise = null;
    }
  })();

  return restorePromise;
}

function parseRequestBody(raw: BodyInit | null | undefined): unknown {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw);
    } catch {
      return undefined;
    }
  }
  return raw;
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const method = (options?.method?.toUpperCase() === "POST" ? "POST" : "GET") as "GET" | "POST";
  const sessionId = getSessionId();
  const parsedBody = parseRequestBody(options?.body);
  const customHeaders = options?.headers as Record<string, string> | undefined;

  // Deduplicate identical in-flight GET requests
  if (method === "GET" && !options?.body) {
    const flightKey = `${sessionId}:${path}`;
    if (inFlightGetRequests.has(flightKey)) {
      return inFlightGetRequests.get(flightKey) as Promise<T>;
    }
    const promise = (async () => {
      try {
        const res = await gatewayFetch("GET", path, sessionId, undefined, customHeaders, options?.signal);
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          const careerId = useCareerStore.getState().careerId;
          const errMsg = String(body?.error || "").toLowerCase();
          const isSessionMissing =
            res.status === 404 &&
            path !== "/save/import" &&
            !path.startsWith("/health") &&
            (path.startsWith("/career") || errMsg.includes("not found") || errMsg.includes("session") || errMsg.includes("career"));

          if (isSessionMissing && careerId) {
            const restored = await attemptSilentSessionRestore(careerId);
            if (restored) {
              const retryRes = await gatewayFetch("GET", path, sessionId, undefined, customHeaders, options?.signal);
              if (retryRes.ok) {
                return (await retryRes.json()) as T;
              }
            }
          }

          throw new Error(body.error ?? `Request failed: ${res.status}`);
        }
        return (await res.json()) as T;
      } finally {
        inFlightGetRequests.delete(flightKey);
      }
    })();
    inFlightGetRequests.set(flightKey, promise);
    return promise;
  }

  const res = await gatewayFetch(method, path, sessionId, parsedBody, customHeaders, options?.signal);

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const careerId = useCareerStore.getState().careerId;
    const errMsg = String(body?.error || "").toLowerCase();
    const isSessionMissing =
      res.status === 404 &&
      path !== "/save/import" &&
      !path.startsWith("/health") &&
      (path.startsWith("/career") || errMsg.includes("not found") || errMsg.includes("session") || errMsg.includes("career"));

    if (isSessionMissing && careerId) {
      const restored = await attemptSilentSessionRestore(careerId);
      if (restored) {
        const retryRes = await gatewayFetch(method, path, sessionId, parsedBody, customHeaders, options?.signal);
        if (retryRes.ok) {
          return (await retryRes.json()) as T;
        }
      }
    }

    throw new Error(body.error ?? `Request failed: ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  get: <T>(path: string, options?: RequestInit) => request<T>(path, { method: "GET", ...options }),
  post: <T>(path: string, body?: unknown, options?: RequestInit) =>
    request<T>(path, { method: "POST", body: body !== undefined ? JSON.stringify(body) : undefined, ...options }),

  // Save export helper: downloads the active world state as a signed JSON file
  exportSave: async (): Promise<void> => {
    const sessionId = getSessionId();
    const data = await api.post<Record<string, unknown>>("/save/export", { careerId: sessionId });
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `ipl-manager-save-${sessionId}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  },

  // Save import helper: restores world state from a JSON string or object
  importSave: async (saveJson: any): Promise<{ success: boolean; sessionKey: string }> => {
    const sessionId = getSessionId();
    const worldState = saveJson.worldState || saveJson;
    return api.post<{ success: boolean; sessionKey: string }>("/save/import", {
      careerId: sessionId,
      worldState,
      ...(saveJson?.signature ? { signature: saveJson.signature } : {}),
      ...(saveJson?.exportedAt ? { exportedAt: saveJson.exportedAt } : {}),
      ...(saveJson?.version ? { version: saveJson.version } : {}),
    });
  },
};
