"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useToast } from "@/components/ToastProvider";
import { FLAGS } from "@/lib/flags";
import { tomorrowIst, formatReadableDate } from "@/lib/date";
import { formatInr } from "@/lib/money";
import { convertImageToWebp } from "@/lib/webp";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

const DRAFT_KEY = "tiffin-menu-draft";

interface OwnerPlan {
  id: string;
  name: string;
  interval: "weekly" | "monthly";
  duration_days: number;
  meals_per_day: number;
  price_paise: number;
}

interface OwnerKitchen {
  id: string;
  name: string;
  area: string;
  status: string;
  plans?: OwnerPlan[];
}

export default function OwnerPage() {
  const { showToast } = useToast();
  const [kitchens, setKitchens] = useState<OwnerKitchen[]>([]);
  const [kitchenId, setKitchenId] = useState("");
  const [serviceDate, setServiceDate] = useState(() => tomorrowIst());
  const [dishName, setDishName] = useState("");
  const [mealSlot, setMealSlot] = useState<"breakfast" | "lunch" | "dinner">("lunch");
  const [extraItems, setExtraItems] = useState<
    Array<{ meal_slot: "breakfast" | "lunch" | "dinner"; name: string }>
  >([]);
  const [busy, setBusy] = useState(false);
  const [draftRestored, setDraftRestored] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [formError, setFormError] = useState<string | null>(null);

  // Register kitchen collapsible state
  const [showKitchenForm, setShowKitchenForm] = useState(false);
  const [kName, setKName] = useState("");
  const [kAddress, setKAddress] = useState("");
  const [kDesc, setKDesc] = useState("");
  const [kVeg, setKVeg] = useState(true);
  const [kImageUrl, setKImageUrl] = useState("");
  const [uploadingImg, setUploadingImg] = useState(false);

  // Add plan collapsible state
  const [showPlanForm, setShowPlanForm] = useState(false);
  const [pName, setPName] = useState("");
  const [pInterval, setPInterval] = useState<"weekly" | "monthly">("weekly");
  const [pMeals, setPMeals] = useState(2);
  const [pRupees, setPRupees] = useState("700");

  const loadKitchens = useCallback(async () => {
    try {
      const res = await fetch("/api/owner/kitchens");
      if (!res.ok) return;
      const json = await res.json();
      const list = (json.items ?? []) as OwnerKitchen[];
      setKitchens(list);
      if (list.length > 0 && !kitchenId) {
        setKitchenId(list[0].id);
      }
    } catch {
      // Unauthenticated or unconfigured — keep manual input available
    }
  }, [kitchenId]);

  useEffect(() => {
    void loadKitchens();
  }, [loadKitchens]);

  useEffect(() => {
    if (!FLAGS.DRAFT_AUTOSAVE) return;
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return;
      const d = JSON.parse(raw) as {
        kitchenId?: string;
        serviceDate?: string;
        dishName?: string;
        mealSlot?: "breakfast" | "lunch" | "dinner";
      };
      if (d.kitchenId) setKitchenId(d.kitchenId);
      if (d.serviceDate) setServiceDate(d.serviceDate);
      if (d.dishName) setDishName(d.dishName);
      if (d.mealSlot) setMealSlot(d.mealSlot);
      if (d.dishName) setDraftRestored(true);
    } catch {
      // ignore corrupted draft
    }
  }, []);

  useEffect(() => {
    if (!FLAGS.DRAFT_AUTOSAVE) return;
    if (!dishName) return;
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ kitchenId, serviceDate, dishName, mealSlot }));
    } catch {
      // ignore storage errors
    }
  }, [kitchenId, serviceDate, dishName, mealSlot]);

  const clearDraft = () => {
    setDishName("");
    setDraftRestored(false);
    try {
      localStorage.removeItem(DRAFT_KEY);
    } catch {
      // ignore
    }
    showToast("Draft cleared");
  };

  const handleImageUpload = async (file: File) => {
    setUploadingImg(true);
    try {
      const webpBlob = await convertImageToWebp(file);
      const sb = createSupabaseBrowserClient();
      const path = `kitchens/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.webp`;
      const { error } = await sb.storage
        .from("kitchen-images")
        .upload(path, webpBlob, { contentType: "image/webp", upsert: false });
      if (error) throw error;
      const { data } = sb.storage.from("kitchen-images").getPublicUrl(path);
      setKImageUrl(data.publicUrl);
      showToast(`Uploaded WebP image (${Math.round(webpBlob.size / 1024)} KB)`, "success");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Image upload failed", "error");
    } finally {
      setUploadingImg(false);
    }
  };

  const createKitchen = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await fetch("/api/kitchens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: kName,
          area: "Ravet",
          address: kAddress,
          description: kDesc || undefined,
          is_veg: kVeg,
          image_url: kImageUrl || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not create kitchen");
      setKitchenId(json.id);
      setKName("");
      setKAddress("");
      setKDesc("");
      setKImageUrl("");
      setShowKitchenForm(false);
      showToast("Kitchen submitted for admin approval", "success");
      void loadKitchens();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Kitchen creation failed", "error");
    } finally {
      setBusy(false);
    }
  };

  const createPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    const rupeesNum = Number(pRupees);
    if (!Number.isFinite(rupeesNum) || rupeesNum <= 0) {
      showToast("Enter a valid price in INR", "error");
      return;
    }
    setBusy(true);
    try {
      const res = await fetch("/api/owner/kitchens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kitchen_id: kitchenId,
          name: pName,
          interval: pInterval,
          duration_days: pInterval === "weekly" ? 7 : 30,
          meals_per_day: pMeals,
          price_paise: Math.round(rupeesNum * 100),
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not create plan");
      setPName("");
      setShowPlanForm(false);
      showToast(`Plan added (${formatInr(json.price_paise)})`, "success");
      void loadKitchens();
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Plan creation failed", "error");
    } finally {
      setBusy(false);
    }
  };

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
          items: [
            { meal_slot: mealSlot, name: dishName, is_veg: true },
            ...extraItems
              .filter((item) => item.name.trim().length > 0)
              .map((item) => ({ meal_slot: item.meal_slot, name: item.name.trim(), is_veg: true })),
          ],
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (json.fieldErrors) setFieldErrors(json.fieldErrors);
        else setFormError(json.error || "Could not publish menu");
        return;
      }
      setDishName("");
      setExtraItems([]);
      setDraftRestored(false);
      try {
        localStorage.removeItem(DRAFT_KEY);
      } catch {
        // ignore
      }
      showToast("Menu published and cache invalidated", "success");
    } catch {
      setFormError("Network error while publishing menu");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm font-semibold uppercase tracking-wider text-brand">Kitchen owner</p>
          <h1 className="mt-1 text-3xl font-extrabold text-ink sm:text-4xl">Publish daily menu</h1>
          <p className="mt-2 text-sm text-muted sm:text-base">
            Publish tomorrow&apos;s menu by 8:00 PM IST. Editing invalidates Redis caches instantly.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setShowKitchenForm((v) => !v)}
            className="btn-secondary min-h-[38px] px-3 text-xs"
          >
            {showKitchenForm ? "Close" : "+ Kitchen"}
          </button>
          <button
            type="button"
            onClick={() => setShowPlanForm((v) => !v)}
            className="btn-secondary min-h-[38px] px-3 text-xs"
          >
            {showPlanForm ? "Close" : "+ Plan"}
          </button>
        </div>
      </header>

      {showKitchenForm && (
        <form onSubmit={createKitchen} className="card space-y-4 p-5 sm:p-6">
          <h2 className="text-lg font-bold text-ink">Register a kitchen</h2>
          <input value={kName} onChange={(e) => setKName(e.target.value)} placeholder="Kitchen name" className="field" required />
          <input value={kAddress} onChange={(e) => setKAddress(e.target.value)} placeholder="Full address in Ravet" className="field" required />
          <input value={kDesc} onChange={(e) => setKDesc(e.target.value)} placeholder="Short description (optional)" className="field" />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-sm font-medium text-ink">
              <input type="checkbox" checked={kVeg} onChange={(e) => setKVeg(e.target.checked)} />
              Pure veg kitchen
            </label>
            <label className="btn-secondary min-h-[38px] cursor-pointer px-3 text-xs">
              {uploadingImg ? "Converting to WebP…" : "Upload photo (WebP)"}
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleImageUpload(f);
                }}
              />
            </label>
          </div>
          {kImageUrl && <p className="text-xs text-accent">WebP image ready: {kImageUrl.split("/").pop()}</p>}
          <button type="submit" disabled={busy || uploadingImg} className="btn-primary w-full">
            Submit kitchen for approval
          </button>
        </form>
      )}

      {showPlanForm && (
        <form onSubmit={createPlan} className="card space-y-4 p-5 sm:p-6">
          <h2 className="text-lg font-bold text-ink">Add meal plan</h2>
          <input value={pName} onChange={(e) => setPName(e.target.value)} placeholder="Plan name (e.g. Monthly Lunch + Dinner)" className="field" required />
          <div className="grid gap-3 sm:grid-cols-3">
            <select value={pInterval} onChange={(e) => setPInterval(e.target.value as "weekly" | "monthly")} className="field">
              <option value="weekly">Weekly (7 days)</option>
              <option value="monthly">Monthly (30 days)</option>
            </select>
            <input type="number" min={1} max={3} value={pMeals} onChange={(e) => setPMeals(Number(e.target.value))} placeholder="Meals/day" className="field" />
            <input type="number" min={1} step="1" value={pRupees} onChange={(e) => setPRupees(e.target.value)} placeholder="Price (INR)" className="field" required />
          </div>
          <button type="submit" disabled={busy || !kitchenId} className="btn-primary w-full">
            Save plan
          </button>
        </form>
      )}

      <div className="card p-5 sm:p-8">
        {draftRestored && (
          <div className="mb-4 flex items-center justify-between rounded-xl border border-border bg-surface-2 px-3.5 py-2 text-xs text-muted">
            <span>Restored your unsaved menu draft.</span>
            <button type="button" onClick={clearDraft} className="font-semibold text-ink hover:underline">
              Discard
            </button>
          </div>
        )}

        <form onSubmit={publish} className="space-y-5" noValidate>
          <div>
            <label htmlFor="kitchen_id" className="field-label">
              Kitchen
            </label>
            {kitchens.length > 0 ? (
              <select
                id="kitchen_id"
                value={kitchenId}
                onChange={(e) => setKitchenId(e.target.value)}
                className="field"
              >
                {kitchens.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.name} ({k.status})
                  </option>
                ))}
              </select>
            ) : (
              <p className="rounded-xl border border-dashed border-border bg-surface-2 px-3.5 py-3 text-sm text-muted">
                No kitchen on this account yet. Use + Kitchen above to register one, then publish its menu here.
              </p>
            )}
            {fieldErrors.kitchen_id && (
              <p role="alert" className="mt-1.5 text-sm font-medium text-danger">{fieldErrors.kitchen_id[0]}</p>
            )}
          </div>
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <label htmlFor="service_date" className="field-label">
                Service date (IST)
              </label>
              <input
                id="service_date"
                type="date"
                value={serviceDate}
                onChange={(e) => setServiceDate(e.target.value)}
                className="field"
              />
              <p className="mt-1.5 text-xs text-muted">{formatReadableDate(serviceDate)}</p>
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
          <div className="space-y-3">
            <p className="field-label mb-0">Menu items</p>
            <div className="grid gap-2 sm:grid-cols-[8.5rem_1fr] sm:items-center">
              <select
                aria-label="Meal slot for the first item"
                value={mealSlot}
                onChange={(e) => setMealSlot(e.target.value as "breakfast" | "lunch" | "dinner")}
                className="field"
              >
                <option value="breakfast">Breakfast</option>
                <option value="lunch">Lunch</option>
                <option value="dinner">Dinner</option>
              </select>
              <input
                id="dish_name"
                aria-label="Menu item"
                value={dishName}
                onChange={(e) => setDishName(e.target.value)}
                placeholder="Paneer bhurji, 3 chapati, dal tadka, jeera rice"
                className="field"
              />
            </div>
            {extraItems.map((item, index) => (
              <div key={index} className="grid gap-2 sm:grid-cols-[8.5rem_1fr_auto] sm:items-center">
                <select
                  aria-label={`Meal slot for item ${index + 2}`}
                  value={item.meal_slot}
                  onChange={(e) =>
                    setExtraItems((rows) =>
                      rows.map((row, i) =>
                        i === index
                          ? { ...row, meal_slot: e.target.value as "breakfast" | "lunch" | "dinner" }
                          : row
                      )
                    )
                  }
                  className="field"
                >
                  <option value="breakfast">Breakfast</option>
                  <option value="lunch">Lunch</option>
                  <option value="dinner">Dinner</option>
                </select>
                <input
                  aria-label={`Menu item ${index + 2}`}
                  value={item.name}
                  onChange={(e) =>
                    setExtraItems((rows) =>
                      rows.map((row, i) => (i === index ? { ...row, name: e.target.value } : row))
                    )
                  }
                  placeholder="Another dish"
                  className="field"
                />
                <button
                  type="button"
                  onClick={() => setExtraItems((rows) => rows.filter((_, i) => i !== index))}
                  className="btn-secondary min-h-[44px] px-3 text-xs"
                  aria-label={`Remove item ${index + 2}`}
                >
                  Remove
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() => setExtraItems((rows) => [...rows, { meal_slot: "lunch", name: "" }])}
              className="btn-secondary min-h-[40px] px-3 text-xs"
            >
              + Add another item
            </button>
            {fieldErrors.items && (
              <p role="alert" className="text-sm font-medium text-danger">{fieldErrors.items[0]}</p>
            )}
          </div>
          {formError && (
            <p role="alert" className="rounded-2xl bg-danger/10 px-4 py-3 text-sm font-medium text-danger">
              {formError}
            </p>
          )}
          <button
            type="submit"
            disabled={busy || !kitchenId}
            className="btn-primary min-h-[48px] w-full text-base"
          >
            {busy ? "Publishing..." : "Publish menu"}
          </button>
        </form>
      </div>
    </div>
  );
}
