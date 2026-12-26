import { describe, expect, it } from "vitest";
import {
  buildSubscriptionDays,
  computeCreditBalancePaise,
  evaluateSkipEligibility,
} from "@/lib/flows";
import { deliveryMarkSchema, subscribeSchema } from "@/lib/validation";

describe("Critical Flow 1: Subscribe and pay", () => {
  it("allocates exact integer paise across weekly/monthly subscription days with zero float drift", () => {
    const monthly = buildSubscriptionDays({
      subscriptionId: "11111111-1111-1111-1111-111111111111",
      startDate: "2026-12-27",
      durationDays: 30,
      amountPaise: 310000, // Rs 3,100
    });
    expect(monthly).toHaveLength(30);
    const sum = monthly.reduce((acc, d) => acc + d.per_day_value_paise, 0);
    expect(sum).toBe(310000);
    expect(monthly.every((d) => Number.isInteger(d.per_day_value_paise))).toBe(true);
  });

  it("requires an idempotency key on subscription POST", () => {
    const bad = subscribeSchema.safeParse({
      kitchen_id: "11111111-1111-1111-1111-111111111111",
      plan_id: "22222222-2222-2222-2222-222222222222",
      start_date: "2026-12-27",
      idempotency_key: "short",
    });
    expect(bad.success).toBe(false);

    const good = subscribeSchema.safeParse({
      kitchen_id: "11111111-1111-1111-1111-111111111111",
      plan_id: "22222222-2222-2222-2222-222222222222",
      start_date: "2026-12-27",
      idempotency_key: "idem_sub_12345678",
    });
    expect(good.success).toBe(true);
  });
});

describe("Critical Flow 2: Skip a day before 9 PM IST cutoff", () => {
  const day = {
    id: "33333333-3333-3333-3333-333333333333",
    subscription_id: "11111111-1111-1111-1111-111111111111",
    service_date: "2026-12-28",
    status: "scheduled" as const,
    per_day_value_paise: 10333,
  };

  it("allows skipping before 9:00 PM IST on the previous night and credits exact paise", () => {
    // 2026-12-27 20:30 IST = 2026-12-27 15:00 UTC
    const beforeCutoff = new Date("2026-12-27T15:00:00Z");
    const res = evaluateSkipEligibility({ day, cutoffHourIst: 21, now: beforeCutoff });
    expect(res).toEqual({ ok: true, creditedPaise: 10333 });

    const balance = computeCreditBalancePaise([
      { amount_paise: 10333 },
      { amount_paise: 10333 },
      { amount_paise: -5000 },
    ]);
    expect(balance).toBe(15666);
  });

  it("rejects skipping after 9:00 PM IST cutoff", () => {
    // 2026-12-27 21:05 IST = 2026-12-27 15:35 UTC
    const afterCutoff = new Date("2026-12-27T15:35:00Z");
    const res = evaluateSkipEligibility({ day, cutoffHourIst: 21, now: afterCutoff });
    expect(res.ok).toBe(false);
  });

  it("rejects skipping already-skipped or delivered days", () => {
    const beforeCutoff = new Date("2026-12-27T12:00:00Z");
    expect(
      evaluateSkipEligibility({ day: { ...day, status: "skipped" }, now: beforeCutoff }).ok
    ).toBe(false);
    expect(
      evaluateSkipEligibility({ day: { ...day, status: "delivered" }, now: beforeCutoff }).ok
    ).toBe(false);
  });
});

describe("Critical Flow 3: Mark delivery", () => {
  it("validates delivery mark payloads strictly", () => {
    expect(
      deliveryMarkSchema.safeParse({
        subscription_day_id: "33333333-3333-3333-3333-333333333333",
        delivered: true,
        notes: "Left at reception",
      }).success
    ).toBe(true);

    expect(
      deliveryMarkSchema.safeParse({
        subscription_day_id: "not-a-uuid",
        delivered: true,
      }).success
    ).toBe(false);
  });
});
