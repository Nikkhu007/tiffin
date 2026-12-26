import { NextResponse } from "next/server";
import { pingRedis } from "@/lib/redis";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { getCircuitBreakerSnapshot } from "@/lib/resilience";

export const dynamic = "force-dynamic";

export async function GET() {
  let database: "ok" | "unconfigured" | "error" = "unconfigured";
  const admin = getSupabaseAdmin();
  if (admin) {
    try {
      const { error } = await admin.from("kitchens").select("id").limit(1);
      database = error ? "error" : "ok";
    } catch {
      database = "error";
    }
  }

  const redis = await pingRedis();
  const healthy = database !== "error" && redis !== "error";

  return NextResponse.json(
    {
      status: healthy ? "ok" : "degraded",
      checks: { database, redis },
      circuitBreakers: getCircuitBreakerSnapshot(),
      timestamp: new Date().toISOString(),
    },
    {
      status: healthy ? 200 : 503,
      headers: { "Cache-Control": "no-store" },
    }
  );
}
