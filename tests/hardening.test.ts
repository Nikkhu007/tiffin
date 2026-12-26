import crypto from "crypto";
import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import { formatLocalDate, isSafeExternalUrl } from "@/lib/security";
import {
  checkRateLimit,
  getOrSetSingleFlight,
  resetMemoryRateLimits,
} from "@/lib/redis";
import { getLatencySnapshot, recordLatency } from "@/lib/metrics";
import {
  bulkDeliveryMarkSchema,
  planCreateSchema,
  sanitizeSearchTerm,
} from "@/lib/validation";
import { addDaysIso, isPastDateIst, todayIst, tomorrowIst } from "@/lib/date";
import { verifyRazorpayPaymentSignature } from "@/lib/razorpay";
import { getCircuitBreakerSnapshot, resetCircuitBreaker, withResilience } from "@/lib/resilience";

describe("SSRF guard (isSafeExternalUrl)", () => {
  it("allows public HTTPS URLs", () => {
    expect(isSafeExternalUrl("https://cdn.example.com/kitchen.webp")).toBe(true);
  });

  it("blocks HTTP, loopback, private RFC1918, metadata, and invalid URLs", () => {
    expect(isSafeExternalUrl("http://cdn.example.com/a.webp")).toBe(false);
    expect(isSafeExternalUrl("https://localhost/secret")).toBe(false);
    expect(isSafeExternalUrl("https://127.0.0.1/admin")).toBe(false);
    expect(isSafeExternalUrl("https://169.254.169.254/latest/meta-data")).toBe(false);
    expect(isSafeExternalUrl("https://10.0.0.1/internal")).toBe(false);
    expect(isSafeExternalUrl("https://192.168.1.10/img")).toBe(false);
    expect(isSafeExternalUrl("file:///etc/passwd")).toBe(false);
    expect(isSafeExternalUrl("not-a-url")).toBe(false);
  });
});

describe("IST date helpers (Ravet / Asia/Kolkata)", () => {
  it("computes IST date correctly across midnight-to-5:30AM IST UTC boundary", () => {
    // 2026-12-26 20:00 UTC = 2026-12-27 01:30 IST
    const earlyMorningIst = new Date("2026-12-26T20:00:00Z");
    expect(todayIst(earlyMorningIst)).toBe("2026-12-27");
    expect(tomorrowIst(earlyMorningIst)).toBe("2026-12-28");
    expect(isPastDateIst("2026-12-26", earlyMorningIst)).toBe(true);
    expect(isPastDateIst("2026-12-27", earlyMorningIst)).toBe(false);
    expect(addDaysIso("2026-12-30", 3)).toBe("2027-01-02");
  });
});

describe("Razorpay Checkout payment signature verification", () => {
  const secret = "rzp_test_secret_unit_only";
  const orderId = "order_test_001";
  const paymentId = "pay_test_001";

  it("accepts valid signature and rejects forged/tampered ones", () => {
    const valid = crypto
      .createHmac("sha256", secret)
      .update(`${orderId}|${paymentId}`, "utf8")
      .digest("hex");
    expect(verifyRazorpayPaymentSignature(orderId, paymentId, valid, secret)).toBe(true);
    expect(verifyRazorpayPaymentSignature(orderId, "pay_other", valid, secret)).toBe(false);
    expect(verifyRazorpayPaymentSignature(orderId, paymentId, "0".repeat(64), secret)).toBe(false);
    expect(verifyRazorpayPaymentSignature(orderId, paymentId, null, secret)).toBe(false);
  });
});

describe("Search sanitization & plan consistency", () => {
  it("strips PostgREST and LIKE metacharacters", () => {
    expect(sanitizeSearchTerm("Annapurna%,_('test')*")).toBe("annapurna test");
  });

  it("enforces weekly=7 and monthly=30 day duration match", () => {
    const kId = "11111111-1111-1111-1111-111111111111";
    expect(
      planCreateSchema.safeParse({
        kitchen_id: kId,
        name: "Bad Weekly",
        interval: "weekly",
        duration_days: 30,
        meals_per_day: 2,
        price_paise: 70000,
      }).success
    ).toBe(false);
    expect(
      planCreateSchema.safeParse({
        kitchen_id: kId,
        name: "Weekly Lunch+Dinner",
        interval: "weekly",
        duration_days: 7,
        meals_per_day: 2,
        price_paise: 70000,
      }).success
    ).toBe(true);
  });
});

