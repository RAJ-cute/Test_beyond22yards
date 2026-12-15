import { NextRequest, NextResponse } from "next/server";
import { GET as apiGET, POST as apiPOST } from "../api/[...slug]/route";
import {
  bindCareerOwner,
  getServerWorld,
  isCareerOwnedByOther,
  setServerWorld,
} from "../../lib/serverCareerWorld";
import { hasDangerousKeys, validateSaveImportBody } from "../../lib/security/saveValidation";
import {
  CSRF_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  checkRateLimit,
  createSessionPayload,
  getInternalGatewaySecret,
  signSessionToken,
  timingSafeEqualStr,
  verifySessionToken,
  type SessionPayload,
} from "../../lib/security/serverSession";
import { getVerifiedSupabaseUser } from "../../lib/supabase/server";
import {
  deleteCloudCareer,
  isValidCareerId,
  listUserCloudCareers,
  loadCareerFromCloud,
  saveCareerToCloud,
} from "../../lib/supabase/careerRepo";

export const dynamic = "force-dynamic";

const ALLOWED_ROUTE_PREFIXES = new Set([
  "auth",
  "cloud",
  "franchises",
  "players",
  "career",
  "auction",
  "matches",
  "season",
  "news",
  "social",
  "press",
  "injuries",
  "save",
]);

const MAX_STANDARD_BYTES = 2 * 1024 * 1024;
const MAX_IMPORT_BYTES = 25 * 1024 * 1024;

function notFound(): NextResponse {
  return NextResponse.json(
    { error: "Not found" },
    { status: 404, headers: { "Cache-Control": "no-store" } }
  );
}

function getClientIp(req: NextRequest): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  return req.headers.get("x-real-ip")?.trim() || "local";
}

function getExpectedHost(req: NextRequest): string {
  return (req.headers.get("x-forwarded-host") || req.headers.get("host") || req.nextUrl.host || "").toLowerCase();
}

function isSameOriginUrl(urlStr: string | null, expectedHost: string): boolean {
  if (!urlStr) return true;
  try {
    return new URL(urlStr).host.toLowerCase() === expectedHost;
  } catch {
    return false;
  }
}

function normalizeGatewayPath(rawPath: unknown): { cleanPath: string; pathname: string; search: string; segments: string[] } | null {
  if (typeof rawPath !== "string" || !rawPath.startsWith("/") || rawPath.length > 512) return null;
  if (rawPath.includes("..") || rawPath.includes("//") || rawPath.includes("://") || /[\r\n\0\\]/.test(rawPath)) {
    return null;
  }
  const qIndex = rawPath.indexOf("?");
  const pathname = qIndex >= 0 ? rawPath.slice(0, qIndex) : rawPath;
  const search = qIndex >= 0 ? rawPath.slice(qIndex) : "";
  const trimmed = pathname.replace(/^\/+/, "");
  if (!trimmed) return null;
  const segments = trimmed.split("/").filter(Boolean);
  if (segments.length === 0 || !ALLOWED_ROUTE_PREFIXES.has(segments[0])) return null;
  if (segments.some((s) => s === "." || s === ".." || s.length > 120)) return null;
  return { cleanPath: `${trimmed}${search}`, pathname: trimmed, search, segments };
}

function extractTargetCareerId(segments: string[], search: string, bodyObj: Record<string, any> | undefined): string | null {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const queryCareer = params.get("careerId");
  if (queryCareer && !queryCareer.startsWith("guest_")) return queryCareer;

  if (segments[0] === "career" && segments.length >= 2) return segments[1];
  if (segments[0] === "auction" && (segments[1] === "active" || segments[1] === "preview-lots") && segments[2]) {
    return segments[2];
  }
  if (bodyObj && typeof bodyObj.careerId === "string" && bodyObj.careerId && !bodyObj.careerId.startsWith("guest_")) {
    return bodyObj.careerId;
  }
  return null;
}

function attachSessionCookie(res: NextResponse, session: SessionPayload): NextResponse {
  res.cookies.set(SESSION_COOKIE_NAME, signSessionToken(session), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });
  return res;
}

function shouldAwaitCloudSync(segments: string[]): boolean {
  if (segments[0] === "career") return true;
  if (segments[0] === "matches" && segments.length === 1) return true;
  if (segments[0] === "save" && segments[1] === "import") return true;
  return false;
}

