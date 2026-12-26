import { NextRequest, NextResponse } from "next/server";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { verifyRazorpayPaymentSignature } from "@/lib/razorpay";
import { paymentVerifySchema } from "@/lib/validation";
import { checkRateLimit } from "@/lib/redis";
import { log, reportError } from "@/lib/logger";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const supabase = await createSupabaseServerClient();
  if (!supabase) return NextResponse.json({ error: "Supabase not configured" }, { status: 503 });
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Authentication required" }, { status: 401 });

  const rl = await checkRateLimit("pay_verify", auth.user.id, 15, "1 m");
  if (!rl.allowed) return NextResponse.json({ error: "Too many requests" }, { status: 429 });

  const secret = process.env.RAZORPAY_KEY_SECRET || "";
  if (!secret) {
    return NextResponse.json({ error: "Razorpay test secret is not configured" }, { status: 503 });
  }

  const body = await req.json().catch(() => null);
  const parsed = paymentVerifySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid payment verification payload", fieldErrors: parsed.error.flatten().fieldErrors },
      { status: 400 }
    );
  }

  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = parsed.data;
  if (!verifyRazorpayPaymentSignature(razorpay_order_id, razorpay_payment_id, razorpay_signature, secret)) {
    log("warn", "razorpay_checkout_signature_rejected", { userId: auth.user.id, orderId: razorpay_order_id });
    return NextResponse.json({ error: "Payment signature verification failed" }, { status: 400 });
  }

  const admin = getSupabaseAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin not configured" }, { status: 503 });
  }

  const { data: payment } = await admin
    .from("payments")
    .select("id, subscription_id, student_id, status, invoice_number")
    .eq("razorpay_order_id", razorpay_order_id)
    .eq("student_id", auth.user.id)
    .maybeSingle();

  if (!payment) {
    return NextResponse.json({ error: "Payment order not found" }, { status: 404 });
  }

  if (payment.status === "captured") {
    return NextResponse.json({ verified: true, duplicate: true, invoiceNumber: payment.invoice_number });
  }

  const invoiceNumber =
    payment.invoice_number || `TFF-${new Date().getFullYear()}-${payment.id.slice(0, 8).toUpperCase()}`;

  const { error: payErr } = await admin
    .from("payments")
    .update({
      status: "captured",
      razorpay_payment_id,
      invoice_number: invoiceNumber,
    })
    .eq("id", payment.id);
  if (payErr) {
    await reportError(payErr, { route: "/api/payments/verify", paymentId: payment.id });
    return NextResponse.json({ error: "Could not finalize payment" }, { status: 500 });
  }

  await admin.from("subscriptions").update({ status: "active" }).eq("id", payment.subscription_id);
  await admin.from("audit_log").insert({
    actor_id: auth.user.id,
    action: "payment.verified_checkout",
    entity_type: "payment",
    entity_id: payment.id,
    metadata: { invoiceNumber, razorpayPaymentId: razorpay_payment_id },
  });

  log("info", "payment_verified", { userId: auth.user.id, paymentId: payment.id, invoiceNumber });
  return NextResponse.json({ verified: true, invoiceNumber });
}
