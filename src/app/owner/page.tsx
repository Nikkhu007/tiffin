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
    <div className="mx-auto max-w-2xl space-y-6">
      <header>
        <p className="text-sm font-semibold uppercase tracking-wider text-brand">Kitchen owner</p>
        <h1 className="mt-1 text-3xl font-extrabold text-ink sm:text-4xl">Publish daily menu</h1>
        <p className="mt-2 text-sm text-muted sm:text-base">
          Publish tomorrow&apos;s menu by 8:00 PM IST. Editing automatically invalidates Redis menu caches.
        </p>
      </header>
      <div className="card p-5 sm:p-8">

      <form onSubmit={publish} className="space-y-5" noValidate>
        <div>
          <label htmlFor="kitchen_id" className="field-label">
            Kitchen ID (UUID)
          </label>
          <input
            id="kitchen_id"
            value={kitchenId}
            onChange={(e) => setKitchenId(e.target.value)}
            placeholder="00000000-0000-0000-0000-000000000000"
            className="field"
          />
          {fieldErrors.kitchen_id && (
            <p role="alert" className="mt-1.5 text-sm font-medium text-danger">{fieldErrors.kitchen_id[0]}</p>
          )}
        </div>
        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label htmlFor="service_date" className="field-label">
              Service date
            </label>
            <input
              id="service_date"
              type="date"
              value={serviceDate}
              onChange={(e) => setServiceDate(e.target.value)}
              className="field"
            />
          </div>
          <div>
            <label htmlFor="meal_slot" className="field-label">
              Meal slot
            </label>
            <select
              id="meal_slot"
              value={mealSlot}
              onChange={(e) => setMealSlot(e.target.value as "breakfast" | "lunch" | "dinner")}
              className="field"
            >
              <option value="breakfast">Breakfast</option>
              <option value="lunch">Lunch</option>
              <option value="dinner">Dinner</option>
            </select>
          </div>
        </div>
        <div>
          <label htmlFor="dish_name" className="field-label">
            Menu item
          </label>
          <input
            id="dish_name"
            value={dishName}
            onChange={(e) => setDishName(e.target.value)}
            placeholder="Paneer bhurji, 3 chapati, dal tadka, jeera rice"
            className="field"
          />
          {fieldErrors.items && (
            <p role="alert" className="mt-1.5 text-sm font-medium text-danger">{fieldErrors.items[0]}</p>
          )}
        </div>
        {formError && (
          <p role="alert" className="rounded-2xl bg-danger/10 px-4 py-3 text-sm font-medium text-danger">
            {formError}
          </p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="btn-primary min-h-[48px] w-full text-base"
        >
          {busy ? "Publishing..." : "Publish menu"}
        </button>
      </form>
      </div>
    </div>
  );
}
