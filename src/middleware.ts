import { NextRequest, NextResponse } from "next/server";

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const CSRF_EXEMPT_PREFIXES = ["/api/webhooks/", "/api/cron/", "/api/internal/"];

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const requestId = req.headers.get("x-request-id") || crypto.randomUUID();

  // CSRF Origin check for browser-initiated mutating API requests
  if (
    pathname.startsWith("/api/") &&
    MUTATING.has(req.method) &&
    !CSRF_EXEMPT_PREFIXES.some((p) => pathname.startsWith(p))
  ) {
    const origin = req.headers.get("origin");
    if (origin) {
      const rawHost = req.headers.get("x-forwarded-host") || req.headers.get("host");
      const host = rawHost?.split(",")[0]?.trim();
      try {
        const originHost = new URL(origin).host;
        if (host && originHost !== host) {
          return NextResponse.json(
            { error: "Cross-site request blocked" },
            { status: 403, headers: { "X-Request-ID": requestId } }
          );
        }
      } catch {
        return NextResponse.json(
          { error: "Invalid Origin header" },
          { status: 403, headers: { "X-Request-ID": requestId } }
        );
      }
    }
  }

  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-request-id", requestId);

  const res = NextResponse.next({ request: { headers: requestHeaders } });
  res.headers.set("X-Request-ID", requestId);
  if (pathname.startsWith("/api/")) {
    res.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  return res;
}

export const config = {
  matcher: ["/api/:path*"],
};
