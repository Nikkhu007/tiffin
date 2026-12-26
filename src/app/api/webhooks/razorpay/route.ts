import { NextRequest, NextResponse } from "next/server";
import { verifyRazorpayWebhookSignature } from "@/lib/razorpay";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { enqueueReminder } from "@/lib/qstash";
import { log, reportError } from "@/lib/logger";

export async function POST(req: NextRequest) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET || "";
  const signature = req.headers.get("x-razorpay-signature");
  const rawBody = await req.text();

  if (!verifyRazorpayWebhookSignature(rawBody, signature, secret)) {
    log("warn", "razorpay_webhook_signature_rejected", { hasSignature: Boolean(signature) });
    return NextResponse.json({ error: "Invalid webhook signature" }, { status: 401 });
  }

  let event: {
    event?: string;
    payload?: { payment?: { entity?: { id?: string; order_id?: string; amount?: number } } };
  };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  const admin = getSupabaseAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin not configured" }, { status: 503 });
  }

  const entity = event.payload?.payment?.entity;
  if (!entity?.order_id) {
    return NextResponse.json({ received: true, ignored: true });
  }

  try {
    const { data: payment } = await admin
      .from("payments")
      .select("id, subscription_id, student_id, status")
      .eq("razorpay_order_id", entity.order_id)
      .maybeSingle();

    if (!payment) {
      return NextResponse.json({ received: true, matched: false });
    }

    if (event.event === "payment.captured") {
      const invoiceNumber = `TFF-${new Date().getFullYear()}-${payment.id.slice(0, 8).toUpperCase()}`;
      await admin
        .from("payments")
        .update({
          status: "captured",
          razorpay_payment_id: entity.id ?? null,
          invoice_number: invoiceNumber,
        })
        .eq("id", payment.id);
      await admin
        .from("subscriptions")
        .update({ status: "active" })
        .eq("id", payment.subscription_id);
      await admin.from("audit_log").insert({
        actor_id: payment.student_id,
        action: "payment.captured",
        entity_type: "payment",
        entity_id: payment.id,
        metadata: { invoiceNumber, razorpayPaymentId: entity.id },
      });
    } else if (event.event === "payment.failed") {
      await admin.from("payments").update({ status: "failed" }).eq("id", payment.id);
      await enqueueReminder({
        kind: "payment_failed",
        userId: payment.student_id,
        title: "Tiffin payment failed",
        body: "Your recent mess subscription payment did not go through. Please retry to avoid missing meals.",
      });
    }

    log("info", "razorpay_webhook_processed", { event: event.event, orderId: entity.order_id });
    return NextResponse.json({ received: true, processed: true });
  } catch (err) {
    await reportError(err, { route: "/api/webhooks/razorpay", orderId: entity.order_id });
    return NextResponse.json({ error: "Webhook processing failed" }, { status: 500 });
  }
}
