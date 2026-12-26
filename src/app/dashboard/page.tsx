"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { EmptyState, ErrorState, SkeletonList } from "@/components/States";
import { useToast } from "@/components/ToastProvider";
import { formatInr } from "@/lib/money";

interface SubDay {
  id: string;
  service_date: string;
  status: "scheduled" | "skipped" | "delivered" | "missed";
  per_day_value_paise: number;
}

interface Subscription {
  id: string;
  start_date: string;
  end_date: string;
  status: string;
  amount_paise: number;
  kitchens?: { name: string; area: string } | null;
  plans?: { name: string; interval: string; duration_days: number } | null;
  subscription_days: SubDay[];
}

export default function StudentDashboardPage() {
  const { showToast } = useToast();
  const [subs, setSubs] = useState<Subscription[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/subscriptions");
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load subscriptions");
      setSubs(json.items ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load your plan");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Optimistic skip with rollback on failure
  const handleSkip = async (subId: string, day: SubDay) => {
    const prevSubs = subs;
    setSubs((cur) =>
      cur.map((s) =>
        s.id !== subId
          ? s
          : {
              ...s,
              subscription_days: s.subscription_days.map((d) =>
                d.id === day.id ? { ...d, status: "skipped" } : d
              ),
            }
      )
    );
    try {
      const res = await fetch("/api/skips", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription_day_id: day.id }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not skip day");
      showToast(`Skipped ${day.service_date} (+${formatInr(json.credited_paise)} credit)`, "success");
    } catch (err) {
      setSubs(prevSubs); // Roll back optimistic update
      showToast(err instanceof Error ? err.message : "Skip failed — reverted", "error");
    }
  };

  if (loading) return <SkeletonList rows={3} />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (subs.length === 0) {
    return (
      <EmptyState
        title="No active mess subscription"
        description="Pick a nearby kitchen in Ravet to start a weekly or monthly plan."
        action={
          <Link
            href="/"
            className="inline-block rounded-full bg-brand px-4 py-2 text-xs font-semibold text-white"
          >
            Browse kitchens
          </Link>
        }
      />
    );
  }

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold text-ink">My Tiffin Plan</h1>
      {subs.map((s) => (
        <section key={s.id} className="rounded-2xl border border-border bg-surface p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-ink">
                {s.kitchens?.name || "Kitchen"} — {s.plans?.name || "Plan"}
              </h2>
              <p className="text-xs text-muted">
                {s.start_date} to {s.end_date} · {formatInr(s.amount_paise)}
              </p>
            </div>
            <span className="rounded-full bg-brand-soft px-3 py-1 text-xs font-semibold uppercase text-brand">
              {s.status}
            </span>
          </div>

          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            {(s.subscription_days ?? []).map((day) => (
              <div
                key={day.id}
                className="flex items-center justify-between rounded-xl border border-border px-3 py-2 text-sm"
              >
                <div>
                  <span className="font-semibold text-ink">{day.service_date}</span>
                  <span className="ml-2 text-xs capitalize text-muted">{day.status}</span>
                </div>
                {day.status === "scheduled" && (
                  <button
                    type="button"
                    onClick={() => handleSkip(s.id, day)}
                    className="rounded-full border border-border px-3 py-1 text-xs font-semibold text-ink hover:border-brand"
                  >
                    Skip ({formatInr(day.per_day_value_paise)})
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
