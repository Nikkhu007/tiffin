import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Which payment paths are available to a student right now.
 * Razorpay wins when its keys are present; otherwise the app falls back to the
 * manual UPI QR flow (student claims, kitchen owner confirms).
 */
export async function GET() {
  const razorpay = Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const qrUrl =
    process.env.NEXT_PUBLIC_UPI_QR_URL ||
    (supabaseUrl ? `${supabaseUrl}/storage/v1/object/public/public-assets/assets/upi-qr.jpg` : "");

  return NextResponse.json(
    {
      razorpay,
      upi: { enabled: Boolean(qrUrl), qr_url: qrUrl || null },
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
