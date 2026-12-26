import { perDayPaise } from "./money";
import { isBeforeSkipCutoff } from "./validation";

export interface SubscriptionDayRecord {
  id: string;
  subscription_id: string;
  service_date: string;
  status: "scheduled" | "skipped" | "delivered" | "missed";
  per_day_value_paise: number;
}

export interface CreditRecord {
  id: string;
  student_id: string;
  skip_id: string | null;
  amount_paise: number;
  description: string;
}

export function buildSubscriptionDays(params: {
  subscriptionId: string;
  startDate: string;
  durationDays: 7 | 30;
  amountPaise: number;
}): Array<{
  subscription_id: string;
  service_date: string;
  status: "scheduled";
  per_day_value_paise: number;
}> {
  const base = perDayPaise(params.amountPaise, params.durationDays);
  const remainder = params.amountPaise - base * params.durationDays;
  const [y, m, d] = params.startDate.split("-").map(Number);

  return Array.from({ length: params.durationDays }, (_, idx) => {
    const dt = new Date(Date.UTC(y, m - 1, d + idx));
    const serviceDate = dt.toISOString().slice(0, 10);
    return {
      subscription_id: params.subscriptionId,
      service_date: serviceDate,
      status: "scheduled" as const,
      per_day_value_paise: idx === params.durationDays - 1 ? base + remainder : base,
    };
  });
}

export function evaluateSkipEligibility(params: {
  day: SubscriptionDayRecord;
  cutoffHourIst?: number;
  now?: Date;
}): { ok: true; creditedPaise: number } | { ok: false; reason: string } {
  if (params.day.status === "skipped") {
    return { ok: false, reason: "This day is already skipped" };
  }
  if (params.day.status === "delivered") {
    return { ok: false, reason: "Delivered meals cannot be skipped" };
  }
  if (!isBeforeSkipCutoff(params.day.service_date, params.cutoffHourIst ?? 21, params.now)) {
    return { ok: false, reason: "Skip cutoff (9:00 PM IST previous night) has passed" };
  }
  return { ok: true, creditedPaise: params.day.per_day_value_paise };
}

export function computeCreditBalancePaise(credits: Pick<CreditRecord, "amount_paise">[]): number {
  return credits.reduce((sum, c) => sum + c.amount_paise, 0);
}
