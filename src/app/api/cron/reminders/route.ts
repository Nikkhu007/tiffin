import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { enqueueReminder } from "@/lib/qstash";
import { log } from "@/lib/logger";

export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization");
  if (!secret || auth !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const admin = getSupabaseAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin not configured" }, { status: 503 });
  }

  const twoDaysFromNow = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);
  const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

  // 1. Subscriptions expiring in 2 days
  const { data: expiring } = await admin
    .from("subscriptions")
    .select("id, student_id, end_date")
    .eq("status", "active")
    .eq("end_date", twoDaysFromNow);

  for (const sub of expiring ?? []) {
    await enqueueReminder({
      kind: "subscription_expiring",
      userId: sub.student_id,
      title: "Tiffin plan expiring in 2 days",
      body: `Your subscription ends on ${sub.end_date}. Renew now to keep uninterrupted meals.`,
    });
  }

  // 2. Approved kitchens that have not published tomorrow's menu by 8 PM
  const { data: kitchens } = await admin.from("kitchens").select("id, owner_id, name").eq("status", "approved");
  const { data: menus } = await admin
    .from("menus")
    .select("kitchen_id")
    .eq("service_date", tomorrow)
    .eq("published", true);
  const publishedSet = new Set((menus ?? []).map((m) => m.kitchen_id));

  let menuAlerts = 0;
  for (const k of kitchens ?? []) {
    if (!publishedSet.has(k.id)) {
      menuAlerts += 1;
      await enqueueReminder({
        kind: "menu_unpublished",
        userId: k.owner_id,
        title: `Publish tomorrow's menu for ${k.name}`,
        body: `Students expect the menu for ${tomorrow} by 8:00 PM tonight.`,
      });
    }
  }

  log("info", "cron_reminders_completed", {
    expiringCount: expiring?.length ?? 0,
    menuAlerts,
  });
  return NextResponse.json({
    ok: true,
    expiringCount: expiring?.length ?? 0,
    menuAlerts,
  });
}
