import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { checkRateLimit } from "@/lib/redis";
import { emailSchema } from "@/lib/validation";
import { GENERIC_AUTH_ERROR } from "@/lib/security";
import { log } from "@/lib/logger";

export const dynamic = "force-dynamic";

/**
 * Email sign-in link (device-independent implicit flow).
 */
export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const rl = await checkRateLimit("auth_email", ip, 5, "1 m");
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many sign-in attempts. Please wait a minute." },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });
  }

  const body = await req.json().catch(() => null);
  const parsed = emailSchema.safeParse(body?.email);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", fieldErrors: { email: parsed.error.issues.map((i) => i.message) } },
      { status: 400 }
    );
  }

  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || new URL(req.url).origin).replace(/\/$/, "");
  const implicit = createClient(url, anonKey, {
    auth: { flowType: "implicit", persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  const { error } = await implicit.auth.signInWithOtp({
    email: parsed.data,
    options: { emailRedirectTo: `${appUrl}/auth/implicit` },
  });

  if (error) {
    log("warn", "auth_email_link_failed", { reason: error.message });
    return NextResponse.json({ error: GENERIC_AUTH_ERROR }, { status: 400 });
  }

  log("info", "auth_email_link_sent", { domain: parsed.data.split("@")[1] });
  return NextResponse.json({ sent: true });
}
