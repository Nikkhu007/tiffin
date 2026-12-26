import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { checkRateLimit } from "@/lib/redis";
import { emailOtpVerifySchema, emailSchema } from "@/lib/validation";
import {
  createSupabaseRouteClient,
  ensureUserProfile,
  mapAuthError,
  resolveAppOrigin,
  sanitizeAuthUser,
} from "@/lib/auth-helpers";
import { log } from "@/lib/logger";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

/**
 * Email sign-in endpoint:
 * - Default POST `{ email }`: sends a device-independent implicit magic link
 *   (and 6-digit OTP when the Supabase Magic Link template includes `{{ .Token }}`).
 * - POST `{ action: "verify", email, token }`: verifies the email OTP code
 *   server-side and writes httpOnly session cookies directly onto the response.
 */
export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const rl = await checkRateLimit("auth_email", ip, 5, "1 m");
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many sign-in attempts. Please wait a minute." },
      { status: 429, headers: { "Retry-After": "60", ...NO_STORE_HEADERS } }
    );
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    return NextResponse.json(
      { error: "Supabase not configured" },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const body = await req.json().catch(() => null);

  if (body?.action === "verify") {
    const parsed = emailOtpVerifySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Validation failed", fieldErrors: parsed.error.flatten().fieldErrors },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }

    const client = createSupabaseRouteClient(req);
    if (!client) {
      return NextResponse.json(
        { error: "Supabase not configured" },
        { status: 503, headers: NO_STORE_HEADERS }
      );
    }

    const { data, error } = await client.supabase.auth.verifyOtp({
      email: parsed.data.email,
      token: parsed.data.token,
      type: "email",
    });

    if (error || !data.user) {
      log("warn", "auth_email_otp_verify_failed", { reason: error?.message ?? "no_user" });
      const mapped = mapAuthError(error, "email");
      return client.applyCookies(
        NextResponse.json(
          { error: mapped.message },
          {
            status: mapped.status === 400 ? 401 : mapped.status,
            headers:
              mapped.status === 429
                ? { "Retry-After": "60", ...NO_STORE_HEADERS }
                : NO_STORE_HEADERS,
          }
        )
      );
    }

    await ensureUserProfile(data.user);
    log("info", "auth_email_otp_verified", { userId: data.user.id });

    return client.applyCookies(
      NextResponse.json(
        { user: sanitizeAuthUser(data.user) },
        { headers: NO_STORE_HEADERS }
      )
    );
  }

  const parsed = emailSchema.safeParse(body?.email);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", fieldErrors: { email: parsed.error.issues.map((i) => i.message) } },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const appUrl = resolveAppOrigin(req);
  const implicit = createClient(url, anonKey, {
    auth: { flowType: "implicit", persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  const { error } = await implicit.auth.signInWithOtp({
    email: parsed.data,
    options: {
      emailRedirectTo: `${appUrl}/auth/implicit`,
      shouldCreateUser: true,
    },
  });

  if (error) {
    log("warn", "auth_email_link_failed", { reason: error.message });
    const mapped = mapAuthError(error, "email");
    return NextResponse.json(
      { error: mapped.message },
      {
        status: mapped.status,
        headers:
          mapped.status === 429
            ? { "Retry-After": "60", ...NO_STORE_HEADERS }
            : NO_STORE_HEADERS,
      }
    );
  }

  log("info", "auth_email_link_sent", { domain: parsed.data.split("@")[1] });
  return NextResponse.json({ sent: true }, { headers: NO_STORE_HEADERS });
}
