import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { bulkDeliveryMarkSchema } from "@/lib/validation";
import { checkRateLimit } from "@/lib/redis";
import { log, reportError } from "@/lib/logger";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });

  const rl = await checkRateLimit("deliveries_bulk", auth.user.id, 10, "1 m");
  if (!rl.allowed) return NextResponse.json({ error: "Too many bulk updates" }, { status: 429 });

  const body = await req.json().catch(() => null);
  const parsed = bulkDeliveryMarkSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const { subscription_day_ids, delivered } = parsed.data;
  // Never overwrite skipped days or unpaid subscriptions
  const { data: days, error: daysErr } = await supabase
    .from("subscription_days")
    .select("id, service_date, status, subscriptions!inner(kitchen_id, student_id, status)")
    .in("id", subscription_day_ids)
    .neq("status", "skipped")
    .eq("subscriptions.status", "active");

  if (daysErr || !days || days.length === 0) {
    return NextResponse.json({ error: "No eligible active delivery days found" }, { status: 404 });
  }

  const nowIso = new Date().toISOString();
  const rows = days.map((day) => {
    const sub = Array.isArray(day.subscriptions) ? day.subscriptions[0] : day.subscriptions;
    return {
      subscription_day_id: day.id,
      kitchen_id: sub.kitchen_id,
      student_id: sub.student_id,
      marked_by: auth.user!.id,
      service_date: day.service_date,
      delivered,
      delivered_at: delivered ? nowIso : null,
    };
  });

  const { error } = await supabase
    .from("deliveries")
    .upsert(rows, { onConflict: "subscription_day_id" });
  if (error) {
    await reportError(error, { route: "/api/deliveries/bulk", userId: auth.user.id });
    return NextResponse.json({ error: error.message }, { status: 403 });
  }

  await supabase
    .from("subscription_days")
    .update({ status: delivered ? "delivered" : "scheduled" })
    .in("id", rows.map((r) => r.subscription_day_id))
    .neq("status", "skipped");

  log("info", "deliveries_bulk_marked", {
    count: rows.length,
    delivered,
    userId: auth.user.id,
  });
  return NextResponse.json({ updated: rows.length, delivered });
}
