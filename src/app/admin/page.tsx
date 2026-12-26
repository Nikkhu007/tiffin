import React from "react";
import { EmptyState } from "@/components/States";

export default function AdminPage() {
  return (
    <div className="space-y-6">
      <header>
        <p className="text-sm font-semibold uppercase tracking-wider text-brand">Admin</p>
        <h1 className="mt-1 text-3xl font-extrabold text-ink sm:text-4xl">Super Admin</h1>
        <p className="mt-2 max-w-2xl text-sm text-muted sm:text-base">
        Kitchen approvals, platform-wide subscriptions, and audit log (protected by PostgreSQL RLS `is_super_admin()`).
        </p>
      </header>
      <EmptyState
        title="Connect Supabase to load pending kitchens"
        description="Once NEXT_PUBLIC_SUPABASE_URL and auth are configured, only users with role = 'super_admin' can approve kitchens and inspect audit_log."
      />
    </div>
  );
}
