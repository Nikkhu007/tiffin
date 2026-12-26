import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { deliveryMarkSchema } from "@/lib/validation";
import { todayIst } from "@/lib/date";
import { checkRateLimit } from "@/lib/redis";
import { log, reportError } from "@/lib/logger";
import { recordLatency } from "@/lib/metrics";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const start = performance.now();
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });

  const serviceDate = req.nextUrl.searchParams.get("date") || todayIst();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(serviceDate)) {
    return NextResponse.json({ error: "Use YYYY-MM-DD format" }, { status: 400 });
  }
  const page = Math.max(1, Number(req.nextUrl.searchParams.get("page")) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.nextUrl.searchParams.get("limit")) || 25));
  const offset = (page - 1) * limit;

  // Exclude skipped meals and unpaid subscriptions so staff never deliver skipped/unpaid tiffins
  const { data, error, count } = await supabase
    .from("subscription_days")
    .select(
      "id, subscription_id, service_date, status, subscriptions!inner(student_id, kitchen_id, status, users!subscriptions_student_id_fkey(full_name, phone, pg_name, address_line)), deliveries(id, delivered, delivered_at, notes)",
      { count: "exact" }
    )
    .eq("service_date", serviceDate)
    .neq("status", "skipped")
    .eq("subscriptions.status", "active")
    .order("service_date", { ascending: true })
    .range(offset, offset + limit - 1);

  if (error) {
    recordLatency(performance.now() - start, true, { route: "/api/deliveries", method: "GET" });
    await reportError(error, { route: "/api/deliveries", method: "GET", userId: auth.user.id });
    return NextResponse.json({ error: "Failed to load deliveries" }, { status: 500 });
  }
  recordLatency(performance.now() - start, false, { route: "/api/deliveries", method: "GET" });
  return NextResponse.json({ items: data ?? [], total: count ?? 0, page, limit, date: serviceDate });
}

export async function POST(req: NextRequest) {
  const start = performance.now();
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });

  const rl = await checkRateLimit("deliveries_post", auth.user.id, 60, "1 m");
  if (!rl.allowed) return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  const body = await req.json().catch(() => null);
  const parsed = deliveryMarkSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const { subscription_day_id, delivered, notes } = parsed.data;
  const { data: day, error: dayErr } = await supabase
    .from("subscription_days")
    .select("id, service_date, status, subscriptions!inner(kitchen_id, student_id, status)")
    .eq("id", subscription_day_id)
    .single();
  if (dayErr || !day) {
    return NextResponse.json({ error: "Subscription day not found" }, { status: 404 });
  }
  if (day.status === "skipped") {
    return NextResponse.json({ error: "Cannot mark a skipped meal as delivered" }, { status: 409 });
  }

  const sub = Array.isArray(day.subscriptions) ? day.subscriptions[0] : day.subscriptions;
  const { data: delivery, error } = await supabase
    .from("deliveries")
    .upsert(
      {
        subscription_day_id,
        kitchen_id: sub.kitchen_id,
        student_id: sub.student_id,
        marked_by: auth.user.id,
        service_date: day.service_date,
        delivered,
        delivered_at: delivered ? new Date().toISOString() : null,
        notes: notes ?? null,
      },
      { onConflict: "subscription_day_id" }
    )
    .select()
    .single();

  if (error) {
    recordLatency(performance.now() - start, true, { route: "/api/deliveries", method: "POST" });
    await reportError(error, { route: "/api/deliveries", method: "POST", userId: auth.user.id });
    return NextResponse.json({ error: error.message }, { status: 403 });
  }

  await supabase
    .from("subscription_days")
    .update({ status: delivered ? "delivered" : "scheduled" })
    .eq("id", subscription_day_id)
    .neq("status", "skipped");

  recordLatency(performance.now() - start, false, { route: "/api/deliveries", method: "POST" });
  log("info", "delivery_marked", { subscriptionDayId: subscription_day_id, delivered, userId: auth.user.id });
  return NextResponse.json({ delivery });
}
