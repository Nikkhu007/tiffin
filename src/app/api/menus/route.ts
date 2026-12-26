import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { cacheGet, cacheSet, checkRateLimit, invalidatePrefix } from "@/lib/redis";
import { menuPublishSchema } from "@/lib/validation";
import { log, reportError } from "@/lib/logger";

export async function GET(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const rl = await checkRateLimit("menus_get", ip, 60, "1 m");
  if (!rl.allowed) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const kitchenId = req.nextUrl.searchParams.get("kitchen_id") || "";
  const serviceDate = req.nextUrl.searchParams.get("date") || new Date().toISOString().slice(0, 10);
  const q = (req.nextUrl.searchParams.get("q") || "").trim().toLowerCase();
  const page = Math.max(1, Number(req.nextUrl.searchParams.get("page")) || 1);
  const limit = Math.min(50, Math.max(1, Number(req.nextUrl.searchParams.get("limit")) || 20));
  const offset = (page - 1) * limit;

  const cacheKey = `tiffin:menus:${kitchenId}:${serviceDate}:${q}:${page}:${limit}`;
  const cached = await cacheGet<{ items: unknown[]; total: number; page: number; limit: number }>(
    cacheKey
  );
  if (cached) return NextResponse.json({ ...cached, cached: true });

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });
  }

  let query = supabase
    .from("menus")
    .select("id, kitchen_id, service_date, published, published_at, notes, menu_items(id, meal_slot, name, description, is_veg, sort_order)", { count: "exact" })
    .eq("service_date", serviceDate)
    .eq("published", true)
    .order("published_at", { ascending: false })
    .range(offset, offset + limit - 1);

  if (kitchenId) query = query.eq("kitchen_id", kitchenId);

  const { data, error, count } = await query;
  if (error) {
    await reportError(error, { route: "/api/menus", method: "GET" });
    return NextResponse.json({ error: "Failed to load menus" }, { status: 500 });
  }

  const items = q
    ? (data ?? []).filter((m) =>
        (m.menu_items ?? []).some((it: { name: string }) => it.name.toLowerCase().includes(q))
      )
    : data ?? [];

  const payload = { items, total: count ?? items.length, page, limit };
  await cacheSet(cacheKey, payload, 120);
  return NextResponse.json({ ...payload, cached: false });
}

export async function POST(req: NextRequest) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });
  }
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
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
    await reportError(menuErr, { route: "/api/menus", method: "POST", userId: auth.user.id });
    return NextResponse.json({ error: menuErr?.message || "Failed to publish menu" }, { status: 400 });
  }

  await supabase.from("menu_items").delete().eq("menu_id", menu.id);
  const { error: itemsErr } = await supabase.from("menu_items").insert(
    items.map((it, idx) => ({ ...it, menu_id: menu.id, sort_order: idx }))
  );
  if (itemsErr) {
    return NextResponse.json({ error: itemsErr.message }, { status: 400 });
  }

  // Explicit Redis cache invalidation after owner edit
  await invalidatePrefix(`tiffin:menus:${kitchen_id}:`);
  await invalidatePrefix("tiffin:menus::");
  log("info", "menu_published", { kitchenId: kitchen_id, serviceDate: service_date, userId: auth.user.id });
  return NextResponse.json({ menu, itemCount: items.length }, { status: 201 });
}
