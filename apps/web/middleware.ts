import { NextRequest, NextResponse } from "next/server";

const CSRF_COOKIE_NAME = "ifm_csrf";

function generateEdgeToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function getExpectedHost(req: NextRequest): string {
  return (req.headers.get("x-forwarded-host") || req.headers.get("host") || req.nextUrl.host || "").toLowerCase();
}

function isSameOriginHeader(headerVal: string | null, expectedHost: string): boolean {
  if (!headerVal) return true;
  try {
    return new URL(headerVal).host.toLowerCase() === expectedHost;
  } catch {
    return false;
  }
}

function notFoundResponse(): NextResponse {
  return NextResponse.json(
    { error: "Not found" },
    {
      status: 404,
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate",
        "X-Robots-Tag": "noindex, nofollow",
      },
    }
  );
}

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // 1. Block all external HTTP access to /api/* so zero API endpoints are publicly exposed.
  if (pathname === "/api" || pathname.startsWith("/api/")) {
    return notFoundResponse();
  }

  // 2. Guard the internal gateway endpoint from direct navigation, non-POST probes, and cross-origin access.
  if (pathname === "/gateway" || pathname.startsWith("/gateway/")) {
    if (req.method !== "POST" || pathname !== "/gateway") {
      return notFoundResponse();
    }

    const fetchMode = req.headers.get("sec-fetch-mode");
    const fetchDest = req.headers.get("sec-fetch-dest");
    const fetchSite = req.headers.get("sec-fetch-site");
    if (fetchMode === "navigate" || fetchDest === "document") {
      return notFoundResponse();
    }
    if (fetchSite && fetchSite !== "same-origin") {
      return notFoundResponse();
    }

    const expectedHost = getExpectedHost(req);
    const origin = req.headers.get("origin");
    const referer = req.headers.get("referer");
    if (!origin && !referer) {
      return notFoundResponse();
    }
    if (!isSameOriginHeader(origin, expectedHost) || !isSameOriginHeader(referer, expectedHost)) {
      return notFoundResponse();
    }

    if (req.headers.get("x-ifm-client") !== "1") {
      return notFoundResponse();
    }

    return NextResponse.next();
  }

  // 3. For page requests, ensure a SameSite=Strict double-submit CSRF cookie is provisioned.
  const res = NextResponse.next();
  const existingCsrf = req.cookies.get(CSRF_COOKIE_NAME)?.value;
  if (!existingCsrf || existingCsrf.length < 32) {
    res.cookies.set(CSRF_COOKIE_NAME, generateEdgeToken(), {
      httpOnly: false,
      sameSite: "strict",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
    });
  }

  return res;
}

export const config = {
  matcher: [
    "/api/:path*",
    "/gateway",
    "/gateway/:path*",
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml|json)$).*)",
  ],
};