export async function POST(req: NextRequest) {
  // 1. Origin, Fetch-Metadata, and Client Header enforcement
  const fetchMode = req.headers.get("sec-fetch-mode");
  const fetchDest = req.headers.get("sec-fetch-dest");
  const fetchSite = req.headers.get("sec-fetch-site");
  if (fetchMode === "navigate" || fetchDest === "document") return notFound();
  if (fetchSite && fetchSite !== "same-origin") return notFound();

  const expectedHost = getExpectedHost(req);
  const origin = req.headers.get("origin");
  const referer = req.headers.get("referer");
  if (!origin && !referer) return notFound();
  if (!isSameOriginUrl(origin, expectedHost) || !isSameOriginUrl(referer, expectedHost)) {
    return notFound();
  }

  if (req.headers.get("x-ifm-client") !== "1") return notFound();
  const contentType = req.headers.get("content-type") || "";
  if (!contentType.toLowerCase().includes("application/json")) return notFound();

  // 2. Double-Submit CSRF verification
  const csrfCookie = req.cookies.get(CSRF_COOKIE_NAME)?.value;
  const csrfHeader = req.headers.get("x-ifm-csrf");
  if (!csrfCookie || !csrfHeader || csrfCookie.length < 32 || !timingSafeEqualStr(csrfCookie, csrfHeader)) {
    return NextResponse.json({ error: "Security check failed. Please refresh the page." }, { status: 403, headers: { "Cache-Control": "no-store" } });
  }

  // 3. Read & bound payload size before parsing
  const rawText = await req.text().catch(() => "");
  if (!rawText || Buffer.byteLength(rawText, "utf8") > MAX_IMPORT_BYTES) {
    return NextResponse.json({ error: "Payload too large." }, { status: 413, headers: { "Cache-Control": "no-store" } });
  }

  let envelope: { method?: unknown; path?: unknown; body?: unknown; careerId?: unknown };
  try {
    envelope = JSON.parse(rawText);
  } catch {
    return NextResponse.json({ error: "Invalid request payload." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }

  if (!envelope || typeof envelope !== "object" || hasDangerousKeys(envelope)) {
    return NextResponse.json({ error: "Invalid request payload." }, { status: 400, headers: { "Cache-Control": "no-store" } });
  }

  const method = envelope.method === "GET" || envelope.method === "POST" ? envelope.method : null;
  const normalized = normalizeGatewayPath(envelope.path);
  if (!method || !normalized) {
    return notFound();
  }

  const isSaveImport = normalized.pathname === "save/import" && method === "POST";
  if (!isSaveImport && Buffer.byteLength(rawText, "utf8") > MAX_STANDARD_BYTES) {
    return NextResponse.json({ error: "Payload too large." }, { status: 413, headers: { "Cache-Control": "no-store" } });
  }

  // 4. Rate Limiting
  const ip = getClientIp(req);
  const generalLimit = checkRateLimit("gw_general", ip, 1500, 15 * 60 * 1000);
  if (!generalLimit.allowed) {
    return NextResponse.json(
      { error: "Too many requests. Please slow down." },
      { status: 429, headers: { "Retry-After": String(generalLimit.retryAfterSec), "Cache-Control": "no-store" } }
    );
  }

  if (isSaveImport) {
    const importLimit = checkRateLimit("gw_import", ip, 30, 15 * 60 * 1000);
    if (!importLimit.allowed) {
      return NextResponse.json(
        { error: "Too many save imports. Please wait a few minutes." },
        { status: 429, headers: { "Retry-After": String(importLimit.retryAfterSec), "Cache-Control": "no-store" } }
      );
    }
  }

  const isCareerCreate = normalized.pathname === "career" && method === "POST";
  if (isCareerCreate) {
    const createLimit = checkRateLimit("gw_career_create", ip, 15, 15 * 60 * 1000);
    if (!createLimit.allowed) {
      return NextResponse.json(
        { error: "Career creation limit reached. Please try again later." },
        { status: 429, headers: { "Retry-After": String(createLimit.retryAfterSec), "Cache-Control": "no-store" } }
      );
    }
  }

  const bodyObj = envelope.body && typeof envelope.body === "object" && !Array.isArray(envelope.body)
    ? (envelope.body as Record<string, any>)
    : undefined;

  // 5. Verify or issue HttpOnly signed session cookie + check verified Supabase user
  const existingSession = verifySessionToken(req.cookies.get(SESSION_COOKIE_NAME)?.value);
  let session: SessionPayload = existingSession ?? createSessionPayload();
  let sessionDirty = !existingSession;

  const { configured: supabaseConfigured, supabase, user: authUser } = await getVerifiedSupabaseUser();
  const ownerIdentity = authUser ? `uid:${authUser.id}` : session.sid;

  // 6. Auth & Cloud Save endpoints (handled strictly server-side; Supabase URLs/keys never touch browser)
  if (normalized.segments[0] === "auth") {
    const authLimit = checkRateLimit("gw_auth", ip, 40, 15 * 60 * 1000);
    if (!authLimit.allowed) {
      return NextResponse.json(
        { error: "Too many auth attempts. Please wait a moment." },
        { status: 429, headers: { "Retry-After": String(authLimit.retryAfterSec), "Cache-Control": "no-store" } }
      );
    }

    if (normalized.pathname === "auth/me" && method === "GET") {
      return NextResponse.json(
        {
          configured: supabaseConfigured,
          user: authUser
            ? {
                id: authUser.id,
                email: authUser.email ?? null,
                name: authUser.user_metadata?.full_name || authUser.user_metadata?.name || null,
                avatarUrl: authUser.user_metadata?.avatar_url || null,
              }
            : null,
        },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    if (normalized.pathname === "auth/google" && method === "POST") {
      if (!supabaseConfigured || !supabase) {
        return NextResponse.json(
          { error: "Cloud auth is not configured on this server yet." },
          { status: 503, headers: { "Cache-Control": "no-store" } }
        );
      }
      const safeHost = expectedHost.replace(/^0\.0\.0\.0(?=:|$)/, "localhost");
      const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || (safeHost.startsWith("localhost") || safeHost.startsWith("127.") ? "http" : "https");
      const baseOrigin = (origin && !origin.includes("0.0.0.0")) ? origin : `${proto}://${safeHost}`;
      const rawNext = typeof bodyObj?.next === "string" ? bodyObj.next : "/";
      const safeNext = rawNext.startsWith("/") && !rawNext.startsWith("//") && !rawNext.includes("://") ? rawNext : "/";
      const redirectTo = `${baseOrigin}/auth/callback?next=${encodeURIComponent(safeNext)}`;

      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo,
          skipBrowserRedirect: true,
        },
      });
      if (error || !data?.url) {
        return NextResponse.json(
          { error: error?.message || "Failed to initialize Google sign-in." },
          { status: 500, headers: { "Cache-Control": "no-store" } }
        );
      }
      return NextResponse.json({ url: data.url }, { headers: { "Cache-Control": "no-store" } });
    }

    if (normalized.pathname === "auth/signout" && method === "POST") {
      if (supabase) {
        await supabase.auth.signOut().catch(() => null);
      }
      const res = NextResponse.json({ success: true }, { headers: { "Cache-Control": "no-store" } });
      res.cookies.delete(SESSION_COOKIE_NAME);
      return res;
    }

    return notFound();
  }

  if (normalized.segments[0] === "cloud") {
    if (!supabaseConfigured || !supabase) {
      return NextResponse.json({ error: "Cloud saves are not configured." }, { status: 503, headers: { "Cache-Control": "no-store" } });
    }
    if (!authUser) {
      return NextResponse.json({ error: "Sign in with Google to access cloud saves." }, { status: 401, headers: { "Cache-Control": "no-store" } });
    }

    if (normalized.pathname === "cloud/careers" && method === "GET") {
      try {
        const careers = await listUserCloudCareers(supabase, authUser.id);
        return NextResponse.json({ careers }, { headers: { "Cache-Control": "no-store" } });
      } catch (err) {
        return NextResponse.json(
          { error: err instanceof Error ? err.message : "Failed to load cloud saves." },
          { status: 500, headers: { "Cache-Control": "no-store" } }
        );
      }
    }

    if (normalized.pathname === "cloud/resume" && method === "POST") {
      const targetId = typeof bodyObj?.careerId === "string" ? bodyObj.careerId : "";
      if (!isValidCareerId(targetId)) {
        return NextResponse.json({ error: "Invalid careerId." }, { status: 400, headers: { "Cache-Control": "no-store" } });
      }
      try {
        const { worldState, summary } = await loadCareerFromCloud(supabase, authUser.id, targetId);
        setServerWorld(targetId, worldState, ownerIdentity);
        if (!session.careers.includes(targetId)) {
          session = createSessionPayload(session.sid, [...session.careers, targetId]);
          sessionDirty = true;
        }
        const career = worldState.careers?.[targetId] || null;
        const res = NextResponse.json({ career, summary }, { headers: { "Cache-Control": "no-store" } });
        return sessionDirty ? attachSessionCookie(res, session) : res;
      } catch (err) {
        return NextResponse.json(
          { error: err instanceof Error ? err.message : "Cloud save not found." },
          { status: 404, headers: { "Cache-Control": "no-store" } }
        );
      }
    }

    if (normalized.pathname === "cloud/sync" && method === "POST") {
      const targetId = typeof bodyObj?.careerId === "string" ? bodyObj.careerId : "";
      if (!isValidCareerId(targetId)) {
        return NextResponse.json({ error: "Invalid careerId." }, { status: 400, headers: { "Cache-Control": "no-store" } });
      }
      if (isCareerOwnedByOther(targetId, ownerIdentity) || !session.careers.includes(targetId)) {
        return NextResponse.json({ error: "Career does not belong to this session." }, { status: 403, headers: { "Cache-Control": "no-store" } });
      }
      const world = getServerWorld(targetId);
      if (!world) {
        return NextResponse.json({ error: "Active career session not found to sync." }, { status: 404, headers: { "Cache-Control": "no-store" } });
      }
      try {
        const summary = await saveCareerToCloud(supabase, authUser.id, targetId, world);
        return NextResponse.json({ summary }, { headers: { "Cache-Control": "no-store" } });
      } catch (err) {
        return NextResponse.json(
          { error: err instanceof Error ? err.message : "Cloud sync failed." },
          { status: 500, headers: { "Cache-Control": "no-store" } }
        );
      }
    }

    if (normalized.pathname === "cloud/delete" && method === "POST") {
      const targetId = typeof bodyObj?.careerId === "string" ? bodyObj.careerId : "";
      if (!isValidCareerId(targetId)) {
        return NextResponse.json({ error: "Invalid careerId." }, { status: 400, headers: { "Cache-Control": "no-store" } });
      }
      try {
        await deleteCloudCareer(supabase, authUser.id, targetId);
        return NextResponse.json({ success: true }, { headers: { "Cache-Control": "no-store" } });
      } catch (err) {
        return NextResponse.json(
          { error: err instanceof Error ? err.message : "Failed to delete cloud save." },
          { status: 500, headers: { "Cache-Control": "no-store" } }
        );
      }
    }

    return notFound();
  }

  // 7. Bind career / session authorization for game routes
  const requestedCareerId =
    extractTargetCareerId(normalized.segments, normalized.search, bodyObj) ||
    (typeof envelope.careerId === "string" && !envelope.careerId.startsWith("guest_") ? envelope.careerId : null);

  if (isSaveImport) {
    const targetId =
      (typeof bodyObj?.careerId === "string" && bodyObj.careerId) ||
      (bodyObj?.worldState?.careers && typeof bodyObj.worldState.careers === "object"
        ? Object.keys(bodyObj.worldState.careers)[0]
        : "") ||
      session.sid;

    if (isCareerOwnedByOther(targetId, ownerIdentity)) {
      return NextResponse.json({ error: "Access denied for this career session." }, { status: 403, headers: { "Cache-Control": "no-store" } });
    }

    const validation = validateSaveImportBody(bodyObj || {}, targetId);
    if (!validation.ok) {
      return NextResponse.json({ error: validation.error }, { status: validation.status, headers: { "Cache-Control": "no-store" } });
    }
  } else if (requestedCareerId) {
    if (isCareerOwnedByOther(requestedCareerId, ownerIdentity)) {
      return NextResponse.json({ error: "Career does not belong to this session." }, { status: 403, headers: { "Cache-Control": "no-store" } });
    }

    // If user is authenticated via Google/Supabase and this career isn't loaded on this lambda yet,
    // transparently hydrate it from Supabase if they own it in Postgres/Storage.
    if ((!session.careers.includes(requestedCareerId) || !getServerWorld(requestedCareerId)) && authUser && supabase && isValidCareerId(requestedCareerId)) {
      try {
        const { worldState } = await loadCareerFromCloud(supabase, authUser.id, requestedCareerId);
        setServerWorld(requestedCareerId, worldState, ownerIdentity);
        if (!session.careers.includes(requestedCareerId)) {
          session = createSessionPayload(session.sid, [...session.careers, requestedCareerId]);
          sessionDirty = true;
        }
      } catch {
        // Not in cloud or not owned by this user; fall through to standard check
      }
    }

    if (!session.careers.includes(requestedCareerId)) {
      return NextResponse.json({ error: "Career not found; restore your save" }, { status: 404, headers: { "Cache-Control": "no-store" } });
    }
  }

  const effectiveSessionKey = requestedCareerId || session.sid;
  const backendUrl = process.env.API_BACKEND_URL?.trim().replace(/\/+$/, "");

  let upstreamStatus = 200;
  let upstreamData: any = null;

  if (backendUrl) {
    const targetUrl = `${backendUrl}/api/${normalized.cleanPath}`;
    const proxyRes = await fetch(targetUrl, {
      method,
      headers: {
        "Content-Type": "application/json",
        "x-career-id": effectiveSessionKey,
        "x-session-id": effectiveSessionKey,
        "x-internal-api-secret": getInternalGatewaySecret(),
      },
      body: method === "POST" ? JSON.stringify(bodyObj ?? {}) : undefined,
      cache: "no-store",
    });
    upstreamStatus = proxyRes.status;
    upstreamData = await proxyRes.json().catch(() => ({ error: "Upstream error" }));
  } else {
    const internalReq = new NextRequest(`http://internal.local/api/${normalized.cleanPath}`, {
      method,
      headers: {
        "content-type": "application/json",
        "x-career-id": effectiveSessionKey,
        "x-session-id": effectiveSessionKey,
        "x-internal-session-sid": ownerIdentity,
      },
      ...(method === "POST" ? { body: JSON.stringify(bodyObj ?? {}) } : {}),
    });

    const routeRes = await (method === "GET" ? apiGET : apiPOST)(internalReq, {
      params: Promise.resolve({ slug: normalized.segments }),
    });
    upstreamStatus = routeRes.status;
    upstreamData = await routeRes.json().catch(() => ({ error: "Invalid response" }));
  }

  // 8. Register newly created or imported careers into the signed HttpOnly session cookie
  let activeCareerIdForSync: string | null = requestedCareerId;

  if (isCareerCreate && upstreamStatus >= 200 && upstreamStatus < 300 && upstreamData?.career?.id) {
    const newId = String(upstreamData.career.id);
    activeCareerIdForSync = newId;
    bindCareerOwner(newId, ownerIdentity);
    if (!session.careers.includes(newId)) {
      session = createSessionPayload(session.sid, [...session.careers, newId]);
      sessionDirty = true;
    }
  }

  if (isSaveImport && upstreamStatus >= 200 && upstreamStatus < 300) {
    const importedId =
      (typeof bodyObj?.careerId === "string" && bodyObj.careerId) ||
      (typeof upstreamData?.sessionKey === "string" && upstreamData.sessionKey) ||
      "";
    if (importedId && importedId !== "default" && !importedId.startsWith("guest_")) {
      activeCareerIdForSync = importedId;
      bindCareerOwner(importedId, ownerIdentity);
      if (!session.careers.includes(importedId)) {
        session = createSessionPayload(session.sid, [...session.careers, importedId]);
        sessionDirty = true;
      }
    }
  }

  // 9. Auto-sync to Supabase on authenticated mutations
  if (
    method === "POST" &&
    upstreamStatus >= 200 &&
    upstreamStatus < 300 &&
    authUser &&
    supabase &&
    !backendUrl &&
    activeCareerIdForSync &&
    isValidCareerId(activeCareerIdForSync)
  ) {
    const worldToSave = getServerWorld(activeCareerIdForSync);
    if (worldToSave?.careers?.[activeCareerIdForSync]) {
      if (shouldAwaitCloudSync(normalized.segments)) {
        await saveCareerToCloud(supabase, authUser.id, activeCareerIdForSync, worldToSave).catch((err) => {
          console.warn("[CloudSync] Milestone save warning:", err?.message || err);
        });
      } else {
        void saveCareerToCloud(supabase, authUser.id, activeCareerIdForSync, worldToSave).catch((err) => {
          console.warn("[CloudSync] Background save warning:", err?.message || err);
        });
      }
    }
  }

  const response = NextResponse.json(upstreamData, {
    status: upstreamStatus,
    headers: {
      "Cache-Control": "no-store, no-cache, must-revalidate",
    },
  });

  return sessionDirty ? attachSessionCookie(response, session) : response;
}
