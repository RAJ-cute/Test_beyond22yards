import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient, isSupabaseConfigured } from "../../../lib/supabase/server";

export const dynamic = "force-dynamic";

function sanitizeRedirectPath(rawNext: string | null): string {
  if (!rawNext || !rawNext.startsWith("/") || rawNext.startsWith("//") || rawNext.includes("://")) {
    return "/";
  }
  return rawNext;
}

function resolvePublicOrigin(req: NextRequest): string {
  const forwardedHost = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim();
  const hostHeader = forwardedHost || req.headers.get("host")?.trim();
  const rawProto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();

  if (hostHeader) {
    const safeHost = hostHeader.replace(/^0\.0\.0\.0(?=:|$)/, "localhost");
    const proto = rawProto || (safeHost.startsWith("localhost") || safeHost.startsWith("127.") ? "http" : "https");
    return `${proto}://${safeHost}`;
  }

  return req.nextUrl.origin.replace("://0.0.0.0", "://localhost");
}

export async function GET(req: NextRequest) {
  const url = req.nextUrl;
  const code = url.searchParams.get("code");
  const nextPath = sanitizeRedirectPath(url.searchParams.get("next"));
  const origin = resolvePublicOrigin(req);

  if (!isSupabaseConfigured() || !code) {
    return NextResponse.redirect(`${origin}/?auth_error=oauth_unavailable`);
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.redirect(`${origin}/?auth_error=oauth_unavailable`);
  }

  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    return NextResponse.redirect(`${origin}/?auth_error=oauth_failed`);
  }

  return NextResponse.redirect(`${origin}${nextPath}`);
}
