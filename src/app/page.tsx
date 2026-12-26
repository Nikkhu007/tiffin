"use client";

import React, { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { EmptyState, ErrorState, SkeletonList } from "@/components/States";
import { useToast } from "@/components/ToastProvider";
import { formatInr } from "@/lib/money";

interface Plan {
  id: string;
  name: string;
  interval: "weekly" | "monthly";
  duration_days: number;
  meals_per_day: number;
  price_paise: number;
}

interface Kitchen {
  id: string;
  name: string;
  description: string | null;
  area: string;
  address: string;
  is_veg: boolean;
  image_url: string | null;
  plans: Plan[];
}

export default function KitchensPage() {
  const { showToast } = useToast();
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 250);
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<Kitchen[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [subscribing, setSubscribing] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        area: "Ravet",
        q: debouncedSearch,
        page: String(page),
        limit: "12",
      });
      const res = await fetch(`/api/kitchens?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load kitchens");
      setItems(json.items ?? []);
      setTotal(json.total ?? 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load kitchens");
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch, page]);

  useEffect(() => {
    load();
  }, [load]);

  const handleSubscribe = async (kitchenId: string, planId: string) => {
    setSubscribing(planId);
    try {
      const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
      const idempotencyKey = `sub_${planId}_${Date.now()}`;
      const res = await fetch("/api/subscriptions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({
          kitchen_id: kitchenId,
          plan_id: planId,
          start_date: tomorrow,
          idempotency_key: idempotencyKey,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not start subscription");
      showToast("Subscription created! Complete Razorpay test payment.", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Subscription failed", "error");
    } finally {
      setSubscribing(null);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / 12));

  return (
    <div className="space-y-5">
      <section className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink">Kitchens near Ravet</h1>
          <p className="text-sm text-muted">
            Weekly and monthly mess plans. Skip tomorrow before 9 PM IST for instant credit.
          </p>
        </div>
        <input
          type="search"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder="Search kitchens..."
          aria-label="Search kitchens"
          className="w-full rounded-xl border border-border bg-surface px-3.5 py-2 text-sm text-ink sm:w-64"
        />
      </section>

      {loading ? (
        <SkeletonList rows={4} />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : items.length === 0 ? (
        <EmptyState
          title="No kitchens found"
          description={
            debouncedSearch
              ? `No approved kitchens match "${debouncedSearch}".`
              : "No approved kitchens are listed in Ravet yet. Connect Supabase and approve a kitchen in Admin."
          }
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {items.map((k) => (
            <article
              key={k.id}
              className="flex flex-col justify-between rounded-2xl border border-border bg-surface p-4 shadow-sm"
            >
              <div>
                {k.image_url && (
                  <div className="relative mb-3 aspect-[16/9] w-full overflow-hidden rounded-xl bg-border">
                    <Image
                      src={k.image_url}
                      alt={k.name}
                      fill
                      sizes="(max-width: 640px) 100vw, 50vw"
                      className="object-cover"
                    />
                  </div>
                )}
                <div className="flex items-start justify-between gap-2">
                  <h2 className="text-base font-bold text-ink">{k.name}</h2>
                  <span className="rounded-full bg-brand-soft px-2 py-0.5 text-[11px] font-semibold text-brand">
                    {k.is_veg ? "Veg" : "Veg / Non-veg"}
                  </span>
                </div>
                <p className="mt-1 text-xs text-muted">{k.address}</p>
                {k.description && <p className="mt-2 text-sm text-muted">{k.description}</p>}
              </div>

              <div className="mt-4 space-y-2 border-t border-border pt-3">
                {(k.plans ?? []).map((p) => (
                  <div key={p.id} className="flex items-center justify-between gap-2 text-sm">
                    <div>
                      <span className="font-semibold text-ink">{p.name}</span>
                      <span className="ml-2 text-xs text-muted">
                        {p.duration_days}d · {p.meals_per_day} meals/day
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={subscribing === p.id}
                      onClick={() => handleSubscribe(k.id, p.id)}
                      className="rounded-full bg-brand px-3 py-1 text-xs font-semibold text-white hover:bg-brand-hover disabled:opacity-60"
                    >
                      {subscribing === p.id ? "Starting..." : formatInr(p.price_paise)}
                    </button>
                  </div>
                ))}
              </div>
            </article>
          ))}
        </div>
      )}

      {!loading && !error && total > 12 && (
        <div className="flex items-center justify-between pt-2 text-xs text-muted">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="rounded-full border border-border px-3 py-1.5 font-semibold text-ink disabled:opacity-40"
          >
            Previous
          </button>
          <span>
            Page {page} of {totalPages}
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="rounded-full border border-border px-3 py-1.5 font-semibold text-ink disabled:opacity-40"
          >
            Next
          </button>
        </div>
      )}
    </div>
  );
}
