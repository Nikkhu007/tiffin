import { NextRequest, NextResponse } from "next/server";
import { createSupabaseRouteClient } from "@/lib/auth-helpers";
import { log } from "@/lib/logger";

export const dynamic = "force-dynamic";

/**
 * Signs out server-side and expires all Supabase auth cookies (including httpOnly ones).
 */
export async function POST(req: NextRequest) {
  const client = createSupabaseRouteClient(req);
  if (client) {
    try {
      const { error } = await client.supabase.auth.signOut();
      if (error) {
        log("warn", "auth_signout_supabase_error", { reason: error.message });
      }
    } catch (err) {
      log("warn", "auth_signout_error", {
        reason: err instanceof Error ? err.message : "unknown",
      });
    }
  }

  const res = NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  const secure = client?.secure ?? false;

  if (client) {
    client.applyCookies(res);
  }

  // Ensure any stale or chunked Supabase auth cookies are cleared even if Supabase errored.
  req.cookies.getAll().forEach(({ name }) => {
    if (name.startsWith("sb-") && name.includes("auth-token")) {
      res.cookies.set(name, "", {
        path: "/",
        maxAge: 0,
        httpOnly: true,
        sameSite: "lax",
        secure,
      });
    }
  });

  log("info", "auth_signed_out");
  return res;
}
