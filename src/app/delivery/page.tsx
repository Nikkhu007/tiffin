"use client";

import React, { useCallback, useEffect, useState } from "react";
import { EmptyState, ErrorState, SkeletonList } from "@/components/States";
import { useToast } from "@/components/ToastProvider";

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
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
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

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold text-ink">Delivery Checklist</h1>
        <input
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          aria-label="Service date"
          className="rounded-xl border border-border bg-surface px-3 py-1.5 text-sm text-ink"
        />
      </div>

      {loading ? (
        <SkeletonList rows={4} />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : items.length === 0 ? (
        <EmptyState
          title="No deliveries scheduled"
          description={`There are no tiffins scheduled for ${date}.`}
        />
      ) : (
        <div className="space-y-2">
          {items.map((item) => {
            const done = Boolean(item.deliveries?.[0]?.delivered || item.status === "delivered");
            const student = item.subscriptions?.users;
            return (
              <div
                key={item.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-border bg-surface p-4"
              >
                <div>
                  <p className="text-sm font-bold text-ink">
                    {student?.full_name || student?.phone || "Student"}
                  </p>
                  <p className="text-xs text-muted">
                    {[student?.pg_name, student?.address_line].filter(Boolean).join(" · ") || "Ravet"}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => toggleDelivered(item)}
                  className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                    done
                      ? "bg-brand text-white"
                      : "border border-border text-ink hover:border-brand"
                  }`}
                >
                  {done ? "Delivered" : "Mark delivered"}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
