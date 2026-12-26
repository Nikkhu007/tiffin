import { NextResponse } from "next/server";
import { getLatencySnapshot } from "@/lib/metrics";
import { getCircuitBreakerSnapshot } from "@/lib/resilience";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json(
    {
      ...getLatencySnapshot(),
      circuitBreakers: getCircuitBreakerSnapshot(),
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}