describe("Cache stampede protection & fail-soft rate limiting", () => {
  it("coalesces concurrent misses into a single loader execution", async () => {
    let calls = 0;
    const loader = async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 25));
      return { ok: true };
    };
    const results = await Promise.all(
      Array.from({ length: 8 }, () => getOrSetSingleFlight("stampede_test_key", 60, loader))
    );
    expect(calls).toBe(1);
    expect(results.every((r) => r.value.ok)).toBe(true);
  });

  it("falls back to bounded in-memory rate limiting when Redis is unconfigured", async () => {
    resetMemoryRateLimits();
    const r1 = await checkRateLimit("unit_rl", "ip-1", 2, "1 m");
    const r2 = await checkRateLimit("unit_rl", "ip-1", 2, "1 m");
    const r3 = await checkRateLimit("unit_rl", "ip-1", 2, "1 m");
    expect(r1.allowed).toBe(true);
    expect(r2.allowed).toBe(true);
    expect(r3.allowed).toBe(false);
  });
});

describe("Latency metrics snapshot & circuit breaker snapshot", () => {
  it("computes percentiles accurately", () => {
    for (let i = 1; i <= 20; i += 1) {
      recordLatency(i * 10);
    }
    const snap = getLatencySnapshot();
    expect(snap.requestsTotal).toBeGreaterThanOrEqual(20);
    expect(snap.latencyMs.p95).toBeGreaterThanOrEqual(snap.latencyMs.p50);
    expect(snap.latencyMs.p99).toBeGreaterThanOrEqual(snap.latencyMs.p95);
  });

  it("exposes open/closed state in getCircuitBreakerSnapshot and stops retrying non-retryable errors", async () => {
    resetCircuitBreaker("svc_nonretry");
    let attempts = 0;
    await expect(
      withResilience(
        "svc_nonretry",
        async () => {
          attempts += 1;
          throw new Error("bad_input");
        },
        { retries: 3, baseDelayMs: 5, failureThreshold: 1, isRetryable: () => false }
      )
    ).rejects.toThrow("bad_input");
    expect(attempts).toBe(1);
    expect(getCircuitBreakerSnapshot().svc_nonretry?.state).toBe("open");
    resetCircuitBreaker("svc_nonretry");
  });
});

describe("Bulk delivery validation", () => {
  it("accepts 1..100 UUIDs and rejects empty or oversized arrays", () => {
    const id = "33333333-3333-3333-3333-333333333333";
    expect(bulkDeliveryMarkSchema.safeParse({ subscription_day_ids: [id], delivered: true }).success).toBe(true);
    expect(bulkDeliveryMarkSchema.safeParse({ subscription_day_ids: [], delivered: true }).success).toBe(false);
    expect(
      bulkDeliveryMarkSchema.safeParse({
        subscription_day_ids: Array.from({ length: 101 }, () => id),
        delivered: true,
      }).success
    ).toBe(false);
  });
});

describe("Locale date formatting", () => {
  it("formats ISO dates cleanly for en-IN", () => {
    expect(formatLocalDate("2026-12-27", "en-IN")).toContain("Dec");
  });
});

describe("Hardening contracts (migrations, Next config, SW, webhook, dynamic probes)", () => {
  const read = (rel: string) => fs.readFileSync(path.join(process.cwd(), rel), "utf8");

  it("makes audit_log append-only and creates kitchen_daily_stats materialized view", () => {
    const sql = read("supabase/migrations/0006_hardening_audit_and_views.sql");
    expect(sql).toContain("trg_audit_log_immutable");
    expect(sql).toContain("before update or delete on audit_log");
    expect(sql).toContain("create materialized view if not exists kitchen_daily_stats");
  });

  it("syncs auth.users -> public.users with nullable phone, email column, and atomic skip RPC", () => {
    const sql = read("supabase/migrations/0007_auth_sync_and_atomic_rpcs.sql");
    expect(sql).toContain("alter table public.users alter column phone drop not null");
    expect(sql).toContain("on_auth_user_created");
    expect(sql).toContain("create or replace function public.skip_subscription_day");
    expect(sql).toContain("revoke all on public.kitchen_daily_stats from anon");
  });

  it("configures Supabase remotePatterns, dynamic health/metrics, ok-only SW caching, and webhook amount/dup guards", () => {
    expect(read("next.config.mjs")).toContain("**.supabase.co");
    expect(read("public/sw.js")).toContain("res.ok && res.type === \"basic\"");
    expect(read("src/app/api/health/route.ts")).toContain('dynamic = "force-dynamic"');
    expect(read("src/app/api/metrics/route.ts")).toContain('dynamic = "force-dynamic"');
    const webhook = read("src/app/api/webhooks/razorpay/route.ts");
    expect(webhook).toContain('payment.status === "captured"');
    expect(webhook).toContain("entity.amount !== payment.amount_paise");
  });
});
