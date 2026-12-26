import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { bumpCacheVersion } from "@/lib/redis";
import { kitchenStatusSchema } from "@/lib/validation";
import { log, reportError } from "@/lib/logger";

export const dynamic = "force-dynamic";

async function requireSuperAdmin() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return { error: NextResponse.json({ error: "Supabase not configured" }, { status: 503 }) };
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return { error: NextResponse.json({ error: "Authentication required" }, { status: 401 }) };

  const { data: profile } = await supabase
    .from("users")
    .select("role")
    .eq("id", auth.user.id)
    .single();
  if (profile?.role !== "super_admin") {
    return { error: NextResponse.json({ error: "Super admin access required" }, { status: 403 }) };
  }
  return { supabase, user: auth.user };
}

export async function GET() {
  const gate = await requireSuperAdmin();
  if ("error" in gate) return gate.error;

  const [{ data: kitchens, error: kErr }, { data: audit, error: aErr }] = await Promise.all([
    gate.supabase
      .from("kitchens")
      .select("id, name, area, address, is_veg, status, owner_id, created_at")
      .order("created_at", { ascending: false })
      .limit(100),
    gate.supabase
      .from("audit_log")
      .select("id, actor_id, action, entity_type, entity_id, metadata, created_at")
      .order("created_at", { ascending: false })
      .limit(30),
  ]);

  if (kErr || aErr) {
    await reportError(kErr || aErr, { route: "/api/admin/overview", method: "GET" });
    return NextResponse.json({ error: "Failed to load admin overview" }, { status: 500 });
  }

  let dailyStats: unknown[] = [];
  const admin = getSupabaseAdmin();
  if (admin) {
    const { data: stats } = await admin
      .from("kitchen_daily_stats")
      .select("*")
      .order("service_date", { ascending: false })
      .limit(20);
    dailyStats = stats ?? [];
  }

  return NextResponse.json({
    kitchens: kitchens ?? [],
    auditLog: audit ?? [],
    dailyStats,
  });
}

export async function PATCH(req: NextRequest) {
  const gate = await requireSuperAdmin();
  if ("error" in gate) return gate.error;

  const body = await req.json().catch(() => null);
  const parsed = kitchenStatusSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const { kitchen_id, status } = parsed.data;
  const { data, error } = await gate.supabase
    .from("kitchens")
    .update({ status })
    .eq("id", kitchen_id)
    .select("id, name, status")
    .single();

  if (error || !data) {
    return NextResponse.json({ error: error?.message || "Kitchen not found" }, { status: 400 });
  }

  const admin = getSupabaseAdmin();
  if (admin) {
    await admin.from("audit_log").insert({
      actor_id: gate.user.id,
      action: `kitchen.${status}`,
      entity_type: "kitchen",
      entity_id: kitchen_id,
      metadata: { name: data.name, status },
    });
  }

  await bumpCacheVersion("kitchens");
  log("info", "admin_kitchen_status_changed", { kitchenId: kitchen_id, status, actorId: gate.user.id });
  return NextResponse.json({ kitchen: data });
}
