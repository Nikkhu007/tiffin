import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { notificationReadSchema } from "@/lib/validation";
import { reportError } from "@/lib/logger";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });

  const page = Math.max(1, Number(req.nextUrl.searchParams.get("page")) || 1);
  const limit = Math.min(50, Math.max(1, Number(req.nextUrl.searchParams.get("limit")) || 15));
  const offset = (page - 1) * limit;

  const { data, error, count } = await supabase
    .from("notifications")
    .select("id, kind, title, body, read_at, created_at", { count: "exact" })
    .eq("user_id", auth.user.id)
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);

  if (error) {
    await reportError(error, { route: "/api/notifications", userId: auth.user.id });
    return NextResponse.json({ error: "Failed to load notifications" }, { status: 500 });
  }
  return NextResponse.json({ items: data ?? [], total: count ?? 0, page, limit });
}

export async function PATCH(req: NextRequest) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });

  const body = await req.json().catch(() => null);
  const parsed = notificationReadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid notification ID" }, { status: 400 });
  }

  const { error } = await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("id", parsed.data.notification_id)
    .eq("user_id", auth.user.id);

  if (error) {
    return NextResponse.json({ error: "Could not mark notification read" }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
