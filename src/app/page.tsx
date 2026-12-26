"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import { useDebouncedValue } from "@/hooks/useDebouncedValue";
import { EmptyState, ErrorState, SkeletonList } from "@/components/States";
import { useToast } from "@/components/ToastProvider";
import { formatInr } from "@/lib/money";
import { todayIst, tomorrowIst } from "@/lib/date";
import { loadRazorpayCheckoutScript, type RazorpaySuccessResponse } from "@/lib/razorpay-client";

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

interface MenuItem {
  id: string;
  meal_slot: "breakfast" | "lunch" | "dinner";
  name: string;
  description: string | null;
  is_veg: boolean;
}

interface KitchenMenuModalState {
  kitchen: Kitchen;
  date: string;
  loading: boolean;
  error: string | null;
  items: MenuItem[];
  notes: string | null;
}

export default function KitchensPage() {
  const { showToast } = useToast();
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebouncedValue(search, 250);
  const [vegOnly, setVegOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<Kitchen[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [subscribing, setSubscribing] = useState<string | null>(null);
  const [menuModal, setMenuModal] = useState<KitchenMenuModalState | null>(null);
  const idemKeys = useRef<Map<string, string>>(new Map());

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        area: "Ravet",
        q: debouncedSearch,
        veg: vegOnly ? "true" : "",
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
  }, [debouncedSearch, vegOnly, page]);

  useEffect(() => {
    load();
  }, [load]);

  const openMenu = async (kitchen: Kitchen, date = todayIst()) => {
    setMenuModal({ kitchen, date, loading: true, error: null, items: [], notes: null });
    try {
      const res = await fetch(
        `/api/menus?kitchen_id=${encodeURIComponent(kitchen.id)}&date=${encodeURIComponent(date)}`
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not load menu");
      const first = json.items?.[0];
      setMenuModal({
        kitchen,
        date,
        loading: false,
        error: null,
        items: first?.menu_items ?? [],
        notes: first?.notes ?? null,
      });
    } catch (err) {
      setMenuModal({
        kitchen,
        date,
        loading: false,
        error: err instanceof Error ? err.message : "Failed to load menu",
        items: [],
        notes: null,
      });
    }
  };

  const handleSubscribe = async (kitchen: Kitchen, plan: Plan) => {
    setSubscribing(plan.id);
    const startDate = tomorrowIst();
    const attemptKey = `${kitchen.id}:${plan.id}:${startDate}`;
    let idempotencyKey = idemKeys.current.get(attemptKey);
    if (!idempotencyKey) {
      idempotencyKey =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? `sub_${crypto.randomUUID()}`
          : `sub_${plan.id}_${Date.now()}`;
      idemKeys.current.set(attemptKey, idempotencyKey);
    }

    try {
      const res = await fetch("/api/subscriptions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({
          kitchen_id: kitchen.id,
          plan_id: plan.id,
          start_date: startDate,
          idempotency_key: idempotencyKey,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not start subscription");

      idemKeys.current.delete(attemptKey);

      const order = json.razorpayOrder as { id: string; amount: number; currency: string } | null;
      const razorpayKeyId = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID;
      if (order && razorpayKeyId) {
        const loaded = await loadRazorpayCheckoutScript();
        if (loaded && window.Razorpay) {
          const rzp = new window.Razorpay({
            key: razorpayKeyId,
            amount: order.amount,
            currency: order.currency,
            name: "Tiffin — Ravet",
            description: `${kitchen.name} · ${plan.name}`,
            order_id: order.id,
            theme: { color: "#c2410c" },
            handler: async (resp: RazorpaySuccessResponse) => {
              const verifyRes = await fetch("/api/payments/verify", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(resp),
              });
              const vJson = await verifyRes.json();
              if (verifyRes.ok) {
                showToast(`Payment verified! Invoice ${vJson.invoiceNumber}`, "success");
              } else {
                showToast(vJson.error || "Payment verification failed", "error");
              }
            },
          });
          rzp.open();
          return;
        }
      }

      showToast("Subscription created! Check My Plan for status & payment.", "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Subscription failed", "error");
    } finally {
      setSubscribing(null);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / 12));

  return (
    <div className="space-y-10 sm:space-y-12">
      {/* Hero — CSS gradients and shapes only (CSP: no external images) */}
      <section className="relative isolate overflow-hidden rounded-4xl border border-border/70 bg-surface px-5 py-10 shadow-soft sm:px-10 sm:py-14 lg:px-14 lg:py-16">
        <div
          aria-hidden="true"
          className="absolute inset-0 -z-10 bg-[radial-gradient(120%_90%_at_100%_0%,var(--brand-soft)_0%,transparent_60%),radial-gradient(80%_80%_at_0%_100%,var(--accent-soft)_0%,transparent_55%)]"
        />
        <div
          aria-hidden="true"
          className="absolute -right-16 -top-16 -z-10 h-64 w-64 rounded-full bg-gradient-to-br from-brand-bright/30 to-brand/10 blur-2xl sm:h-80 sm:w-80"
        />
        {/* Decorative thali, CSS shapes only */}
        <div
          aria-hidden="true"
          className="absolute right-10 top-1/2 -z-10 hidden h-80 w-80 -translate-y-1/2 lg:block xl:right-16 xl:h-96 xl:w-96"
        >
          <div className="absolute inset-0 rounded-full bg-gradient-to-br from-surface to-surface-2 shadow-lift ring-1 ring-border" />
          <div className="absolute inset-[10%] rounded-full border-2 border-dashed border-border" />
          <div className="absolute left-[16%] top-[16%] h-[30%] w-[30%] rounded-full bg-gradient-to-br from-[#fbbf24] to-[#f59e0b] shadow-soft ring-4 ring-surface" />
          <div className="absolute right-[14%] top-[20%] h-[26%] w-[26%] rounded-full bg-gradient-to-br from-accent to-[#14532d] shadow-soft ring-4 ring-surface" />
          <div className="absolute bottom-[16%] left-[22%] h-[28%] w-[28%] rounded-full bg-gradient-to-br from-brand-bright to-brand shadow-soft ring-4 ring-surface" />
          <div className="absolute bottom-[20%] right-[18%] h-[24%] w-[34%] rotate-12 rounded-[45%] bg-gradient-to-br from-[#fde3c4] to-[#f4c48d] shadow-soft" />
          <div className="absolute bottom-[26%] right-[22%] h-[24%] w-[34%] -rotate-6 rounded-[45%] bg-gradient-to-br from-[#fdebd3] to-[#f6cf9f] shadow-soft" />
          <div className="absolute left-1/2 top-1/2 h-[16%] w-[16%] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#fff7ed] shadow-soft ring-4 ring-surface" />
        </div>
        <div className="max-w-2xl">
          <span className="chip bg-accent-soft text-accent">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-accent" />
            Mess plans for PG students in Ravet
          </span>
          <h1 className="mt-4 text-4xl font-extrabold tracking-tight text-ink sm:text-5xl lg:text-6xl">
            Ghar jaisa khana, <span className="text-brand">delivered in Ravet</span>
          </h1>
          <p className="mt-4 max-w-xl text-base text-muted sm:text-lg">
            Pick a nearby kitchen, start a weekly or monthly tiffin plan, and skip any day before
            9&nbsp;PM IST for instant credit.
          </p>

          <div className="relative mt-7 max-w-xl">
            <svg
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              className="pointer-events-none absolute left-5 top-1/2 h-5 w-5 -translate-y-1/2 text-muted"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" />
            </svg>
            <input
              type="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search kitchens by name…"
              aria-label="Search kitchens"
              className="min-h-[56px] w-full rounded-2xl border border-border bg-surface pl-14 pr-4 text-base text-ink shadow-lift placeholder:text-muted/80 transition focus:border-brand focus:outline-none focus:ring-4 focus:ring-brand/15"
            />
          </div>

          <ul className="mt-6 flex flex-wrap gap-2 text-sm" aria-label="Why Tiffin">
            <li className="chip bg-surface-2 px-3.5 py-1.5 text-sm text-ink">
              <span aria-hidden="true">🗓️</span> Weekly &amp; monthly plans
            </li>
            <li className="chip bg-surface-2 px-3.5 py-1.5 text-sm text-ink">
              <span aria-hidden="true">⏰</span> Skip by 9 PM, get credit
            </li>
            <li className="chip bg-surface-2 px-3.5 py-1.5 text-sm text-ink">
              <span aria-hidden="true">🔒</span> Secure Razorpay checkout
            </li>
          </ul>
        </div>
      </section>

      <section aria-labelledby="kitchens-heading" className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="kitchens-heading" className="text-2xl font-bold text-ink sm:text-3xl">
              Kitchens near Ravet
            </h2>
            <p className="mt-1 text-sm text-muted sm:text-base">
              {debouncedSearch ? `Results for “${debouncedSearch}”` : "Approved kitchens serving your area"}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex gap-1 rounded-full border border-border bg-surface-2 p-1" role="group" aria-label="Dietary filter">
              <button
                type="button"
                aria-pressed={!vegOnly}
                onClick={() => {
                  setVegOnly(false);
                  setPage(1);
                }}
                className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                  !vegOnly ? "bg-surface text-ink shadow-soft" : "text-muted hover:text-ink"
                }`}
              >
                All
              </button>
              <button
                type="button"
                aria-pressed={vegOnly}
                onClick={() => {
                  setVegOnly(true);
                  setPage(1);
                }}
                className={`rounded-full px-3 py-1 text-xs font-semibold transition ${
                  vegOnly ? "bg-accent text-white shadow-soft" : "text-muted hover:text-ink"
                }`}
              >
                Pure veg
              </button>
            </div>
            {!loading && !error && total > 0 && (
              <span className="chip bg-brand-soft text-sm text-brand">
                {total} {total === 1 ? "kitchen" : "kitchens"}
              </span>
            )}
          </div>
        </div>

      {loading ? (
        <SkeletonList rows={6} />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : items.length === 0 ? (
        <EmptyState
          title="No kitchens found"
          description={
            debouncedSearch || vegOnly
              ? "No approved kitchens match your current search or filter."
              : "No approved kitchens are listed in Ravet yet. Connect Supabase and approve a kitchen in Admin."
          }
        />
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((k) => (
            <article
              key={k.id}
              className="card group flex flex-col overflow-hidden transition duration-300 hover:border-brand/30 hover:shadow-lift motion-safe:hover:-translate-y-1"
            >
              <div className="relative aspect-[16/10] w-full overflow-hidden bg-surface-2">
                {k.image_url ? (
                  <Image
                    src={k.image_url}
                    alt={k.name}
                    fill
                    sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                    className="object-cover transition duration-500 motion-safe:group-hover:scale-105"
                  />
                ) : (
                  <div
                    aria-hidden="true"
                    className="absolute inset-0 grid place-items-center bg-gradient-to-br from-[#f97316] via-[#c2410c] to-[#166534]"
                  >
                    <div className="absolute -left-6 -top-6 h-28 w-28 rounded-full bg-white/15" />
                    <div className="absolute -bottom-10 right-6 h-36 w-36 rounded-full border-[14px] border-white/15" />
                    <span className="relative text-6xl font-extrabold text-white/90 drop-shadow-sm">
                      {k.name.trim().charAt(0).toUpperCase() || "T"}
                    </span>
                  </div>
                )}
                <span
                  className={`chip absolute left-3 top-3 bg-surface/95 shadow-soft ${
                    k.is_veg ? "text-accent" : "text-danger"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`grid h-3.5 w-3.5 place-items-center rounded-[3px] border-[1.5px] ${
                      k.is_veg ? "border-accent" : "border-danger"
                    }`}
                  >
                    <span className={`h-1.5 w-1.5 rounded-full ${k.is_veg ? "bg-accent" : "bg-danger"}`} />
                  </span>
                  {k.is_veg ? "Pure veg" : "Veg & non-veg"}
                </span>
              </div>

              <div className="flex flex-1 flex-col p-5">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-lg font-bold text-ink">{k.name}</h3>
                  <button
                    type="button"
                    onClick={() => openMenu(k)}
                    className="shrink-0 rounded-full border border-border px-2.5 py-1 text-xs font-semibold text-muted hover:border-brand hover:text-brand"
                  >
                    Menu
                  </button>
                </div>
                <p className="mt-1 flex items-start gap-1.5 text-sm text-muted">
                  <svg
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    className="mt-0.5 h-4 w-4 shrink-0"
                  >
                    <path d="M12 21s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12Z" />
                    <circle cx="12" cy="9" r="2.5" />
                  </svg>
                  <span>{k.address}</span>
                </p>
                {k.description && (
                  <p className="mt-3 line-clamp-3 text-sm text-muted">{k.description}</p>
                )}

                <div className="mt-auto space-y-2.5 pt-5">
                  {(k.plans ?? []).map((p) => (
                    <div
                      key={p.id}
                      className="flex items-center justify-between gap-3 rounded-2xl bg-surface-2 p-3 pl-4"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-ink">{p.name}</p>
                        <p className="text-xs text-muted">
                          {p.duration_days} days · {p.meals_per_day} meals/day
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={subscribing === p.id}
                        onClick={() => handleSubscribe(k, p)}
                        aria-label={`Subscribe to ${p.name} at ${k.name} for ${formatInr(p.price_paise)}`}
                        className="btn-primary shrink-0 px-4"
                      >
                        {subscribing === p.id ? "Starting..." : formatInr(p.price_paise)}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}

      {!loading && !error && total > 12 && (
        <nav aria-label="Pagination" className="flex items-center justify-between gap-3 pt-2 text-sm text-muted">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="btn-secondary"
          >
            ← Previous
          </button>
          <span className="font-medium">
            Page {page} of {totalPages}
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="btn-secondary"
          >
            Next →
          </button>
        </nav>
      )}
      </section>

      {menuModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Daily menu for ${menuModal.kitchen.name}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
          onClick={() => setMenuModal(null)}
        >
          <div className="card w-full max-w-md p-6 shadow-lift" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-brand">Daily Menu</p>
                <h2 className="text-xl font-bold text-ink">{menuModal.kitchen.name}</h2>
              </div>
              <button
                type="button"
                aria-label="Close menu preview"
                onClick={() => setMenuModal(null)}
                className="btn-secondary min-h-[36px] px-3"
              >
                ✕
              </button>
            </div>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => openMenu(menuModal.kitchen, todayIst())}
                className={menuModal.date === todayIst() ? "btn-primary min-h-[36px] px-3 text-xs" : "btn-secondary min-h-[36px] px-3 text-xs"}
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => openMenu(menuModal.kitchen, tomorrowIst())}
                className={menuModal.date === tomorrowIst() ? "btn-primary min-h-[36px] px-3 text-xs" : "btn-secondary min-h-[36px] px-3 text-xs"}
              >
                Tomorrow
              </button>
            </div>
            <div className="mt-4 space-y-2">
              {menuModal.loading ? (
                <SkeletonList rows={2} />
              ) : menuModal.error ? (
                <ErrorState message={menuModal.error} onRetry={() => openMenu(menuModal.kitchen, menuModal.date)} />
              ) : menuModal.items.length === 0 ? (
                <EmptyState
                  title="Menu not published yet"
                  description={`No menu posted for ${menuModal.date}. Owners publish by 8:00 PM IST.`}
                />
              ) : (
                menuModal.items.map((it) => (
                  <div key={it.id} className="rounded-2xl border border-border bg-canvas px-4 py-3">
                    <p className="text-xs font-semibold uppercase tracking-wide text-brand">{it.meal_slot}</p>
                    <p className="font-semibold text-ink">{it.name}</p>
                    {it.description && <p className="text-xs text-muted">{it.description}</p>}
                  </div>
                ))
              )}
              {menuModal.notes && (
                <p className="rounded-xl bg-surface-2 px-3 py-2 text-xs text-muted">{menuModal.notes}</p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
