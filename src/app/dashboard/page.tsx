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

  const statusStyle: Record<SubDay["status"], string> = {
    scheduled: "bg-brand-soft text-brand",
    delivered: "bg-accent-soft text-accent",
    skipped: "bg-surface-2 text-muted",
    missed: "bg-danger/10 text-danger",
  };

  const header = (
    <header>
      <p className="text-sm font-semibold uppercase tracking-wider text-brand">Dashboard</p>
      <h1 className="mt-1 text-3xl font-extrabold text-ink sm:text-4xl">My Tiffin Plan</h1>
      <p className="mt-2 text-sm text-muted sm:text-base">
        Skip tomorrowSkip any scheduled day before 9 PM IST the evening before for instant credit.apos;s tiffin before 9 PM IST for instant credit.
      </p>
    </header>
  );

  if (loading)
    return (
      <div className="space-y-6">
        {header}
        <SkeletonList rows={3} />
      </div>
    );
  if (error)
    return (
      <div className="space-y-6">
        {header}
        <ErrorState message={error} onRetry={load} />
      </div>
    );
  if (subs.length === 0) {
    return (
      <div className="space-y-6">
        {header}
        <EmptyState
          title="No active mess subscription"
          description="Pick a nearby kitchen in Ravet to start a weekly or monthly plan."
          action={
            <Link href="/" className="btn-primary">
              Browse kitchens
            </Link>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {header}
      {subs.map((s) => (
        <section key={s.id} className="card overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 bg-gradient-to-r from-brand-soft to-transparent p-5 sm:p-6">
            <div className="flex items-center gap-4">
              <span
                aria-hidden="true"
                className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-brand-bright to-[#c2410c] text-xl font-extrabold text-white shadow-brand"
              >
                {(s.kitchens?.name || "K").charAt(0).toUpperCase()}
              </span>
              <div>
                <h2 className="text-lg font-bold text-ink sm:text-xl">
                  {s.kitchens?.name || "Kitchen"} — {s.plans?.name || "Plan"}
                </h2>
                <p className="text-sm text-muted">
                  {s.start_date} to {s.end_date} · {formatInr(s.amount_paise)}
                </p>
              </div>
            </div>
            <span className="chip bg-accent-soft uppercase tracking-wide text-accent">{s.status}</span>
          </div>

          <div className="grid gap-3 p-5 sm:grid-cols-2 sm:p-6 lg:grid-cols-3">
            {(s.subscription_days ?? []).map((day) => (
              <div
                key={day.id}
                className="flex min-h-[64px] items-center justify-between gap-3 rounded-2xl border border-border/70 bg-canvas px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-ink">{day.service_date}</p>
                  <span className={`chip mt-1 px-2 py-0.5 capitalize ${statusStyle[day.status] ?? "bg-surface-2 text-muted"}`}>
                    {day.status}
                  </span>
                </div>
                {day.status === "scheduled" && (
                  <button
                    type="button"
                    onClick={() => handleSkip(s.id, day)}
                    className="btn-secondary min-h-[40px] shrink-0 px-3.5"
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
