import { createServerClient, type CookieOptions } from "@supabase/ssr";
import type { User } from "@supabase/supabase-js";
import type { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "./supabase/admin";
import { GENERIC_AUTH_ERROR } from "./security";
import { log } from "./logger";

export type AuthChannel = "email" | "phone";

export interface MappedAuthError {
  status: number;
  message: string;
}

/**
 * Determines whether auth cookies should be marked `Secure`.
 * Uses request headers/URL when available so HTTPS staging/production always
 * enforces Secure while local HTTP (`http://localhost:3000`) continues working.
 */
export function isSecureCookie(req?: Request): boolean {
  if (req) {
    const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
    if (proto) return proto === "https";
    try {
      const parsed = new URL(req.url);
      if (parsed.protocol === "https:") return true;
      if (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") return false;
    } catch {
      // fall through to environment fallback
    }
  }
  const appUrl = process.env.NEXT_PUBLIC_APP_URL;
  if (appUrl) {
    if (appUrl.startsWith("https://")) return true;
    if (appUrl.startsWith("http://")) return false;
  }
  return process.env.NODE_ENV === "production";
}

/**
 * Resolves the canonical app origin for auth redirect links without trusting
 * arbitrary Host headers.
 */
export function resolveAppOrigin(req: Request): string {
  try {
    const parsed = new URL(req.url);
    if (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") {
      return parsed.origin.replace(/\/$/, "");
    }
  } catch {
    // fall through
  }
  if (
    (process.env.CONTEXT === "deploy-preview" || process.env.CONTEXT === "branch-deploy") &&
    process.env.DEPLOY_PRIME_URL
  ) {
    return process.env.DEPLOY_PRIME_URL.replace(/\/$/, "");
  }
  if (process.env.NEXT_PUBLIC_APP_URL) {
    return process.env.NEXT_PUBLIC_APP_URL.replace(/\/$/, "");
  }
  try {
    return new URL(req.url).origin.replace(/\/$/, "");
  } catch {
    return "";
  }
}

/**
 * Maps Supabase Auth errors to actionable HTTP statuses and messages without
 * leaking whether an account exists (account-enumeration protection).
 */
export function mapAuthError(err: { message?: string; code?: string } | null | undefined, channel: AuthChannel): MappedAuthError {
  const raw = `${err?.code ?? ""} ${err?.message ?? ""}`.toLowerCase();

  if (
    channel === "phone" &&
    (raw.includes("unsupported phone provider") ||
      raw.includes("phone_provider_disabled") ||
      raw.includes("sms provider") ||
      raw.includes("phone signups are disabled"))
  ) {
    return {
      status: 503,
      message:
        "Phone SMS OTP is not enabled on this Supabase project yet (no SMS provider configured). Use Email sign-in, or configure an SMS provider / test phone numbers in Supabase Auth.",
    };
  }

  if (
    raw.includes("over_email_send_rate_limit") ||
    raw.includes("over_sms_send_rate_limit") ||
    raw.includes("rate limit") ||
    raw.includes("too many")
  ) {
    return {
      status: 429,
      message: "Too many sign-in attempts sent recently. Please wait a minute and try again.",
    };
  }

  if (raw.includes("redirect") && (raw.includes("not allowed") || raw.includes("invalid"))) {
    return {
      status: 400,
      message: "This site URL is not allowed in Supabase Auth Redirect URLs.",
    };
  }

  if (raw.includes("email_provider_disabled") || raw.includes("signups not allowed for otp")) {
    return {
      status: 503,
      message: "This sign-in method is currently disabled in Supabase Auth settings.",
    };
  }

  return {
    status: channel === "phone" ? 401 : 400,
    message: GENERIC_AUTH_ERROR,
  };
}

export function sanitizeAuthUser(user: User | null | undefined) {
  if (!user) return null;
  return {
    id: user.id,
    email: user.email ?? null,
    phone: user.phone || null,
  };
}

interface PendingCookie {
  name: string;
  value: string;
  options: CookieOptions;
}

/**
 * Creates a Supabase SSR client tailored for Next.js Route Handlers.
 * Cookies mutated by Supabase are captured and must be copied onto the
 * returned `NextResponse` via `applyCookies(res)` so `Set-Cookie` headers are
 * never dropped on redirects or JSON responses.
 */
export function createSupabaseRouteClient(req: NextRequest) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;

  const secure = isSecureCookie(req);
  const pending = new Map<string, PendingCookie>();

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll() {
        return req.cookies.getAll();
      },
      setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
        cookiesToSet.forEach(({ name, value, options }) => {
          pending.set(name, { name, value, options });
        });
      },
    },
  });

  const applyCookies = <T extends NextResponse>(res: T): T => {
    pending.forEach(({ name, value, options }) => {
      res.cookies.set(name, value, {
        ...options,
        path: options.path ?? "/",
        httpOnly: true,
        sameSite: "lax",
        secure,
      });
    });
    return res;
  };

  return { supabase, applyCookies, secure };
}

/**
 * Best-effort sync of an authenticated user into `public.users`.
 * Never overwrites an existing user's `role`, and never fails sign-in if the
 * admin key is absent or migration 0007 has not been run yet.
 */
export async function ensureUserProfile(user: User | null | undefined): Promise<void> {
  if (!user?.id) return;
  const admin = getSupabaseAdmin();
  if (!admin) return;

  try {
    const email = user.email ? user.email.trim().toLowerCase() : null;
    const phone = user.phone && user.phone.trim() ? user.phone.trim() : null;

    const { data: existing, error: readErr } = await admin
      .from("users")
      .select("id, email, phone")
      .eq("id", user.id)
      .maybeSingle();

    if (readErr) {
      log("warn", "ensure_user_profile_read_failed", { reason: readErr.message });
      return;
    }

    if (!existing) {
      const fullName =
        typeof user.user_metadata?.full_name === "string" ? user.user_metadata.full_name.slice(0, 120) : null;
      const { error: insertErr } = await admin.from("users").insert({
        id: user.id,
        email,
        phone,
        full_name: fullName,
        role: "student",
      });
      if (insertErr && insertErr.code !== "23505") {
        log("warn", "ensure_user_profile_insert_failed", { reason: insertErr.message, code: insertErr.code });
      }
      return;
    }

    const patch: Record<string, string> = {};
    if (!existing.email && email) patch.email = email;
    if (!existing.phone && phone) patch.phone = phone;
    if (Object.keys(patch).length > 0) {
      const { error: updateErr } = await admin.from("users").update(patch).eq("id", user.id);
      if (updateErr) {
        log("warn", "ensure_user_profile_update_failed", { reason: updateErr.message, code: updateErr.code });
      }
    }
  } catch (err) {
    log("warn", "ensure_user_profile_error", {
      reason: err instanceof Error ? err.message : "unknown",
    });
  }
}
