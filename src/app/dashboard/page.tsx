"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { EmptyState, ErrorState, SkeletonList } from "@/components/States";
import { useToast } from "@/components/ToastProvider";
import { formatInr } from "@/lib/money";
import { formatLocalDate } from "@/lib/security";
import { loadRazorpayCheckoutScript, type RazorpaySuccessResponse } from "@/lib/razorpay-client";

interface SubDay {
  id: string;
  service_date: string;
  status: "scheduled" | "skipped" | "delivered" | "missed";
  per_day_value_paise: number;
}

interface PaymentRow {
  id: string;
  razorpay_order_id: string | null;
  razorpay_payment_id: string | null;
  amount_paise: number;
  status: string;
  invoice_number: string | null;
  created_at: string;
  subscriptions?: { start_date?: string; end_date?: string; kitchens?: { name?: string } | null; plans?: { name?: string } | null } | null;
}

interface Subscription {
  id: string;
  start_date: string;
  end_date: string;
  status: string;
  amount_paise: number;
  kitchens?: { name: string; area: string; skip_cutoff_hour?: number } | null;
  plans?: { name: string; interval: string; duration_days: number } | null;
  subscription_days: SubDay[];
  payments?: PaymentRow[];
}

interface CreditItem {
  id: string;
  amount_paise: number;
  description: string;
  created_at: string;
}

interface NotificationItem {
  id: string;
  kind: string;
  title: string;
  body: string;
  read_at: string | null;
  created_at: string;
}

