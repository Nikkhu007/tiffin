import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { checkRateLimit } from "@/lib/redis";
import { emailSchema } from "@/lib/validation";
import { log } from "@/lib/logger";

/**
 * Email magic-link sign-in. Phone OTP stays in place for later, but it needs an
 * SMS provider, so email is the path that works on a plain Supabase project.
 */
export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const rl = await checkRateLimit("auth_email", ip, 5, "1 m");
  if (!rl.allowed) {
    return NextResponse.json({ error: "Too many sign-in attempts. Please wait a minute." }, { status: 429 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const body = await req.json().catch(() => null);
  const parsed = emailSchema.safeParse(body?.email);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", fieldErrors: { email: parsed.error.issues.map((i) => i.message) } },
      { status: 400 }
    );
  }

  const appUrl = process.env.NEXT_PUBLIC_APP_URL || new URL(req.url).origin;
  const { error } = await supabase.auth.signInWithOtp({
    email: parsed.data,
    options: { emailRedirectTo: `${appUrl.replace(/\/$/, "")}/auth/callback?next=/dashboard` },
  });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  log("info", "auth_email_link_sent", { domain: parsed.data.split("@")[1] });
  return NextResponse.json({ sent: true });
}
