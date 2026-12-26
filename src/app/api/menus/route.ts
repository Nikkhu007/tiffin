import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  bumpCacheVersion,
  checkRateLimit,
  getCacheVersion,
  getOrSetSingleFlight,
} from "@/lib/redis";
import { menuPublishSchema, sanitizeSearchTerm, uuidSchema } from "@/lib/validation";
import { todayIst } from "@/lib/date";
import { log, reportError } from "@/lib/logger";
import { recordLatency } from "@/lib/metrics";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const start = performance.now();
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const rl = await checkRateLimit("menus_get", ip, 60, "1 m");
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }

  const rawKitchenId = req.nextUrl.searchParams.get("kitchen_id") || "";
  if (rawKitchenId && !uuidSchema.safeParse(rawKitchenId).success) {
    return NextResponse.json({ error: "Invalid kitchen_id" }, { status: 400 });
  }
  const serviceDate = req.nextUrl.searchParams.get("date") || todayIst();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(serviceDate)) {
    return NextResponse.json({ error: "Use YYYY-MM-DD date format" }, { status: 400 });
  }
  const q = sanitizeSearchTerm(req.nextUrl.searchParams.get("q") || "");
  const page = Math.max(1, Number(req.nextUrl.searchParams.get("page")) || 1);
  const limit = Math.min(50, Math.max(1, Number(req.nextUrl.searchParams.get("limit")) || 20));
  const offset = (page - 1) * limit;

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });
  }

  const ver = await getCacheVersion("menus");
  const cacheKey = `tiffin:menus:v${ver}:${rawKitchenId}:${serviceDate}:${q}:${page}:${limit}`;

  try {
    const { value, cached } = await getOrSetSingleFlight(cacheKey, 120, async () => {
      if (q) {
        // Filter matching menu IDs server-side BEFORE paginating so totals & pages stay accurate
        const { data: matchRows, error: matchErr } = await supabase
          .from("menu_items")
          .select("menu_id")
          .ilike("name", `%${q}%`)
          .limit(200);
        if (matchErr) throw matchErr;
        const menuIds = Array.from(new Set((matchRows ?? []).map((r) => r.menu_id)));
        if (menuIds.length === 0) {
          return { items: [], total: 0, page, limit };
        }
        let fq = supabase
          .from("menus")
          .select(
            "id, kitchen_id, service_date, published, published_at, notes, menu_items(id, meal_slot, name, description, is_veg, sort_order)",
            { count: "exact" }
          )
          .in("id", menuIds)
          .eq("service_date", serviceDate)
          .eq("published", true)
          .order("published_at", { ascending: false })
          .range(offset, offset + limit - 1);
        if (rawKitchenId) fq = fq.eq("kitchen_id", rawKitchenId);
        const { data, error, count } = await fq;
        if (error) throw error;
        return { items: data ?? [], total: count ?? 0, page, limit };
      }

      let query = supabase
        .from("menus")
        .select(
          "id, kitchen_id, service_date, published, published_at, notes, menu_items(id, meal_slot, name, description, is_veg, sort_order)",
          { count: "exact" }
        )
        .eq("service_date", serviceDate)
        .eq("published", true)
        .order("published_at", { ascending: false })
        .range(offset, offset + limit - 1);

      if (rawKitchenId) query = query.eq("kitchen_id", rawKitchenId);
      const { data, error, count } = await query;
      if (error) throw error;
      return { items: data ?? [], total: count ?? 0, page, limit };
    });

    recordLatency(performance.now() - start, false, { route: "/api/menus", method: "GET" });
    return NextResponse.json({ ...value, cached });
  } catch (error) {
    recordLatency(performance.now() - start, true, { route: "/api/menus", method: "GET" });
    await reportError(error, { route: "/api/menus", method: "GET" });
    return NextResponse.json({ error: "Failed to load menus" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const start = performance.now();
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });
  }
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const rl = await checkRateLimit("menus_post", auth.user.id, 20, "1 m");
  if (!rl.allowed) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const body = await req.json().catch(() => null);
  const parsed = menuPublishSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const { kitchen_id, service_date, notes, published, items } = parsed.data;
  const { data: menu, error: menuErr } = await supabase
    .from("menus")
    .upsert(
      {
        kitchen_id,
        service_date,
        notes,
        published,
        published_at: published ? new Date().toISOString() : null,
      },
      { onConflict: "kitchen_id,service_date" }
    )
    .select()
    .single();

  if (menuErr || !menu) {
    recordLatency(performance.now() - start, true, { route: "/api/menus", method: "POST" });
    await reportError(menuErr, { route: "/api/menus", method: "POST", userId: auth.user.id });
    return NextResponse.json({ error: menuErr?.message || "Failed to publish menu" }, { status: 400 });
  }

  // Insert-before-delete so a failed insert never wipes the existing published menu
  const { data: existingItems } = await supabase
    .from("menu_items")
    .select("id")
    .eq("menu_id", menu.id);
  const oldIds = (existingItems ?? []).map((r) => r.id);

  const { error: itemsErr } = await supabase.from("menu_items").insert(
    items.map((it, idx) => ({ ...it, menu_id: menu.id, sort_order: idx }))
  );
  if (itemsErr) {
    return NextResponse.json({ error: itemsErr.message }, { status: 400 });
  }
  if (oldIds.length > 0) {
    await supabase.from("menu_items").delete().in("id", oldIds);
  }

  // O(1) Redis namespace invalidation (single INCR command on Upstash free tier)
  await bumpCacheVersion("menus");
  recordLatency(performance.now() - start, false, { route: "/api/menus", method: "POST" });
  log("info", "menu_published", { kitchenId: kitchen_id, serviceDate: service_date, userId: auth.user.id });
  return NextResponse.json({ menu, itemCount: items.length }, { status: 201 });
}
