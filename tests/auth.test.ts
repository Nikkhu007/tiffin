import fs from "fs";
import path from "path";
import { afterEach, describe, expect, it } from "vitest";
import { isSecureCookie, mapAuthError, resolveAppOrigin } from "@/lib/auth-helpers";
import { GENERIC_AUTH_ERROR } from "@/lib/security";
import { emailOtpVerifySchema, otpVerifySchema, sessionSetSchema } from "@/lib/validation";

const origEnv = { ...process.env };

afterEach(() => {
  process.env = { ...origEnv };
});

describe("mapAuthError", () => {
  it("maps missing SMS provider to actionable 503 on phone channel", () => {
    const mapped = mapAuthError({ message: "Unsupported phone provider" }, "phone");
    expect(mapped.status).toBe(503);
    expect(mapped.message.toLowerCase()).toContain("sms provider");
    expect(mapped.message.toLowerCase()).toContain("email");
  });

  it("maps rate-limit errors to 429 on both email and phone channels", () => {
    const emailRl = mapAuthError({ code: "over_email_send_rate_limit", message: "Email rate limit exceeded" }, "email");
    expect(emailRl.status).toBe(429);
    const phoneRl = mapAuthError({ message: "Too many requests" }, "phone");
    expect(phoneRl.status).toBe(429);
  });

  it("maps redirect URL mismatch to clear 400", () => {
    const mapped = mapAuthError({ message: "Redirect URL is not allowed" }, "email");
    expect(mapped.status).toBe(400);
    expect(mapped.message).toContain("Redirect URLs");
  });

  it("falls back to GENERIC_AUTH_ERROR for invalid credentials/tokens to prevent enumeration", () => {
    const emailErr = mapAuthError({ message: "Token has expired or is invalid" }, "email");
    expect(emailErr.message).toBe(GENERIC_AUTH_ERROR);
    expect(emailErr.status).toBe(400);

    const phoneErr = mapAuthError({ message: "Invalid login credentials" }, "phone");
    expect(phoneErr.message).toBe(GENERIC_AUTH_ERROR);
    expect(phoneErr.status).toBe(401);
  });
});

describe("isSecureCookie and resolveAppOrigin", () => {
  it("marks cookies Secure for HTTPS and non-Secure for local HTTP", () => {
    expect(
      isSecureCookie(new Request("http://localhost:3000/api/auth/session"))
    ).toBe(false);
    expect(
      isSecureCookie(new Request("https://tiffin-staging.netlify.app/api/auth/session"))
    ).toBe(true);
    expect(
      isSecureCookie(
        new Request("http://internal:3000/api/auth/session", {
          headers: { "x-forwarded-proto": "https" },
        })
      )
    ).toBe(true);
    expect(
      isSecureCookie(
        new Request("https://proxy.example/api/auth/session", {
          headers: { "x-forwarded-proto": "http" },
        })
      )
    ).toBe(false);
  });

  it("resolves Netlify deploy preview origin safely without trusting arbitrary Host headers", () => {
    process.env.CONTEXT = "deploy-preview";
    process.env.DEPLOY_PRIME_URL = "https://deploy-preview-4--tiffin-staging.netlify.app";
    process.env.NEXT_PUBLIC_APP_URL = "https://tiffin-staging.netlify.app";
    expect(
      resolveAppOrigin(
        new Request("https://attacker.example/api/auth/email", {
          headers: { host: "attacker.example" },
        })
      )
    ).toBe("https://deploy-preview-4--tiffin-staging.netlify.app");
    expect(resolveAppOrigin(new Request("http://localhost:3000/api/auth/email"))).toBe(
      "http://localhost:3000"
    );
  });
});

describe("Auth validation schemas", () => {
  it("accepts 6-to-8 digit email OTP codes and rejects invalid values", () => {
    expect(emailOtpVerifySchema.safeParse({ email: "student@example.com", token: "123456" }).success).toBe(true);
    expect(emailOtpVerifySchema.safeParse({ email: "student@example.com", token: "12345678" }).success).toBe(true);
    expect(emailOtpVerifySchema.safeParse({ email: "student@example.com", token: "12ab56" }).success).toBe(false);
    expect(emailOtpVerifySchema.safeParse({ email: "not-an-email", token: "123456" }).success).toBe(false);
  });

  it("validates phone OTP and session token payloads", () => {
    expect(otpVerifySchema.safeParse({ phone: "+919876543210", token: "654321" }).success).toBe(true);
    expect(otpVerifySchema.safeParse({ phone: "9876543210", token: "654321" }).success).toBe(false);
    expect(sessionSetSchema.safeParse({ access_token: "a".repeat(20), refresh_token: "r".repeat(12) }).success).toBe(true);
    expect(sessionSetSchema.safeParse({ access_token: "", refresh_token: "" }).success).toBe(false);
  });
});

describe("Auth cookie and route contracts", () => {
  const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");

  it("establishes and clears httpOnly cookies via server routes instead of browser Supabase client", () => {
    const implicitPage = read("src/app/auth/implicit/page.tsx");
    expect(implicitPage).toContain('fetch("/api/auth/session"');
    expect(implicitPage).not.toContain("createSupabaseBrowserClient");
    expect(implicitPage).toContain("startedRef");
    expect(implicitPage).toContain("window.history.replaceState");

    const dashboard = read("src/app/dashboard/page.tsx");
    expect(dashboard).not.toContain("createSupabaseBrowserClient");
  });

  it("keeps sign-out in the account menu only, with no second copy in the dashboard header", () => {
    const navbar = read("src/components/Navbar.tsx");
    expect(navbar).toContain('fetch("/api/auth/signout"');
    expect(navbar).toContain("handleSignOut");
    expect(navbar).not.toContain("createSupabaseBrowserClient");

    const dashboard = read("src/app/dashboard/page.tsx");
    expect(dashboard.toLowerCase()).not.toContain("signout");
    expect(dashboard.toLowerCase()).not.toContain("sign out");
  });

  it("renders the owner daily-menu form only once a kitchen exists", () => {
    const owner = read("src/app/owner/page.tsx");
    expect(owner).toContain("{kitchens.length > 0 ? (");
    expect(owner).toContain("No kitchen yet");
  });

  it("attaches cookies directly onto NextResponse in auth route handlers", () => {
    for (const file of [
      "src/app/api/auth/session/route.ts",
      "src/app/api/auth/signout/route.ts",
      "src/app/api/auth/email/route.ts",
      "src/app/api/auth/otp/route.ts",
      "src/app/auth/callback/route.ts",
      "src/app/auth/confirm/route.ts",
    ]) {
      const content = read(file);
      expect(content).toContain("createSupabaseRouteClient");
      expect(content).toContain("applyCookies");
      expect(content).toContain('dynamic = "force-dynamic"');
    }
  });
});
