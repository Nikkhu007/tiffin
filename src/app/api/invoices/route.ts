import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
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

  const { data, error, count } = await supabase
    .from("payments")
    .select(
      "id, subscription_id, amount_paise, currency, status, invoice_number, razorpay_order_id, razorpay_payment_id, created_at, subscriptions(start_date, end_date, kitchens(name), plans(name, interval))",
      { count: "exact" }
    )
    .eq("student_id", auth.user.id)
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);

  if (error) {
    await reportError(error, { route: "/api/invoices", userId: auth.user.id });
    return NextResponse.json({ error: "Failed to load invoices" }, { status: 500 });
  }

  return NextResponse.json({ items: data ?? [], total: count ?? 0, page, limit });
}
