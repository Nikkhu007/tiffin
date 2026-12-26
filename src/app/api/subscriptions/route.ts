import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { checkRateLimit } from "@/lib/redis";
import { subscribeSchema } from "@/lib/validation";
import { buildSubscriptionDays } from "@/lib/flows";
import { addDaysIso, isPastDateIst } from "@/lib/date";
import { createRazorpayOrder } from "@/lib/razorpay";
import { log, reportError } from "@/lib/logger";
import { recordLatency } from "@/lib/metrics";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const start = performance.now();
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });

  const page = Math.max(1, Number(req.nextUrl.searchParams.get("page")) || 1);
  const limit = Math.min(50, Math.max(1, Number(req.nextUrl.searchParams.get("limit")) || 10));
  const offset = (page - 1) * limit;

  const { data, error, count } = await supabase
    .from("subscriptions")
    .select(
      "id, kitchen_id, plan_id, start_date, end_date, status, amount_paise, kitchens(name, area, skip_cutoff_hour), plans(name, interval, duration_days), subscription_days(id, service_date, status, per_day_value_paise), payments(id, razorpay_order_id, razorpay_payment_id, amount_paise, status, invoice_number, created_at)",
      { count: "exact" }
    )
    .eq("student_id", auth.user.id)
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);

  if (error) {
    recordLatency(performance.now() - start, true, { route: "/api/subscriptions", method: "GET" });
    await reportError(error, { route: "/api/subscriptions", method: "GET", userId: auth.user.id });
    return NextResponse.json({ error: "Failed to load subscriptions" }, { status: 500 });
  }

  // Sort nested subscription_days chronologically so the student calendar is always ordered
  const items = (data ?? []).map((s) => ({
    ...s,
    subscription_days: [...(s.subscription_days ?? [])].sort((a, b) =>
      a.service_date.localeCompare(b.service_date)
    ),
  }));

  recordLatency(performance.now() - start, false, { route: "/api/subscriptions", method: "GET" });
  return NextResponse.json({ items, total: count ?? 0, page, limit });
}

export async function POST(req: NextRequest) {
  const start = performance.now();
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });

  const rl = await checkRateLimit("subscribe", auth.user.id, 10, "1 m");
  if (!rl.allowed) {
    return NextResponse.json({ error: "Too many subscription requests" }, { status: 429 });
  }

  const headerKey = req.headers.get("idempotency-key")?.trim();
  const raw = await req.json().catch(() => null);
  const parsed = subscribeSchema.safeParse({
    ...raw,
    idempotency_key: headerKey || raw?.idempotency_key,
  });
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const { kitchen_id, plan_id, start_date, idempotency_key } = parsed.data;
  if (isPastDateIst(start_date)) {
    return NextResponse.json(
      { error: "Start date cannot be in the past", fieldErrors: { start_date: ["Choose today or a future date (IST)"] } },
      { status: 400 }
    );
  }

  // Idempotency: return existing subscription if this key was already processed
  const { data: existing } = await supabase
    .from("subscriptions")
    .select("*, payments(*)")
    .eq("idempotency_key", idempotency_key)
    .maybeSingle();
  if (existing) {
    const existingOrder = Array.isArray(existing.payments) ? existing.payments[0] : null;
    return NextResponse.json({
      subscription: existing,
      razorpayOrder: existingOrder?.razorpay_order_id
        ? { id: existingOrder.razorpay_order_id, amount: existing.amount_paise, currency: "INR" }
        : null,
      idempotent: true,
    });
  }

  const { data: plan, error: planErr } = await supabase
    .from("plans")
    .select("id, kitchen_id, duration_days, price_paise, active, kitchens!inner(status)")
    .eq("id", plan_id)
    .eq("kitchen_id", kitchen_id)
    .single();
  const kitchensField = plan?.kitchens as { status?: string } | Array<{ status?: string }> | null | undefined;
  const kitchenStatus = Array.isArray(kitchensField)
    ? kitchensField[0]?.status
    : kitchensField?.status;
  if (planErr || !plan || !plan.active || kitchenStatus !== "approved") {
    return NextResponse.json({ error: "Plan not found, inactive, or kitchen not yet approved" }, { status: 404 });
  }

  const endDate = addDaysIso(start_date, plan.duration_days - 1);

  const { data: sub, error: subErr } = await supabase
    .from("subscriptions")
    .insert({
      student_id: auth.user.id,
      kitchen_id,
      plan_id,
      start_date,
      end_date: endDate,
      status: "pending_payment",
      amount_paise: plan.price_paise,
      idempotency_key,
    })
    .select()
    .single();

  if (subErr || !sub) {
    // Handle concurrent duplicate POST race (Postgres unique_violation 23505)
    if (subErr?.code === "23505") {
      const { data: winner } = await supabase
        .from("subscriptions")
        .select("*, payments(*)")
        .eq("idempotency_key", idempotency_key)
        .maybeSingle();
      if (winner) {
        return NextResponse.json({ subscription: winner, idempotent: true });
      }
    }
    recordLatency(performance.now() - start, true, { route: "/api/subscriptions", method: "POST" });
    await reportError(subErr, { route: "/api/subscriptions", method: "POST", userId: auth.user.id });
    return NextResponse.json({ error: subErr?.message || "Failed to create subscription" }, { status: 400 });
  }

  const days = buildSubscriptionDays({
    subscriptionId: sub.id,
    startDate: start_date,
    durationDays: plan.duration_days as 7 | 30,
    amountPaise: plan.price_paise,
  });
  const { error: daysErr } = await supabase.from("subscription_days").insert(days);
  if (daysErr) {
    await reportError(daysErr, { route: "/api/subscriptions", step: "insert_days", subscriptionId: sub.id });
    return NextResponse.json({ error: "Could not schedule subscription days. Please retry." }, { status: 500 });
  }

  // Create Razorpay test-mode order (resilient wrapper); degrade cleanly if gateway is temporarily down
  let order: { id: string; amount: number; currency: string } | null = null;
  if (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET) {
    try {
      order = await createRazorpayOrder({
        amountPaise: plan.price_paise,
        receipt: `sub_${sub.id.slice(0, 18)}`,
        notes: { subscription_id: sub.id, student_id: auth.user.id },
      });
      await supabase.from("payments").insert({
        subscription_id: sub.id,
        student_id: auth.user.id,
        razorpay_order_id: order.id,
        amount_paise: plan.price_paise,
        status: "created",
        idempotency_key: `pay_${idempotency_key}`,
      });
    } catch (err) {
      await reportError(err, { route: "/api/subscriptions", step: "razorpay_order", subscriptionId: sub.id });
      return NextResponse.json(
        {
          subscription: sub,
          razorpayOrder: null,
          error: "Subscription saved, but Razorpay checkout is temporarily unavailable. Retry payment from My Plan.",
        },
        { status: 502 }
      );
    }
  }

  recordLatency(performance.now() - start, false, { route: "/api/subscriptions", method: "POST" });
  log("info", "subscription_created", { subscriptionId: sub.id, userId: auth.user.id, amountPaise: plan.price_paise });
  return NextResponse.json({ subscription: sub, razorpayOrder: order }, { status: 201 });
}
