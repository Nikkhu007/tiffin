import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { enqueueReminder } from "@/lib/qstash";
import { addDaysIso, todayIst, tomorrowIst } from "@/lib/date";
import { log } from "@/lib/logger";

export const dynamic = "force-dynamic";

const BATCH_SIZE = 10;

async function runInBatches<T>(items: T[], fn: (item: T) => Promise<void>) {
  let succeeded = 0;
  let failed = 0;
  for (let i = 0; i < items.length; i += BATCH_SIZE) {
    const chunk = items.slice(i, i + BATCH_SIZE);
    const results = await Promise.allSettled(chunk.map(fn));
    for (const r of results) {
      if (r.status === "fulfilled") succeeded += 1;
      else failed += 1;
    }
  }
  return { succeeded, failed };
}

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

  const today = todayIst();
  const tomorrow = tomorrowIst();
  const twoDaysFromNow = addDaysIso(today, 2);
  const sinceUtc = new Date(Date.now() - 18 * 60 * 60 * 1000).toISOString();

  // Deduplicate reminders already created in the last 18 hours (saves QStash free-tier quota)
  const { data: recent } = await admin
    .from("notifications")
    .select("user_id, kind")
    .gte("created_at", sinceUtc);
  const sentRecently = new Set((recent ?? []).map((n) => `${n.kind}:${n.user_id}`));

  // 1. Subscriptions expiring in 2 days (IST)
  const { data: expiring } = await admin
    .from("subscriptions")
    .select("id, student_id, end_date")
    .eq("status", "active")
    .eq("end_date", twoDaysFromNow);

  const expiringTargets = (expiring ?? []).filter(
    (s) => !sentRecently.has(`subscription_expiring:${s.student_id}`)
  );
  const expStats = await runInBatches(expiringTargets, async (sub) => {
    await enqueueReminder({
      kind: "subscription_expiring",
      userId: sub.student_id,
      title: "Tiffin plan expiring in 2 days",
      body: `Your subscription ends on ${sub.end_date}. Renew now to keep uninterrupted meals.`,
    });
  });

  // 2. Approved kitchens that have not published tomorrow's menu by 8 PM IST
  const [{ data: kitchens }, { data: menus }] = await Promise.all([
    admin.from("kitchens").select("id, owner_id, name").eq("status", "approved"),
    admin.from("menus").select("kitchen_id").eq("service_date", tomorrow).eq("published", true),
  ]);
  const publishedSet = new Set((menus ?? []).map((m) => m.kitchen_id));

  const menuTargets = (kitchens ?? []).filter(
    (k) => !publishedSet.has(k.id) && !sentRecently.has(`menu_unpublished:${k.owner_id}`)
  );
  const menuStats = await runInBatches(menuTargets, async (k) => {
    await enqueueReminder({
      kind: "menu_unpublished",
      userId: k.owner_id,
      title: `Publish tomorrow's menu for ${k.name}`,
      body: `Students expect the menu for ${tomorrow} by 8:00 PM IST tonight.`,
    });
  });

  // 3. Best-effort refresh of kitchen_daily_stats materialized view
  const { error: refreshErr } = await admin.rpc("refresh_kitchen_daily_stats");
  if (refreshErr) {
    log("warn", "stats_refresh_skipped", { error: refreshErr.message });
  }

  log("info", "cron_reminders_completed", {
    expiring: expStats,
    menuAlerts: menuStats,
  });
  return NextResponse.json({
    ok: true,
    expiringCount: expStats.succeeded,
    menuAlerts: menuStats.succeeded,
    failed: expStats.failed + menuStats.failed,
  });
}
