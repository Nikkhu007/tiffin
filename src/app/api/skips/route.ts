import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { skipSchema } from "@/lib/validation";
import { evaluateSkipEligibility } from "@/lib/flows";
import { log, reportError } from "@/lib/logger";

export async function POST(req: NextRequest) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });

  const body = await req.json().catch(() => null);
  const parsed = skipSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const { subscription_day_id, reason } = parsed.data;
  const { data: day, error: dayErr } = await supabase
    .from("subscription_days")
    .select("id, subscription_id, service_date, status, per_day_value_paise, subscriptions!inner(student_id, kitchen_id, kitchens(skip_cutoff_hour))")
    .eq("id", subscription_day_id)
    .single();

  if (dayErr || !day) {
    return NextResponse.json({ error: "Subscription day not found" }, { status: 404 });
  }

  const check = evaluateSkipEligibility({ day });
  if (!check.ok) {
    return NextResponse.json({ error: check.reason }, { status: 409 });
  }

  const { error: updErr } = await supabase
    .from("subscription_days")
    .update({ status: "skipped" })
    .eq("id", day.id);
  if (updErr) {
    await reportError(updErr, { route: "/api/skips", userId: auth.user.id });
    return NextResponse.json({ error: "Could not skip day" }, { status: 400 });
  }

  const { data: skipRow, error: skipErr } = await supabase
    .from("skips")
    .insert({
      subscription_id: day.subscription_id,
      subscription_day_id: day.id,
      student_id: auth.user.id,
      service_date: day.service_date,
      reason: reason || null,
      credited_paise: check.creditedPaise,
    })
    .select()
    .single();

  if (skipErr || !skipRow) {
    return NextResponse.json({ error: skipErr?.message || "Failed to record skip" }, { status: 400 });
  }

  await supabase.from("credits").insert({
    student_id: auth.user.id,
    skip_id: skipRow.id,
    amount_paise: check.creditedPaise,
    description: `Skipped tiffin on ${day.service_date}`,
  });

  log("info", "day_skipped", {
    userId: auth.user.id,
    subscriptionDayId: day.id,
    creditedPaise: check.creditedPaise,
  });
  return NextResponse.json({ skip: skipRow, credited_paise: check.creditedPaise }, { status: 201 });
}
