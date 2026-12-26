import React from "react";
import { EmptyState } from "@/components/States";

export default function AdminPage() {
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-bold text-ink">Super Admin</h1>
      <p className="text-sm text-muted">
        Kitchen approvals, platform-wide subscriptions, and audit log (protected by PostgreSQL RLS `is_super_admin()`).
      </p>
      <EmptyState
        title="Connect Supabase to load pending kitchens"
        description="Once NEXT_PUBLIC_SUPABASE_URL and auth are configured, only users with role = 'super_admin' can approve kitchens and inspect audit_log."
      />
    </div>
  );
}
