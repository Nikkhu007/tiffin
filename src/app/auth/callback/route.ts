import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { log } from "@/lib/logger";

/**
 * Magic-link landing point: exchanges the Supabase auth code for a session
 * cookie and sends the user on to the page they were heading for.
 */
export async function GET(req: NextRequest) {
  const { searchParams, origin } = new URL(req.url);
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

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.redirect(`${origin}/login?error=supabase_unconfigured`);
  }

  const { data, error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    log("warn", "auth_callback_failed", { error: error.message });
    return NextResponse.redirect(`${origin}/login?error=auth_callback_failed`);
  }

  log("info", "auth_callback_signed_in", { userId: data.user?.id });
  return NextResponse.redirect(`${origin}${next}`);
}
