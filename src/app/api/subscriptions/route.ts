import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { checkRateLimit } from "@/lib/redis";
import { subscribeSchema } from "@/lib/validation";
import { buildSubscriptionDays } from "@/lib/flows";
import { createRazorpayOrder } from "@/lib/razorpay";
import { log, reportError } from "@/lib/logger";

export async function GET(req: NextRequest) {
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
      "id, kitchen_id, plan_id, start_date, end_date, status, amount_paise, kitchens(name, area), plans(name, interval, duration_days), subscription_days(id, service_date, status, per_day_value_paise)",
      { count: "exact" }
    )
    .eq("student_id", auth.user.id)
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);

  if (error) {
    await reportError(error, { route: "/api/subscriptions", method: "GET", userId: auth.user.id });
    return NextResponse.json({ error: "Failed to load subscriptions" }, { status: 500 });
  }
  return NextResponse.json({ items: data ?? [], total: count ?? 0, page, limit });
}

export async function POST(req: NextRequest) {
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

  // Idempotency: return existing subscription if this key was already processed
  const { data: existing } = await supabase
    .from("subscriptions")
    .select("*, payments(*)")
    .eq("idempotency_key", idempotency_key)
    .maybeSingle();
  if (existing) {
    return NextResponse.json({ subscription: existing, idempotent: true });
  }

  const { data: plan, error: planErr } = await supabase
    .from("plans")
    .select("id, kitchen_id, duration_days, price_paise, active")
    .eq("id", plan_id)
    .eq("kitchen_id", kitchen_id)
    .single();
  if (planErr || !plan || !plan.active) {
    return NextResponse.json({ error: "Plan not found or inactive" }, { status: 404 });
  }

  const [y, m, d] = start_date.split("-").map(Number);
  const endDate = new Date(Date.UTC(y, m - 1, d + plan.duration_days - 1)).toISOString().slice(0, 10);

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
    await reportError(subErr, { route: "/api/subscriptions", method: "POST", userId: auth.user.id });
    return NextResponse.json({ error: subErr?.message || "Failed to create subscription" }, { status: 400 });
  }

  const days = buildSubscriptionDays({
    subscriptionId: sub.id,
    startDate: start_date,
    durationDays: plan.duration_days as 7 | 30,
    amountPaise: plan.price_paise,
  });
  await supabase.from("subscription_days").insert(days);

  // Create Razorpay test-mode order (resilient wrapper)
  let order: { id: string; amount: number; currency: string } | null = null;
  if (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET) {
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
  }

  log("info", "subscription_created", { subscriptionId: sub.id, userId: auth.user.id, amountPaise: plan.price_paise });
  return NextResponse.json({ subscription: sub, razorpayOrder: order }, { status: 201 });
}
