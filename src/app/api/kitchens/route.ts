import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { cacheGet, cacheSet, checkRateLimit, invalidatePrefix } from "@/lib/redis";
import { kitchenCreateSchema } from "@/lib/validation";
import { log, reportError } from "@/lib/logger";

export async function GET(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const rl = await checkRateLimit("kitchens_get", ip, 60, "1 m");
  if (!rl.allowed) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }

  const q = (req.nextUrl.searchParams.get("q") || "").trim().toLowerCase();
  const area = (req.nextUrl.searchParams.get("area") || "Ravet").trim();
  const page = Math.max(1, Number(req.nextUrl.searchParams.get("page")) || 1);
  const limit = Math.min(50, Math.max(1, Number(req.nextUrl.searchParams.get("limit")) || 12));
  const offset = (page - 1) * limit;

  const cacheKey = `tiffin:kitchens:${area}:${q}:${page}:${limit}`;
  const cached = await cacheGet<{ items: unknown[]; total: number; page: number; limit: number }>(
    cacheKey
  );
  if (cached) {
    return NextResponse.json({ ...cached, cached: true });
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY." },
      { status: 503 }
    );
  }

  let query = supabase
    .from("kitchens")
    .select("id, name, description, area, address, is_veg, image_url, status, plans(id, name, interval, duration_days, meals_per_day, price_paise, active)", { count: "exact" })
    .eq("status", "approved")
    .ilike("area", `%${area}%`)
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);

  if (q) {
    query = query.ilike("name", `%${q}%`);
  }

  const { data, error, count } = await query;
  if (error) {
    await reportError(error, { route: "/api/kitchens", method: "GET" });
    return NextResponse.json({ error: "Failed to load kitchens" }, { status: 500 });
  }

  const payload = { items: data ?? [], total: count ?? 0, page, limit };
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
  const parsed = kitchenCreateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const { data, error } = await supabase
    .from("kitchens")
    .insert({ ...parsed.data, owner_id: auth.user.id, status: "pending" })
    .select()
    .single();

  if (error) {
    await reportError(error, { route: "/api/kitchens", method: "POST", userId: auth.user.id });
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  await invalidatePrefix("tiffin:kitchens:");
  log("info", "kitchen_created", { kitchenId: data.id, userId: auth.user.id });
  return NextResponse.json(data, { status: 201 });
}
