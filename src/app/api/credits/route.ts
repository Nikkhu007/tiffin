import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { computeCreditBalancePaise } from "@/lib/flows";
import { reportError } from "@/lib/logger";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });

  const page = Math.max(1, Number(req.nextUrl.searchParams.get("page")) || 1);
  const limit = Math.min(50, Math.max(1, Number(req.nextUrl.searchParams.get("limit")) || 20));
  const offset = (page - 1) * limit;

  const [{ data: allRows, error: sumErr }, { data: items, error, count }] = await Promise.all([
    supabase.from("credits").select("amount_paise").eq("student_id", auth.user.id),
    supabase
      .from("credits")
      .select("id, skip_id, amount_paise, description, created_at", { count: "exact" })
      .eq("student_id", auth.user.id)
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1),
  ]);

  if (error || sumErr) {
    await reportError(error || sumErr, { route: "/api/credits", userId: auth.user.id });
    return NextResponse.json({ error: "Failed to load credits" }, { status: 500 });
  }

  const balancePaise = computeCreditBalancePaise(allRows ?? []);
  return NextResponse.json({
    balance_paise: balancePaise,
    items: items ?? [],
    total: count ?? 0,
    page,
    limit,
  });
}
