-- Migration 0001: Core Tiffin schema
-- Money is stored strictly as integer paise (never float/numeric).
-- Every table includes created_at and updated_at with an automatic trigger.

create extension if not exists pgcrypto;

create type user_role as enum ('student', 'kitchen_owner', 'delivery_staff', 'super_admin');
create type kitchen_status as enum ('pending', 'approved', 'rejected', 'suspended');
create type plan_interval as enum ('weekly', 'monthly');
create type subscription_status as enum ('pending_payment', 'active', 'paused', 'expired', 'cancelled');
create type day_status as enum ('scheduled', 'skipped', 'delivered', 'missed');
create type payment_status as enum ('created', 'captured', 'failed', 'refunded');
create type notification_kind as enum ('subscription_expiring', 'menu_unpublished', 'payment_failed', 'delivery_update', 'system');

create or replace function set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 1. users
create table users (
  id uuid primary key references auth.users(id) on delete cascade,
  phone text not null unique,
  full_name text,
  role user_role not null default 'student',
  pg_name text,
  address_line text,
  area text not null default 'Ravet',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index idx_users_role on users(role);
create index idx_users_area on users(area);

-- 2. kitchens
create table kitchens (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references users(id) on delete restrict,
  name text not null,
  description text,
  area text not null default 'Ravet',
  address text not null,
  is_veg boolean not null default true,
  image_url text,
  status kitchen_status not null default 'pending',
  menu_publish_cutoff_hour int not null default 20 check (menu_publish_cutoff_hour between 0 and 23),
  skip_cutoff_hour int not null default 21 check (skip_cutoff_hour between 0 and 23),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index idx_kitchens_owner_id on kitchens(owner_id);
create index idx_kitchens_status_area on kitchens(status, area);
create index idx_kitchens_created_at on kitchens(created_at desc);

-- Staff assignment helper so delivery staff RLS scopes strictly to their kitchen
create table kitchen_staff (
  id uuid primary key default gen_random_uuid(),
  kitchen_id uuid not null references kitchens(id) on delete cascade,
  user_id uuid not null references users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (kitchen_id, user_id)
);
create index idx_kitchen_staff_kitchen_id on kitchen_staff(kitchen_id);
create index idx_kitchen_staff_user_id on kitchen_staff(user_id);

-- 3. plans
create table plans (
  id uuid primary key default gen_random_uuid(),
  kitchen_id uuid not null references kitchens(id) on delete cascade,
  name text not null,
  interval plan_interval not null,
  duration_days int not null check (duration_days in (7, 30)),
  meals_per_day int not null default 2 check (meals_per_day between 1 and 3),
  price_paise bigint not null check (price_paise > 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index idx_plans_kitchen_id on plans(kitchen_id);
create index idx_plans_active on plans(active);

-- 4. subscriptions
create table subscriptions (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references users(id) on delete restrict,
  kitchen_id uuid not null references kitchens(id) on delete restrict,
  plan_id uuid not null references plans(id) on delete restrict,
  start_date date not null,
  end_date date not null,
  status subscription_status not null default 'pending_payment',
  amount_paise bigint not null check (amount_paise >= 0),
  idempotency_key text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date >= start_date)
);
create index idx_subscriptions_student_id on subscriptions(student_id);
create index idx_subscriptions_kitchen_id on subscriptions(kitchen_id);
create index idx_subscriptions_plan_id on subscriptions(plan_id);
create index idx_subscriptions_status_end on subscriptions(status, end_date);

-- 5. subscription_days
create table subscription_days (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references subscriptions(id) on delete cascade,
  service_date date not null,
  status day_status not null default 'scheduled',
  per_day_value_paise bigint not null check (per_day_value_paise >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (subscription_id, service_date)
);
create index idx_subscription_days_subscription_id on subscription_days(subscription_id);
create index idx_subscription_days_service_date on subscription_days(service_date);
create index idx_subscription_days_status on subscription_days(status);

-- 6. menus
create table menus (
  id uuid primary key default gen_random_uuid(),
  kitchen_id uuid not null references kitchens(id) on delete cascade,
  service_date date not null,
  published boolean not null default false,
  published_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (kitchen_id, service_date)
);
create index idx_menus_kitchen_id on menus(kitchen_id);
create index idx_menus_service_date on menus(service_date desc);
create index idx_menus_published on menus(published);

-- 7. menu_items
create table menu_items (
  id uuid primary key default gen_random_uuid(),
  menu_id uuid not null references menus(id) on delete cascade,
  meal_slot text not null check (meal_slot in ('breakfast', 'lunch', 'dinner')),
  name text not null,
  description text,
  is_veg boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index idx_menu_items_menu_id on menu_items(menu_id);
create index idx_menu_items_slot on menu_items(meal_slot);

-- 8. deliveries
create table deliveries (
  id uuid primary key default gen_random_uuid(),
  subscription_day_id uuid not null references subscription_days(id) on delete cascade,
  kitchen_id uuid not null references kitchens(id) on delete restrict,
  student_id uuid not null references users(id) on delete restrict,
  marked_by uuid references users(id) on delete set null,
  service_date date not null,
  delivered boolean not null default false,
  delivered_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (subscription_day_id)
);
create index idx_deliveries_subscription_day_id on deliveries(subscription_day_id);
create index idx_deliveries_kitchen_date on deliveries(kitchen_id, service_date);
create index idx_deliveries_student_id on deliveries(student_id);
create index idx_deliveries_marked_by on deliveries(marked_by);

-- 9. skips
create table skips (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references subscriptions(id) on delete cascade,
  subscription_day_id uuid not null unique references subscription_days(id) on delete cascade,
  student_id uuid not null references users(id) on delete restrict,
  service_date date not null,
  reason text,
  credited_paise bigint not null check (credited_paise >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index idx_skips_subscription_id on skips(subscription_id);
create index idx_skips_student_id on skips(student_id);
create index idx_skips_service_date on skips(service_date);

-- 10. payments
create table payments (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references subscriptions(id) on delete restrict,
  student_id uuid not null references users(id) on delete restrict,
  razorpay_order_id text unique,
  razorpay_payment_id text unique,
  amount_paise bigint not null check (amount_paise > 0),
  currency text not null default 'INR',
  status payment_status not null default 'created',
  idempotency_key text not null unique,
  invoice_number text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index idx_payments_subscription_id on payments(subscription_id);
create index idx_payments_student_id on payments(student_id);
create index idx_payments_status on payments(status);
create index idx_payments_created_at on payments(created_at desc);

-- 11. credits
create table credits (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references users(id) on delete restrict,
  skip_id uuid references skips(id) on delete set null,
  amount_paise bigint not null, -- positive = earned credit, negative = applied to invoice
  description text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index idx_credits_student_id on credits(student_id);
create index idx_credits_skip_id on credits(skip_id);
create index idx_credits_created_at on credits(created_at desc);

-- 12. notifications
create table notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  kind notification_kind not null,
  title text not null,
  body text not null,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index idx_notifications_user_id on notifications(user_id);
create index idx_notifications_created_at on notifications(created_at desc);

-- 13. audit_log
create table audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references users(id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index idx_audit_log_actor_id on audit_log(actor_id);
create index idx_audit_log_entity on audit_log(entity_type, entity_id);
create index idx_audit_log_created_at on audit_log(created_at desc);

-- Attach updated_at triggers to every table
do $$
declare t text;
begin
  foreach t in array array[
    'users','kitchens','kitchen_staff','plans','subscriptions','subscription_days',
    'menus','menu_items','deliveries','skips','payments','credits',
    'notifications','audit_log'
  ] loop
    execute format(
      'create trigger trg_%I_updated_at before update on %I for each row execute function set_updated_at();',
      t, t
    );
  end loop;
end $$;
