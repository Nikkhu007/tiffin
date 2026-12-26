import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import {
  bumpCacheVersion,
  checkRateLimit,
  getCacheVersion,
  getOrSetSingleFlight,
} from "@/lib/redis";
import { kitchenCreateSchema, sanitizeSearchTerm } from "@/lib/validation";
import { log, reportError } from "@/lib/logger";
import { recordLatency } from "@/lib/metrics";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const start = performance.now();
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  const rl = await checkRateLimit("kitchens_get", ip, 60, "1 m");
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": "60" } }
    );
  }

  const q = sanitizeSearchTerm(req.nextUrl.searchParams.get("q") || "");
  const area = sanitizeSearchTerm(req.nextUrl.searchParams.get("area") || "Ravet") || "ravet";
  const vegParam = req.nextUrl.searchParams.get("veg");
  const vegOnly = vegParam === "true" || vegParam === "1";
  const page = Math.max(1, Number(req.nextUrl.searchParams.get("page")) || 1);
  const limit = Math.min(50, Math.max(1, Number(req.nextUrl.searchParams.get("limit")) || 12));
  const offset = (page - 1) * limit;

  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return NextResponse.json(
      { error: "Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY." },
      { status: 503 }
    );
  }

  const ver = await getCacheVersion("kitchens");
  const cacheKey = `tiffin:kitchens:v${ver}:${area}:${vegOnly ? "veg" : "all"}:${q}:${page}:${limit}`;

  try {
    const { value, cached } = await getOrSetSingleFlight(cacheKey, 120, async () => {
      let query = supabase
        .from("kitchens")
        .select(
          "id, name, description, area, address, is_veg, image_url, status, plans(id, name, interval, duration_days, meals_per_day, price_paise, active)",
          { count: "exact" }
        )
        .eq("status", "approved")
        .ilike("area", `%${area}%`)
        .order("created_at", { ascending: false })
        .range(offset, offset + limit - 1);

      if (vegOnly) query = query.eq("is_veg", true);
      if (q) query = query.ilike("name", `%${q}%`);

      const { data, error, count } = await query;
      if (error) throw error;

      // Filter out inactive plans so students never see disabled plans
      const items = (data ?? []).map((k) => ({
        ...k,
        plans: ((k.plans ?? []) as Array<{ active?: boolean }>).filter((p) => p.active !== false),
      }));

      return { items, total: count ?? 0, page, limit };
    });

    recordLatency(performance.now() - start, false, { route: "/api/kitchens", method: "GET" });
    return NextResponse.json({ ...value, cached });
  } catch (error) {
    recordLatency(performance.now() - start, true, { route: "/api/kitchens", method: "GET" });
    await reportError(error, { route: "/api/kitchens", method: "GET" });
    return NextResponse.json({ error: "Failed to load kitchens" }, { status: 500 });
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

  const rl = await checkRateLimit("kitchens_post", auth.user.id, 10, "1 m");
  if (!rl.allowed) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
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
    recordLatency(performance.now() - start, true, { route: "/api/kitchens", method: "POST" });
    await reportError(error, { route: "/api/kitchens", method: "POST", userId: auth.user.id });
    return NextResponse.json({ error: error.message }, { status: 400 });
  }

  await bumpCacheVersion("kitchens");
  recordLatency(performance.now() - start, false, { route: "/api/kitchens", method: "POST" });
  log("info", "kitchen_created", { kitchenId: data.id, userId: auth.user.id });
  return NextResponse.json(data, { status: 201 });
}
