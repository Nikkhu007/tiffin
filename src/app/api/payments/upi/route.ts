import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { checkRateLimit } from "@/lib/redis";
import { log, reportError } from "@/lib/logger";

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function mapClaimError(message: string): { status: number; error: string } {
  if (message.includes("Only the kitchen owner")) {
    return { status: 403, error: "Only the kitchen owner or a super admin can confirm this payment" };
  }
  if (message.includes("Not your subscription") || message.includes("Authentication required")) {
    return { status: 403, error: "You can only claim a payment for your own subscription" };
  }
  if (message.includes("Subscription not found") || message.includes("Payment claim not found")) {
    return { status: 404, error: "Not found" };
  }
  if (message.includes("Add a note")) {
    return { status: 400, error: "Add a note when the amount received is less than the plan amount" };
  }
  if (message.includes("Received amount must be")) {
    return { status: 400, error: "Enter the amount you actually received" };
  }
  if (message.includes("already active")) {
    return { status: 409, error: "This subscription is already active" };
  }
  return { status: 400, error: "Could not update this payment" };
}

/**
 * GET  /api/payments/upi?scope=student|owner  -> payment claims visible to the caller
 * POST /api/payments/upi {action:"claim", subscription_id}    -> student marks "I have paid"
 * POST /api/payments/upi {action:"confirm", claim_id}         -> owner/admin marks received
 */
export async function GET(req: NextRequest) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });

  const scope = req.nextUrl.searchParams.get("scope") === "owner" ? "owner" : "student";

  const select =
    "id, subscription_id, kitchen_id, student_id, amount_paise, received_paise, method, status, note, claimed_at, confirmed_at, confirmed_by, kitchens(name), subscriptions(start_date, end_date, status, amount_paise)";

  let query = supabase.from("payment_claims").select(select).order("claimed_at", { ascending: false }).limit(50);
  if (scope === "student") {
    query = query.eq("student_id", auth.user.id);
  } else {
    query = query.eq("status", "pending");
  }

  const { data, error } = await query;
  if (error) {
    await reportError(error, { route: "/api/payments/upi", method: "GET", scope });
    return NextResponse.json({ error: "Could not load payments" }, { status: 500, headers: NO_STORE });
  }

  return NextResponse.json({ items: data ?? [], scope }, { headers: NO_STORE });
}

export async function POST(req: NextRequest) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });

  const rl = await checkRateLimit("upi_payments", auth.user.id, 20, "1 m");
  if (!rl.allowed) return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  const body = await req.json().catch(() => null);
  const action = typeof body?.action === "string" ? body.action : "";

  if (action === "claim") {
    const subscriptionId = typeof body?.subscription_id === "string" ? body.subscription_id : "";
    if (!subscriptionId) return NextResponse.json({ error: "subscription_id is required" }, { status: 400 });
    const note = typeof body?.note === "string" ? body.note.slice(0, 200) : null;

    const { data, error } = await supabase.rpc("claim_upi_payment", {
      p_subscription_id: subscriptionId,
      p_note: note,
    });
    if (error) {
      const mapped = mapClaimError(error.message || "");
      log("warn", "upi_claim_failed", { userId: auth.user.id, subscriptionId, reason: error.message });
      return NextResponse.json({ error: mapped.error }, { status: mapped.status });
    }
    log("info", "upi_claim_created", { userId: auth.user.id, subscriptionId });
    return NextResponse.json({ claim: data }, { status: 201 });
  }

  if (action === "confirm") {
    const claimId = typeof body?.claim_id === "string" ? body.claim_id : "";
    if (!claimId) return NextResponse.json({ error: "claim_id is required" }, { status: 400 });

    const rawReceived = body?.received_paise;
    const receivedPaise =
      rawReceived === undefined || rawReceived === null || rawReceived === "" ? null : Math.round(Number(rawReceived));
    if (receivedPaise !== null && (!Number.isFinite(receivedPaise) || receivedPaise <= 0)) {
      return NextResponse.json({ error: "Enter the amount you actually received" }, { status: 400 });
    }
    const note = typeof body?.note === "string" ? body.note.slice(0, 200) : null;

    const { data, error } = await supabase.rpc("confirm_payment_claim", {
      p_claim_id: claimId,
      p_received_paise: receivedPaise,
      p_note: note,
    });
    if (error) {
      const mapped = mapClaimError(error.message || "");
      log("warn", "upi_confirm_failed", { userId: auth.user.id, claimId, reason: error.message });
      return NextResponse.json({ error: mapped.error }, { status: mapped.status });
    }
    log("info", "upi_claim_confirmed", { userId: auth.user.id, claimId });
    return NextResponse.json({ claim: data });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