export default function StudentDashboardPage() {
  const { showToast } = useToast();
  const [subs, setSubs] = useState<Subscription[]>([]);
  const [creditBalance, setCreditBalance] = useState(0);
  const [credits, setCredits] = useState<CreditItem[]>([]);
  const [invoices, setInvoices] = useState<PaymentRow[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [subRes, credRes, invRes, notifRes] = await Promise.all([
        fetch("/api/subscriptions"),
        fetch("/api/credits"),
        fetch("/api/invoices"),
        fetch("/api/notifications"),
      ]);
      const subJson = await subRes.json();
      if (!subRes.ok) throw new Error(subJson.error || "Failed to load subscriptions");
      setSubs(subJson.items ?? []);

      if (credRes.ok) {
        const cJson = await credRes.json();
        setCreditBalance(cJson.balance_paise ?? 0);
        setCredits(cJson.items ?? []);
      }
      if (invRes.ok) {
        const iJson = await invRes.json();
        setInvoices(iJson.items ?? []);
      }
      if (notifRes.ok) {
        const nJson = await notifRes.json();
        setNotifications(nJson.items ?? []);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load your plan");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleSkip = async (subId: string, day: SubDay) => {
    const prevSubs = subs;
    const prevBal = creditBalance;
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
    setCreditBalance((b) => b + day.per_day_value_paise);

    try {
      const res = await fetch("/api/skips", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription_day_id: day.id }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not skip day");
      showToast(`Skipped ${formatLocalDate(day.service_date)} (+${formatInr(json.credited_paise)} credit)`, "success");
      setCredits((prev) => [
        {
          id: json.skip?.id || String(Date.now()),
          amount_paise: json.credited_paise,
          description: `Skipped tiffin on ${day.service_date}`,
          created_at: new Date().toISOString(),
        },
        ...prev,
      ]);
    } catch (err) {
      setSubs(prevSubs);
      setCreditBalance(prevBal);
      showToast(err instanceof Error ? err.message : "Skip failed — reverted", "error");
    }
  };

  const completePayment = async (sub: Subscription) => {
    const pendingOrder = sub.payments?.find((p) => p.razorpay_order_id && p.status !== "captured");
    const keyId = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
    if (!pendingOrder?.razorpay_order_id || !keyId) {
      showToast("Razorpay test checkout is not configured yet.", "error");
      return;
    }
    const ok = await loadRazorpayCheckoutScript();
    if (!ok || !window.Razorpay) {
      showToast("Could not load Razorpay checkout script.", "error");
      return;
    }
    const rzp = new window.Razorpay({
      key: keyId,
      amount: sub.amount_paise,
      currency: "INR",
      name: "Tiffin — Ravet",
      description: `${sub.kitchens?.name || "Kitchen"} · ${sub.plans?.name || "Plan"}`,
      order_id: pendingOrder.razorpay_order_id,
      theme: { color: "#c2410c" },
      handler: async (resp: RazorpaySuccessResponse) => {
        const res = await fetch("/api/payments/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(resp),
        });
        const j = await res.json();
        if (res.ok) {
          showToast(`Payment verified! Invoice ${j.invoiceNumber}`, "success");
          void load();
        } else {
          showToast(j.error || "Payment verification failed", "error");
        }
      },
    });
    rzp.open();
  };

  const markNotificationRead = async (id: string) => {
    setNotifications((cur) =>
      cur.map((n) => (n.id === id ? { ...n, read_at: new Date().toISOString() } : n))
    );
    const res = await fetch("/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ notification_id: id }),
    });
    if (!res.ok) showToast("Could not mark reminder read", "error");
  };

  const signOut = async () => {
    try {
      await fetch("/api/auth/signout", { method: "POST" });
    } finally {
      window.location.href = "/login";
    }
  };

  const statusStyle: Record<SubDay["status"], string> = {
    scheduled: "bg-brand-soft text-brand",
    delivered: "bg-accent-soft text-accent",
    skipped: "bg-surface-2 text-muted",
    missed: "bg-danger/10 text-danger",
  };

  const unreadCount = notifications.filter((n) => !n.read_at).length;

  const header = (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <p className="text-sm font-semibold uppercase tracking-wider text-brand">Dashboard</p>
        <h1 className="mt-1 text-3xl font-extrabold text-ink sm:text-4xl">My Tiffin Plan</h1>
        <p className="mt-2 text-sm text-muted sm:text-base">
          Skip any scheduled day before 9:00 PM IST the evening before for instant credit.
        </p>
      </div>
      <button type="button" onClick={signOut} className="btn-secondary min-h-[40px] px-4 text-xs">
        Sign out
      </button>
    </header>
  );

  if (loading) {
    return (
      <div className="space-y-6">
        {header}
        <SkeletonList rows={3} />
      </div>
    );
  }
  if (error) {
    return (
      <div className="space-y-6">
        {header}
        <ErrorState message={error} onRetry={load} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {header}

      {/* Summary strip: one line, so the active plan stays above the fold */}
      <div className="card flex flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3">
        <span className="flex items-baseline gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">Credit</span>
          <span className="text-base font-extrabold text-accent">{formatInr(creditBalance)}</span>
        </span>
        <span aria-hidden="true" className="hidden h-4 w-px bg-border sm:block" />
        <span className="flex items-baseline gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">Plans</span>
          <span className="text-base font-extrabold text-ink">{subs.length}</span>
        </span>
        <span aria-hidden="true" className="hidden h-4 w-px bg-border sm:block" />
        <span className="flex items-baseline gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">Reminders</span>
          <span className="text-base font-extrabold text-brand">{unreadCount}</span>
        </span>
      </div>

      {subs.length === 0 ? (
        <EmptyState
          title="No active mess subscription"
          description="Pick a nearby kitchen in Ravet to start a weekly or monthly plan."
          action={
            <Link href="/" className="btn-primary">
              Browse kitchens
            </Link>
          }
        />
      ) : (
        subs.map((s) => (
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
                    {formatLocalDate(s.start_date)} to {formatLocalDate(s.end_date)} · {formatInr(s.amount_paise)}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {s.status === "pending_payment" && s.payments?.some((p) => p.razorpay_order_id && p.status !== "captured") && (
                  <button type="button" onClick={() => completePayment(s)} className="btn-primary min-h-[36px] px-3 text-xs">
                    Pay now
                  </button>
                )}
                <span className="chip bg-accent-soft uppercase tracking-wide text-accent">{s.status}</span>
              </div>
            </div>

            <p className="border-t border-border/60 px-5 pb-1 pt-3 text-xs font-medium text-muted sm:px-6">
              Each skipped day credits {formatInr((s.subscription_days ?? [])[0]?.per_day_value_paise ?? 0)} back to you.
            </p>
            <div className="grid gap-3 p-5 sm:grid-cols-2 sm:p-6 lg:grid-cols-3">
              {(s.subscription_days ?? []).map((day) => (
                <div
                  key={day.id}
                  className="flex min-h-[64px] items-center justify-between gap-3 rounded-2xl border border-border/70 bg-canvas px-4 py-3"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-ink">{formatLocalDate(day.service_date)}</p>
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
                      Skip
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>
        ))
      )}

      {/* Credits Ledger & Invoices */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="card p-5 sm:p-6">
          <h2 className="text-lg font-bold text-ink">Credit ledger</h2>
          {credits.length === 0 ? (
            <p className="mt-2 text-sm text-muted">No skip credits yet.</p>
          ) : (
            <ul className="mt-3 divide-y divide-border/70 text-sm">
              {credits.map((c) => (
                <li key={c.id} className="flex items-center justify-between py-2.5">
                  <span className="text-muted">{c.description}</span>
                  <span className={c.amount_paise >= 0 ? "font-semibold text-accent" : "font-semibold text-danger"}>
                    {c.amount_paise >= 0 ? "+" : ""}
                    {formatInr(c.amount_paise)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card p-5 sm:p-6">
          <h2 className="text-lg font-bold text-ink">Invoices</h2>
          {invoices.length === 0 ? (
            <p className="mt-2 text-sm text-muted">No invoices generated yet.</p>
          ) : (
            <ul className="mt-3 divide-y divide-border/70 text-sm">
              {invoices.map((inv) => (
                <li key={inv.id} className="flex items-center justify-between gap-2 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-ink">
                      {inv.invoice_number || "Pending payment"}
                    </p>
                    <p className="text-xs text-muted">
                      {inv.subscriptions?.kitchens?.name || "Tiffin"} · {inv.status}
                    </p>
                  </div>
                  <span className="shrink-0 font-bold text-ink">{formatInr(inv.amount_paise)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Reminders / Notifications */}
      <section className="card p-5 sm:p-6">
        <h2 className="text-lg font-bold text-ink">Reminders</h2>
        {notifications.length === 0 ? (
          <p className="mt-2 text-sm text-muted">All caught up — no reminders right now.</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {notifications.map((n) => (
              <li
                key={n.id}
                className={`flex items-start justify-between gap-3 rounded-2xl border border-border px-4 py-3 ${
                  n.read_at ? "opacity-70" : "bg-brand-soft/40"
                }`}
              >
                <div>
                  <p className="text-sm font-semibold text-ink">{n.title}</p>
                  <p className="text-xs text-muted">{n.body}</p>
                </div>
                {!n.read_at && (
                  <button
                    type="button"
                    onClick={() => markNotificationRead(n.id)}
                    className="btn-secondary min-h-[32px] shrink-0 px-3 text-xs"
                  >
                    Mark read
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
