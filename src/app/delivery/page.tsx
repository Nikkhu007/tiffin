"use client";

import React, { useCallback, useEffect, useState } from "react";
import { EmptyState, ErrorState, SkeletonList } from "@/components/States";
import { useToast } from "@/components/ToastProvider";
import { FLAGS } from "@/lib/flags";
import { todayIst, formatReadableDate } from "@/lib/date";

interface DeliveryItem {
  id: string;
  service_date: string;
  status: string;
  subscriptions?: {
    users?: { full_name?: string; phone?: string; pg_name?: string; address_line?: string } | null;
  } | null;
  deliveries?: Array<{ delivered: boolean }> | null;
}

export default function DeliveryPage() {
  const { showToast } = useToast();
  const [date, setDate] = useState(() => todayIst());
  const [items, setItems] = useState<DeliveryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/deliveries?date=${encodeURIComponent(date)}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load deliveries");
      setItems(json.items ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load deliveries");
    } finally {
      setLoading(false);
    }
  }, [date]);

  useEffect(() => {
    load();
  }, [load]);

  // Optimistic delivery marking with rollback on failure
  const toggleDelivered = async (item: DeliveryItem) => {
    const currently = Boolean(item.deliveries?.[0]?.delivered || item.status === "delivered");
    const next = !currently;
    const prev = items;
    setItems((cur) =>
      cur.map((d) =>
        d.id === item.id
          ? { ...d, status: next ? "delivered" : "scheduled", deliveries: [{ delivered: next }] }
          : d
      )
    );
    try {
      const res = await fetch("/api/deliveries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription_day_id: item.id, delivered: next }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not update delivery");
      showToast(next ? "Marked delivered" : "Marked pending", "success");
    } catch (err) {
      setItems(prev); // Roll back
      showToast(err instanceof Error ? err.message : "Update failed — reverted", "error");
    }
  };

  const markAllDelivered = async () => {
    const pendingIds = items
      .filter((i) => !i.deliveries?.[0]?.delivered && i.status !== "delivered")
      .map((i) => i.id);
    if (pendingIds.length === 0) return;
    const prev = items;
    setItems((cur) =>
      cur.map((d) => ({ ...d, status: "delivered", deliveries: [{ delivered: true }] }))
    );
    try {
      const res = await fetch("/api/deliveries/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subscription_day_ids: pendingIds, delivered: true }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Bulk update failed");
      showToast(`Marked ${json.updated} deliveries complete`, "success");
    } catch (err) {
      setItems(prev);
      showToast(err instanceof Error ? err.message : "Bulk update failed — reverted", "error");
    }
  };

  const [confirmBulk, setConfirmBulk] = useState(false);

  const doneCount = items.filter((i) => Boolean(i.deliveries?.[0]?.delivered || i.status === "delivered")).length;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-semibold uppercase tracking-wider text-brand">Delivery</p>
          <h1 className="mt-1 text-3xl font-extrabold text-ink sm:text-4xl">Delivery Checklist</h1>
          {!loading && !error && items.length > 0 && (
            <p className="mt-2 text-sm text-muted sm:text-base">
              {doneCount} of {items.length} delivered
            </p>
          )}
        </div>
        <div className="flex w-full flex-wrap items-end gap-2 sm:w-auto">
          {FLAGS.BULK_DELIVERY && !loading && !error && doneCount < items.length && (
            confirmBulk ? (
              <span className="flex items-center gap-2 rounded-full border border-danger/40 bg-danger/10 px-2 py-1">
                <span className="pl-2 text-xs font-semibold text-ink">
                  Mark all {items.length - doneCount} delivered?
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmBulk(false);
                    void markAllDelivered();
                  }}
                  className="btn min-h-[36px] bg-danger px-3 text-xs text-white hover:opacity-90"
                >
                  Yes, mark all
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmBulk(false)}
                  className="btn-secondary min-h-[36px] px-3 text-xs"
                >
                  Cancel
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmBulk(true)}
                title="Mark all pending tiffins for this date as delivered"
                className="btn-secondary min-h-[44px]"
              >
                Mark all delivered
              </button>
            )
          )}
          <div className="w-full sm:w-auto">
            <label htmlFor="service-date" className="field-label">
              Service date
            </label>
            <input
              id="service-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="field sm:w-56"
            />
            <p className="mt-1.5 text-xs text-muted">{formatReadableDate(date)}</p>
          </div>
        </div>
      </header>

      {!loading && !error && items.length > 0 && (
        <div
          className="h-2.5 w-full overflow-hidden rounded-full bg-surface-2"
          role="progressbar"
          aria-label="Deliveries completed"
          aria-valuemin={0}
          aria-valuemax={items.length}
          aria-valuenow={doneCount}
        >
          <div
            className="h-full rounded-full bg-gradient-to-r from-brand-bright to-accent transition-[width] duration-500"
            style={{ width: `${(doneCount / items.length) * 100}%` }}
          />
        </div>
      )}

      {loading ? (
        <SkeletonList rows={4} />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : items.length === 0 ? (
        <EmptyState
          title="No deliveries scheduled"
          description={`There are no tiffins scheduled for ${formatReadableDate(date)}.`}
        />
      ) : (
        <ul className="grid gap-3 lg:grid-cols-2">
          {items.map((item) => {
            const done = Boolean(item.deliveries?.[0]?.delivered || item.status === "delivered");
            const student = item.subscriptions?.users;
            const fullName = student?.full_name?.trim();
            const name = fullName || (student?.phone ? `Student · ${student.phone.slice(-4)}` : "Student");
            return (
              <li
                key={item.id}
                className={`card flex items-center justify-between gap-4 p-4 sm:p-5 ${
                  done ? "border-accent/30" : ""
                }`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    aria-hidden="true"
                    className={`grid h-11 w-11 shrink-0 place-items-center rounded-full text-base font-bold ${
                      done ? "bg-accent-soft text-accent" : "bg-brand-soft text-brand"
                    }`}
                  >
                    {done ? "✓" : (fullName || name).charAt(0).toUpperCase()}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate font-bold text-ink">{name}</p>
                    <p className="truncate text-sm text-muted">
                      {[student?.pg_name, student?.address_line].filter(Boolean).join(" · ") || "Ravet"}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => toggleDelivered(item)}
                  aria-pressed={done}
                  className={`shrink-0 ${
                    done ? "btn bg-accent text-canvas hover:opacity-90" : "btn-secondary"
                  }`}
                >
                  {done ? "Delivered" : "Mark delivered"}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
