import { NextRequest, NextResponse } from "next/server";
import { Receiver } from "@upstash/qstash";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { log, reportError } from "@/lib/logger";

/**
 * QStash callback for queued reminders (see src/lib/qstash.ts).
 *
 * Every request must carry a valid Upstash-Signature header produced with the
 * QStash signing keys, so the endpoint cannot be driven by anyone else. Without
 * the keys configured the route refuses to run at all rather than accepting
 * unsigned traffic.
 */

interface ReminderPayload {
  kind?: string;
  userId?: string;
  title?: string;
  body?: string;
}

export async function POST(req: NextRequest) {
  const currentSigningKey = process.env.QSTASH_CURRENT_SIGNING_KEY;
  const nextSigningKey = process.env.QSTASH_NEXT_SIGNING_KEY;
  if (!currentSigningKey || !nextSigningKey) {
    return NextResponse.json({ error: "QStash signing keys not configured" }, { status: 503 });
  }

  const signature = req.headers.get("upstash-signature");
  if (!signature) {
    return NextResponse.json({ error: "Missing Upstash-Signature" }, { status: 401 });
  }

  const rawBody = await req.text();
  const receiver = new Receiver({ currentSigningKey, nextSigningKey });

  let valid = false;
  try {
    valid = await receiver.verify({ signature, body: rawBody });
  } catch {
    valid = false;
  }
  if (!valid) {
    log("warn", "qstash_signature_rejected", {});
    return NextResponse.json({ error: "Invalid QStash signature" }, { status: 401 });
  }

  let payload: ReminderPayload;
  try {
    payload = JSON.parse(rawBody) as ReminderPayload;
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
  }

  if (!payload.userId || !payload.title || !payload.body) {
    return NextResponse.json({ error: "Missing userId, title or body" }, { status: 400 });
  }

  const admin = getSupabaseAdmin();
  if (!admin) {
    return NextResponse.json({ error: "Supabase admin not configured" }, { status: 503 });
  }

  const kind =
    payload.kind === "subscription_expiring" ||
    payload.kind === "menu_unpublished" ||
    payload.kind === "payment_failed"
      ? payload.kind
      : "system";

  const { error } = await admin.from("notifications").insert({
    user_id: payload.userId,
    kind,
    title: payload.title.slice(0, 120),
    body: payload.body.slice(0, 1000),
  });

  if (error) {
    await reportError(error, { route: "/api/internal/notify", userId: payload.userId });
    return NextResponse.json({ error: "Could not record notification" }, { status: 500 });
  }

  log("info", "reminder_notification_recorded", { kind, userId: payload.userId });
  return NextResponse.json({ received: true, recorded: true });
}
