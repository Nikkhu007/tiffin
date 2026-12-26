import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { checkRateLimit } from "@/lib/redis";
import { skipSchema } from "@/lib/validation";
import { evaluateSkipEligibility } from "@/lib/flows";
import { log, reportError } from "@/lib/logger";
import { recordLatency } from "@/lib/metrics";

export const dynamic = "force-dynamic";

const RPC_ERROR_MAP: Record<string, { status: number; message: string }> = {
  DAY_NOT_FOUND: { status: 404, message: "Subscription day not found" },
  FORBIDDEN: { status: 403, message: "You can only skip your own meals" },
  SUBSCRIPTION_NOT_ACTIVE: { status: 409, message: "Subscription is not active" },
  ALREADY_SKIPPED: { status: 409, message: "This day is already skipped" },
  ALREADY_DELIVERED: { status: 409, message: "Delivered meals cannot be skipped" },
  CUTOFF_PASSED: { status: 409, message: "Skip cutoff (9:00 PM IST previous night) has passed" },
};

export async function POST(req: NextRequest) {
  const start = performance.now();
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });

  const rl = await checkRateLimit("skips_post", auth.user.id, 20, "1 m");
  if (!rl.allowed) return NextResponse.json({ error: "Too many skip requests" }, { status: 429 });

  const body = await req.json().catch(() => null);
  const parsed = skipSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const { subscription_day_id, reason } = parsed.data;

  // Prefer the atomic Postgres RPC from migration 0007 so updates + skip + credit are 100% ACID
  const rpcRes = await supabase.rpc("skip_subscription_day", {
    p_day_id: subscription_day_id,
    p_reason: reason ?? null,
  });

  if (!rpcRes.error && rpcRes.data) {
    const out = rpcRes.data as { skip_id: string; service_date: string; credited_paise: number };
    recordLatency(performance.now() - start, false, { route: "/api/skips", method: "POST" });
    log("info", "day_skipped_rpc", {
      userId: auth.user.id,
      subscriptionDayId: subscription_day_id,
      creditedPaise: out.credited_paise,
    });
    return NextResponse.json(
      { skip: { id: out.skip_id, service_date: out.service_date }, credited_paise: out.credited_paise },
      { status: 201 }
    );
  }

  if (rpcRes.error) {
    const msg = rpcRes.error.message || "";
    const mapped = Object.entries(RPC_ERROR_MAP).find(([code]) => msg.includes(code));
    if (mapped) {
      return NextResponse.json({ error: mapped[1].message }, { status: mapped[1].status });
    }
    // If migration 0007 is not yet applied (function missing), fall through to safe guarded path
    const missingFn =
      rpcRes.error.code === "PGRST202" ||
      rpcRes.error.code === "42883" ||
      msg.includes("skip_subscription_day");
    if (!missingFn) {
      await reportError(rpcRes.error, { route: "/api/skips", step: "rpc", userId: auth.user.id });
      return NextResponse.json({ error: "Could not skip day" }, { status: 500 });
    }
  }

  // Fallback guarded non-RPC path (for environments before migration 0007 is run)
  const { data: day, error: dayErr } = await supabase
    .from("subscription_days")
    .select(
      "id, subscription_id, service_date, status, per_day_value_paise, subscriptions!inner(student_id, kitchen_id, status, kitchens(skip_cutoff_hour))"
    )
    .eq("id", subscription_day_id)
    .single();

  if (dayErr || !day) {
    return NextResponse.json({ error: "Subscription day not found" }, { status: 404 });
  }

  const subRaw = Array.isArray(day.subscriptions) ? day.subscriptions[0] : day.subscriptions;
  const sub = subRaw as {
    student_id: string;
    kitchen_id: string;
    status: string;
    kitchens?: { skip_cutoff_hour?: number } | Array<{ skip_cutoff_hour?: number }> | null;
  };
  if (sub.student_id !== auth.user.id) {
    return NextResponse.json({ error: "You can only skip your own meals" }, { status: 403 });
  }
  const kitchenObj = Array.isArray(sub.kitchens) ? sub.kitchens[0] : sub.kitchens;
  const cutoffHourIst = kitchenObj?.skip_cutoff_hour ?? 21;

  const check = evaluateSkipEligibility({ day, cutoffHourIst });
  if (!check.ok) {
    return NextResponse.json({ error: check.reason }, { status: 409 });
  }

  // Conditional update ensures concurrent clicks cannot double-skip
  const { data: updated, error: updErr } = await supabase
    .from("subscription_days")
    .update({ status: "skipped" })
    .eq("id", day.id)
    .eq("status", "scheduled")
    .select("id")
    .maybeSingle();

  if (updErr) {
    await reportError(updErr, { route: "/api/skips", userId: auth.user.id });
    return NextResponse.json({ error: "Could not skip day" }, { status: 400 });
  }
  if (!updated) {
    return NextResponse.json({ error: "This day is already skipped or delivered" }, { status: 409 });
  }

  const { data: skipRow, error: skipErr } = await supabase
    .from("skips")
    .insert({
      subscription_id: day.subscription_id,
      subscription_day_id: day.id,
      student_id: auth.user.id,
      service_date: day.service_date,
      reason: reason || null,
      credited_paise: check.creditedPaise,
    })
    .select()
    .single();

  if (skipErr || !skipRow) {
    // Roll back status so day is never stuck skipped without credit
    await supabase.from("subscription_days").update({ status: "scheduled" }).eq("id", day.id);
    return NextResponse.json({ error: skipErr?.message || "Failed to record skip" }, { status: 400 });
  }

  const { error: credErr } = await supabase.from("credits").insert({
    student_id: auth.user.id,
    skip_id: skipRow.id,
    amount_paise: check.creditedPaise,
    description: `Skipped tiffin on ${day.service_date}`,
  });
  if (credErr) {
    await reportError(credErr, { route: "/api/skips", step: "credit_insert", skipId: skipRow.id });
  }

  recordLatency(performance.now() - start, false, { route: "/api/skips", method: "POST" });
  log("info", "day_skipped", {
    userId: auth.user.id,
    subscriptionDayId: day.id,
    creditedPaise: check.creditedPaise,
  });
  return NextResponse.json({ skip: skipRow, credited_paise: check.creditedPaise }, { status: 201 });
}
