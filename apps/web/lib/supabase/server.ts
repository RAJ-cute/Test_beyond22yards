import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { cookies } from "next/headers";

export function isSupabaseConfigured(): boolean {
  return Boolean(process.env.SUPABASE_URL?.trim() && process.env.SUPABASE_ANON_KEY?.trim());
}

export async function createSupabaseServerClient(): Promise<SupabaseClient | null> {
  const url = process.env.SUPABASE_URL?.trim();
  const anonKey = process.env.SUPABASE_ANON_KEY?.trim();
  if (!url || !anonKey) return null;

  const cookieStore = await cookies();
  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, {
              ...options,
              httpOnly: true,
              sameSite: "lax",
              secure: process.env.NODE_ENV === "production",
              path: "/",
            });
          }
        } catch {
          // Ignored in read-only Server Component contexts
        }
      },
    },
  });
}

export async function getVerifiedSupabaseUser(): Promise<{
  configured: boolean;
  supabase: SupabaseClient | null;
  user: User | null;
}> {
  if (!isSupabaseConfigured()) {
    return { configured: false, supabase: null, user: null };
  }
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return { configured: false, supabase: null, user: null };
  }
  try {
    const { data, error } = await supabase.auth.getUser();
    if (error || !data?.user) {
      return { configured: true, supabase, user: null };
    }
    return { configured: true, supabase, user: data.user };
  } catch {
    return { configured: true, supabase, user: null };
  }
}
