import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { checkRateLimit } from "@/lib/redis";
import { otpVerifySchema, phoneSchema } from "@/lib/validation";
import { GENERIC_AUTH_ERROR } from "@/lib/security";
import { log } from "@/lib/logger";

export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const rl = await checkRateLimit("auth_otp", ip, 5, "1 m");
  if (!rl.allowed) {
    return NextResponse.json({ error: "Too many OTP attempts. Please wait a minute." }, { status: 429 });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });

  const body = await req.json().catch(() => null);
  if (body?.action === "verify") {
    const parsed = otpVerifySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Validation failed", fieldErrors: parsed.error.flatten().fieldErrors },
        { status: 400 }
      );
    }
    const { data, error } = await supabase.auth.verifyOtp({
      phone: parsed.data.phone,
      token: parsed.data.token,
      type: "sms",
    });
    if (error) {
      log("warn", "auth_otp_verify_failed", { reason: error.message });
      return NextResponse.json({ error: GENERIC_AUTH_ERROR }, { status: 401 });
    }
    log("info", "auth_otp_verified", { userId: data.user?.id });
    return NextResponse.json({ user: data.user });
  }

  const parsedPhone = phoneSchema.safeParse(body?.phone);
  if (!parsedPhone.success) {
    return NextResponse.json(
      { error: "Validation failed", fieldErrors: { phone: parsedPhone.error.issues.map((i) => i.message) } },
      { status: 400 }
    );
  }
  const { error } = await supabase.auth.signInWithOtp({ phone: parsedPhone.data });
  if (error) {
    log("warn", "auth_otp_send_failed", { reason: error.message });
    return NextResponse.json({ error: GENERIC_AUTH_ERROR }, { status: 400 });
  }
  log("info", "auth_otp_sent", { phoneSuffix: parsedPhone.data.slice(-4) });
  return NextResponse.json({ sent: true });
}
