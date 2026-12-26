import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";

const REQUIRED_TABLES = [
  "users",
  "kitchens",
  "kitchen_staff",
  "plans",
  "subscriptions",
  "subscription_days",
  "menus",
  "menu_items",
  "deliveries",
  "skips",
  "payments",
  "credits",
  "notifications",
  "audit_log",
];

describe("Row Level Security (RLS) policy coverage", () => {
  const rlsSql = fs.readFileSync(
    path.join(process.cwd(), "supabase/migrations/0002_rls_policies.sql"),
    "utf8"
  );

  it("enables RLS on every required table", () => {
    for (const table of REQUIRED_TABLES) {
      expect(rlsSql).toContain(`alter table ${table} enable row level security;`);
    }
  });

  it("prevents a student from reading another student's subscription", () => {
    // Assert subscriptions_select scopes students strictly to student_id = auth.uid()
    const match = rlsSql.match(/create policy subscriptions_select[\s\S]*?;/);
    expect(match).not.toBeNull();
    const policy = match![0];
    expect(policy).toContain("student_id = auth.uid()");
    expect(policy).not.toContain("using (true)");
  });

  it("restricts audit_log reads strictly to super_admin", () => {
    const match = rlsSql.match(/create policy audit_log_select_admin[\s\S]*?;/);
    expect(match).not.toBeNull();
    expect(match![0]).toContain("is_super_admin()");
  });

  it("prevents users from escalating their own role via self-update", () => {
    const match = rlsSql.match(/create policy users_update_self[\s\S]*?;/);
    expect(match).not.toBeNull();
    expect(match![0]).toContain("role = (select role from users where id = auth.uid())");
  });
});
