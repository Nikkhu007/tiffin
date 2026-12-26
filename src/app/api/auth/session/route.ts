import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/redis";
import { sessionSetSchema } from "@/lib/validation";
import {
  createSupabaseRouteClient,
  ensureUserProfile,
  sanitizeAuthUser,
} from "@/lib/auth-helpers";
import { GENERIC_AUTH_ERROR } from "@/lib/security";
import { log } from "@/lib/logger";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

/**
 * Returns minimal session status without exposing tokens.
 */
export async function GET(req: NextRequest) {
  const client = createSupabaseRouteClient(req);
  if (!client) {
    return NextResponse.json(
      { authenticated: false, user: null, configured: false },
      { headers: NO_STORE_HEADERS }
    );
  }

  const { data, error } = await client.supabase.auth.getUser();
  if (error || !data.user) {
    return client.applyCookies(
      NextResponse.json(
        { authenticated: false, user: null },
        { headers: NO_STORE_HEADERS }
      )
    );
  }

  return client.applyCookies(
    NextResponse.json(
      { authenticated: true, user: sanitizeAuthUser(data.user) },
      { headers: NO_STORE_HEADERS }
    )
  );
}

/**
 * Exchanges implicit-flow tokens received by `/auth/implicit` into server-managed
 * httpOnly, SameSite=Lax session cookies and syncs `public.users`.
 */
export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const rl = await checkRateLimit("auth_session", ip, 15, "1 m");
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many sign-in attempts. Please wait a minute." },
      { status: 429, headers: { "Retry-After": "60", ...NO_STORE_HEADERS } }
    );
  }

  const client = createSupabaseRouteClient(req);
  if (!client) {
    return NextResponse.json(
      { error: "Supabase not configured" },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = sessionSetSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "This sign-in link is missing its tokens. Request a new link." },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const { data, error } = await client.supabase.auth.setSession({
    access_token: parsed.data.access_token,
    refresh_token: parsed.data.refresh_token,
  });

  if (error || !data.user) {
    log("warn", "auth_session_set_failed", { reason: error?.message ?? "no_user" });
    return client.applyCookies(
      NextResponse.json(
        { error: GENERIC_AUTH_ERROR },
        { status: 401, headers: NO_STORE_HEADERS }
      )
    );
  }

  await ensureUserProfile(data.user);
  log("info", "auth_session_established", { userId: data.user.id });

  return client.applyCookies(
    NextResponse.json(
      { authenticated: true, user: sanitizeAuthUser(data.user) },
      { headers: NO_STORE_HEADERS }
    )
  );
}
