import { NextRequest, NextResponse } from "next/server";
import {
  createSupabaseRouteClient,
  ensureUserProfile,
  resolveAppOrigin,
} from "@/lib/auth-helpers";
import { log } from "@/lib/logger";

export const dynamic = "force-dynamic";

/**
 * Magic-link landing point: exchanges the Supabase auth code for a session
 * cookie attached directly to the redirect response.
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const origin = resolveAppOrigin(req);
  const code = searchParams.get("code");
  const requested = searchParams.get("next") || "/dashboard";
  // Keep only a same-site path: drop any query string Supabase appended to the
  // redirect target, and refuse anything that is not a local path.
  const pathOnly = requested.split("?")[0];
  const next =
    pathOnly.startsWith("/") && !pathOnly.startsWith("//") && !pathOnly.startsWith("/\\")
      ? pathOnly
      : "/dashboard";

  if (!code) {
    return NextResponse.redirect(`${origin}/login?error=missing_code`);
  }

  const client = createSupabaseRouteClient(req);
  if (!client) {
    return NextResponse.redirect(`${origin}/login?error=supabase_unconfigured`);
  }

  const { data, error } = await client.supabase.auth.exchangeCodeForSession(code);
  if (error || !data.user) {
    log("warn", "auth_callback_failed", { error: error?.message ?? "no_user" });
    return client.applyCookies(NextResponse.redirect(`${origin}/login?error=auth_callback_failed`));
  }

  await ensureUserProfile(data.user);
  log("info", "auth_callback_signed_in", { userId: data.user.id });
  return client.applyCookies(NextResponse.redirect(`${origin}${next}`));
}
