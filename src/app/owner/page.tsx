"use client";

import React, { useState } from "react";
import { useToast } from "@/components/ToastProvider";

export default function OwnerPage() {
  const { showToast } = useToast();
  const [kitchenId, setKitchenId] = useState("");
  const [serviceDate, setServiceDate] = useState(() =>
    new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
  );
  const [dishName, setDishName] = useState("");
  const [mealSlot, setMealSlot] = useState<"breakfast" | "lunch" | "dinner">("lunch");
  const [busy, setBusy] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const publish = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFieldErrors({});
    setFormError(null);
    try {
      const res = await fetch("/api/menus", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kitchen_id: kitchenId,
          service_date: serviceDate,
          published: true,
          items: [{ meal_slot: mealSlot, name: dishName, is_veg: true }],
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (json.fieldErrors) setFieldErrors(json.fieldErrors);
        else setFormError(json.error || "Could not publish menu");
        return;
      }
      setDishName("");
      showToast("Menu published and cache invalidated", "success");
    } catch {
      setFormError("Network error while publishing menu");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-lg rounded-2xl border border-border bg-surface p-6 shadow-sm">
      <h1 className="text-xl font-bold text-ink">Kitchen Owner — Publish Daily Menu</h1>
      <p className="mt-1 text-xs text-muted">
        Publish tomorrow&apos;s menu by 8:00 PM IST. Editing automatically invalidates Redis menu caches.
      </p>

      <form onSubmit={publish} className="mt-5 space-y-4" noValidate>
        <div>
          <label htmlFor="kitchen_id" className="block text-xs font-semibold text-ink">
            Kitchen ID (UUID)
          </label>
          <input
            id="kitchen_id"
            value={kitchenId}
            onChange={(e) => setKitchenId(e.target.value)}
            placeholder="00000000-0000-0000-0000-000000000000"
            className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-sm text-ink"
          />
          {fieldErrors.kitchen_id && (
            <p className="mt-1 text-xs text-danger">{fieldErrors.kitchen_id[0]}</p>
          )}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="service_date" className="block text-xs font-semibold text-ink">
              Service date
            </label>
            <input
              id="service_date"
              type="date"
              value={serviceDate}
              onChange={(e) => setServiceDate(e.target.value)}
              className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-sm text-ink"
            />
          </div>
          <div>
            <label htmlFor="meal_slot" className="block text-xs font-semibold text-ink">
              Meal slot
            </label>
            <select
              id="meal_slot"
              value={mealSlot}
              onChange={(e) => setMealSlot(e.target.value as "breakfast" | "lunch" | "dinner")}
              className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-sm text-ink"
            >
              <option value="breakfast">Breakfast</option>
              <option value="lunch">Lunch</option>
              <option value="dinner">Dinner</option>
            </select>
          </div>
        </div>
        <div>
          <label htmlFor="dish_name" className="block text-xs font-semibold text-ink">
            Menu item
          </label>
          <input
            id="dish_name"
            value={dishName}
            onChange={(e) => setDishName(e.target.value)}
            placeholder="Paneer bhurji, 3 chapati, dal tadka, jeera rice"
            className="mt-1 w-full rounded-xl border border-border bg-canvas px-3 py-2 text-sm text-ink"
          />
          {fieldErrors.items && (
            <p className="mt-1 text-xs text-danger">{fieldErrors.items[0]}</p>
          )}
        </div>
        {formError && <p className="text-xs text-danger">{formError}</p>}
        <button
          type="submit"
          disabled={busy}
          className="w-full rounded-full bg-brand py-2.5 text-sm font-semibold text-white hover:bg-brand-hover disabled:opacity-60"
        >
          {busy ? "Publishing..." : "Publish menu"}
        </button>
      </form>
    </div>
  );
}
