import { NextRequest, NextResponse } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import {
  createSupabaseRouteClient,
  ensureUserProfile,
  resolveAppOrigin,
} from "@/lib/auth-helpers";
import { log } from "@/lib/logger";

export const dynamic = "force-dynamic";

/**
 * Token-hash confirmation endpoint.
 *
 * The sign-in email links here with a token_hash instead of a PKCE code, so the
 * link can be opened on any device or browser: the token is verified server-side
 * and the session cookie is set directly on the redirect response.
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const origin = resolveAppOrigin(req);
  const tokenHash = searchParams.get("token_hash");
  const rawType = searchParams.get("type") || "email";
  const requested = searchParams.get("next") || "/dashboard";

  // Keep only a same-site path: drop any query string and refuse anything that
  // is not a local path.
  const pathOnly = requested.split("?")[0];
  const next =
    pathOnly.startsWith("/") && !pathOnly.startsWith("//") && !pathOnly.startsWith("/\\")
      ? pathOnly
      : "/dashboard";

  const allowedTypes: EmailOtpType[] = ["email", "magiclink", "signup", "invite", "recovery", "email_change"];
  const type = (allowedTypes as string[]).includes(rawType) ? (rawType as EmailOtpType) : "email";

  if (!tokenHash) {
    return NextResponse.redirect(`${origin}/login?error=missing_token`);
  }

  const client = createSupabaseRouteClient(req);
  if (!client) {
    return NextResponse.redirect(`${origin}/login?error=supabase_unconfigured`);
  }

  const { data, error } = await client.supabase.auth.verifyOtp({ token_hash: tokenHash, type });
  if (error || !data.user) {
    log("warn", "auth_confirm_failed", { error: error?.message ?? "no_user", type });
    return client.applyCookies(NextResponse.redirect(`${origin}/login?error=link_invalid_or_expired`));
  }

  await ensureUserProfile(data.user);
  log("info", "auth_confirm_signed_in", { userId: data.user.id, type });
  return client.applyCookies(NextResponse.redirect(`${origin}${next}`));
}
