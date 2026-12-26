import { NextResponse } from "next/server";
import { pingRedis } from "@/lib/redis";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

export async function GET() {
  let database: "ok" | "unconfigured" | "error" = "unconfigured";
  const admin = getSupabaseAdmin();
  if (admin) {
    const { error } = await admin.from("kitchens").select("id").limit(1);
    database = error ? "error" : "ok";
  }

  const redis = await pingRedis();
  const healthy = database !== "error" && redis !== "error";

  return NextResponse.json(
    {
      status: healthy ? "ok" : "degraded",
      checks: { database, redis },
      timestamp: new Date().toISOString(),
    },
    { status: healthy ? 200 : 503 }
  );
}
