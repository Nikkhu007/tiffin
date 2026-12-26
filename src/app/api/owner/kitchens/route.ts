import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { bumpCacheVersion, checkRateLimit } from "@/lib/redis";
import { planCreateSchema } from "@/lib/validation";
import { log, reportError } from "@/lib/logger";

export const dynamic = "force-dynamic";

export async function GET() {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });

  const { data, error } = await supabase
    .from("kitchens")
    .select(
      "id, name, description, area, address, is_veg, status, image_url, menu_publish_cutoff_hour, skip_cutoff_hour, plans(id, name, interval, duration_days, meals_per_day, price_paise, active)"
    )
    .eq("owner_id", auth.user.id)
    .order("created_at", { ascending: false });

  if (error) {
    await reportError(error, { route: "/api/owner/kitchens", method: "GET", userId: auth.user.id });
    return NextResponse.json({ error: "Failed to load your kitchens" }, { status: 500 });
  }
  return NextResponse.json({ items: data ?? [] });
}

export async function POST(req: NextRequest) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });

  const rl = await checkRateLimit("owner_plans_post", auth.user.id, 15, "1 m");
  if (!rl.allowed) return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  const body = await req.json().catch(() => null);
  const parsed = planCreateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const { data, error } = await supabase
    .from("plans")
    .insert({ ...parsed.data, active: true })
    .select()
    .single();

  if (error) {
    await reportError(error, { route: "/api/owner/kitchens", method: "POST", userId: auth.user.id });
    return NextResponse.json({ error: error.message }, { status: 403 });
  }

  await bumpCacheVersion("kitchens");
  log("info", "plan_created", { planId: data.id, kitchenId: parsed.data.kitchen_id, userId: auth.user.id });
  return NextResponse.json(data, { status: 201 });
}
