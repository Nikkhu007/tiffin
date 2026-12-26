import { NextResponse } from "next/server";
import { getLatencySnapshot } from "@/lib/metrics";

export async function GET() {
  return NextResponse.json(getLatencySnapshot(), {
    headers: { "Cache-Control": "no-store" },
  });
}
