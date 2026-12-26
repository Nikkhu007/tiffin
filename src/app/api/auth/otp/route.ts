import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit } from "@/lib/redis";
import { otpVerifySchema, phoneSchema } from "@/lib/validation";
import {
  createSupabaseRouteClient,
  ensureUserProfile,
  mapAuthError,
  sanitizeAuthUser,
} from "@/lib/auth-helpers";
import { log } from "@/lib/logger";

export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const rl = await checkRateLimit("auth_otp", ip, 5, "1 m");
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many OTP attempts. Please wait a minute." },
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
  if (body?.action === "verify") {
    const parsed = otpVerifySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Validation failed", fieldErrors: parsed.error.flatten().fieldErrors },
        { status: 400, headers: NO_STORE_HEADERS }
      );
    }
    const { data, error } = await client.supabase.auth.verifyOtp({
      phone: parsed.data.phone,
      token: parsed.data.token,
      type: "sms",
    });
    if (error || !data.user) {
      log("warn", "auth_otp_verify_failed", { reason: error?.message ?? "no_user" });
      const mapped = mapAuthError(error, "phone");
      return client.applyCookies(
        NextResponse.json(
          { error: mapped.message },
          {
            status: mapped.status,
            headers:
              mapped.status === 429
                ? { "Retry-After": "60", ...NO_STORE_HEADERS }
                : NO_STORE_HEADERS,
          }
        )
      );
    }

    await ensureUserProfile(data.user);
    log("info", "auth_otp_verified", { userId: data.user.id });
    return client.applyCookies(
      NextResponse.json(
        { user: sanitizeAuthUser(data.user) },
        { headers: NO_STORE_HEADERS }
      )
    );
  }

  const parsedPhone = phoneSchema.safeParse(body?.phone);
  if (!parsedPhone.success) {
    return NextResponse.json(
      { error: "Validation failed", fieldErrors: { phone: parsedPhone.error.issues.map((i) => i.message) } },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }
  const { error } = await client.supabase.auth.signInWithOtp({ phone: parsedPhone.data });
  if (error) {
    log("warn", "auth_otp_send_failed", { reason: error.message });
    const mapped = mapAuthError(error, "phone");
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
  log("info", "auth_otp_sent", { phoneSuffix: parsedPhone.data.slice(-4) });
  return NextResponse.json({ sent: true }, { headers: NO_STORE_HEADERS });
}
