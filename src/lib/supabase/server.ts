import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { cookies, headers } from "next/headers";

async function resolveSecureFlag(): Promise<boolean> {
  try {
    const headerStore = await headers();
    const proto = headerStore.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
    if (proto) return proto === "https";
    const host = (headerStore.get("x-forwarded-host") || headerStore.get("host") || "").split(",")[0]?.trim();
    if (host.startsWith("localhost") || host.startsWith("127.0.0.1")) return false;
  } catch {
    // fall through to env fallback
  }
  const appUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (appUrl) {
    if (appUrl.startsWith("https://")) return true;
    if (appUrl.startsWith("http://")) return false;
  }
  return process.env.NODE_ENV === "production";
}

export async function createSupabaseServerClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;

  const cookieStore = await cookies();
  const secure = await resolveSecureFlag();
  return createServerClient(url, key, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, {
              ...options,
              path: options.path ?? "/",
              httpOnly: true,
              sameSite: "lax",
              secure,
            })
          );
        } catch {
          // Called from a Server Component where mutating cookies is not allowed.
        }
      },
    },
  });
}
