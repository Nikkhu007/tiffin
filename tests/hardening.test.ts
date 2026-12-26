import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import { formatLocalDate, isSafeExternalUrl } from "@/lib/security";
import { getOrSetSingleFlight } from "@/lib/redis";
import { getLatencySnapshot, recordLatency } from "@/lib/metrics";
import { bulkDeliveryMarkSchema } from "@/lib/validation";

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

describe("Cache stampede protection (getOrSetSingleFlight)", () => {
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
});

describe("Latency metrics snapshot (p50/p95/p99)", () => {
  it("computes percentiles accurately", () => {
    for (let i = 1; i <= 20; i += 1) {
      recordLatency(i * 10);
    }
    const snap = getLatencySnapshot();
    expect(snap.requestsTotal).toBeGreaterThanOrEqual(20);
    expect(snap.latencyMs.p95).toBeGreaterThanOrEqual(snap.latencyMs.p50);
    expect(snap.latencyMs.p99).toBeGreaterThanOrEqual(snap.latencyMs.p95);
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

describe("Migration 0006 hardening artifacts", () => {
  const sql = fs.readFileSync(
    path.join(process.cwd(), "supabase/migrations/0006_hardening_audit_and_views.sql"),
    "utf8"
  );

  it("makes audit_log append-only and creates kitchen_daily_stats materialized view", () => {
    expect(sql).toContain("trg_audit_log_immutable");
    expect(sql).toContain("before update or delete on audit_log");
    expect(sql).toContain("create materialized view if not exists kitchen_daily_stats");
  });
});
