"use client";

import React, { useCallback, useEffect, useState } from "react";
import { EmptyState, ErrorState, SkeletonList } from "@/components/States";
import { useToast } from "@/components/ToastProvider";
import { formatInr } from "@/lib/money";

interface AdminKitchen {
  id: string;
  name: string;
  area: string;
  address: string;
  is_veg: boolean;
  status: string;
}

interface DailyStat {
  kitchen_id: string;
  service_date: string;
  delivered_count: number;
  skipped_count: number;
  scheduled_count: number;
  skipped_credit_paise: number;
}

interface AuditEntry {
  id: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  created_at: string;
}

export default function AdminPage() {
  const { showToast } = useToast();
  const [kitchens, setKitchens] = useState<AdminKitchen[]>([]);
  const [stats, setStats] = useState<DailyStat[]>([]);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/overview");
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Admin access required");
      setKitchens(json.kitchens ?? []);
      setStats(json.dailyStats ?? []);
      setAudit(json.auditLog ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load admin overview");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const setStatus = async (kitchenId: string, status: "approved" | "rejected" | "suspended") => {
    const prev = kitchens;
    setKitchens((cur) => cur.map((k) => (k.id === kitchenId ? { ...k, status } : k)));
    try {
      const res = await fetch("/api/admin/overview", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kitchen_id: kitchenId, status }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Could not update kitchen status");
      showToast(`Kitchen marked ${status}`, "success");
      void load();
    } catch (err) {
      setKitchens(prev);
      showToast(err instanceof Error ? err.message : "Update failed — reverted", "error");
    }
  };

  return (
    <div className="space-y-6">
      <header>
        <p className="text-sm font-semibold uppercase tracking-wider text-brand">Admin</p>
        <h1 className="mt-1 text-3xl font-extrabold text-ink sm:text-4xl">Super Admin</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted sm:text-base">
          Kitchen approvals, materialized daily stats, and tamper-proof audit log (protected by PostgreSQL RLS{" "}
          <code className="rounded bg-surface-2 px-1.5 py-0.5 text-xs">is_super_admin()</code>).
        </p>
      </header>

      {loading ? (
        <SkeletonList rows={3} />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : (
        <>
          <section className="card p-5 sm:p-6">
            <h2 className="text-lg font-bold text-ink">Kitchens ({kitchens.length})</h2>
            {kitchens.length === 0 ? (
              <div className="mt-4">
                <EmptyState title="No kitchens registered" description="Kitchens submitted by owners will appear here for approval." />
              </div>
            ) : (
              <ul className="mt-4 space-y-3">
                {kitchens.map((k) => (
                  <li
                    key={k.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-canvas p-4"
                  >
                    <div>
                      <p className="font-bold text-ink">
                        {k.name} <span className="chip ml-1 bg-surface-2 uppercase text-muted">{k.status}</span>
                      </p>
                      <p className="text-xs text-muted">{k.address}</p>
                    </div>
                    <div className="flex gap-2">
                      {k.status !== "approved" && (
                        <button type="button" onClick={() => setStatus(k.id, "approved")} className="btn-primary min-h-[34px] px-3 text-xs">
                          Approve
                        </button>
                      )}
                      {k.status === "pending" && (
                        <button type="button" onClick={() => setStatus(k.id, "rejected")} className="btn-secondary min-h-[34px] px-3 text-xs">
                          Reject
                        </button>
                      )}
                      {k.status === "approved" && (
                        <button type="button" onClick={() => setStatus(k.id, "suspended")} className="btn-secondary min-h-[34px] px-3 text-xs">
                          Suspend
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <div className="grid gap-6 lg:grid-cols-2">
            <section className="card p-5 sm:p-6">
              <h2 className="text-lg font-bold text-ink">Daily delivery stats</h2>
              {stats.length === 0 ? (
                <p className="mt-2 text-sm text-muted">No refreshed stats yet.</p>
              ) : (
                <ul className="mt-3 divide-y divide-border/70 text-sm">
                  {stats.map((st, idx) => (
                    <li key={`${st.kitchen_id}-${st.service_date}-${idx}`} className="flex items-center justify-between py-2">
                      <span className="text-muted">{st.service_date}</span>
                      <span className="font-semibold text-ink">
                        {st.delivered_count} delivered · {st.skipped_count} skipped ({formatInr(st.skipped_credit_paise)})
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="card p-5 sm:p-6">
              <h2 className="text-lg font-bold text-ink">Audit log (append-only)</h2>
              {audit.length === 0 ? (
                <p className="mt-2 text-sm text-muted">No audit events recorded yet.</p>
              ) : (
                <ul className="mt-3 divide-y divide-border/70 text-xs">
                  {audit.map((a) => (
                    <li key={a.id} className="flex items-center justify-between gap-2 py-2">
                      <span className="font-semibold text-ink">{a.action}</span>
                      <span className="text-muted">{new Date(a.created_at).toLocaleString("en-IN")}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
