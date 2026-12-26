-- Migration 0007: Sync auth.users -> public.users (supporting both email and phone OTP),
-- atomic skip RPC, extra composite indexes, and hardened materialized-view access.

-- 1. Allow email-only sign-ups (phone can be null; unique still applies to non-null phones)
alter table public.users alter column phone drop not null;
alter table public.users add column if not exists email text unique;

-- Auto-create a public.users profile row whenever a user signs up via Supabase Auth
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.users (id, phone, email, full_name, role)
  values (
    new.id,
    nullif(new.phone, ''),
    nullif(new.email, ''),
    coalesce(new.raw_user_meta_data ->> 'full_name', null),
    'student'
  )
  on conflict (id) do update set
    phone = coalesce(excluded.phone, public.users.phone),
    email = coalesce(excluded.email, public.users.email);
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- Backfill any pre-existing auth.users rows missing from public.users
insert into public.users (id, phone, email, role)
select au.id, nullif(au.phone, ''), nullif(au.email, ''), 'student'
from auth.users au
where not exists (select 1 from public.users pu where pu.id = au.id)
on conflict (id) do nothing;

-- 2. Atomic skip function (runs as security invoker so RLS remains enforced)
-- Prevents partial writes or double credits under concurrent skip clicks.
create or replace function public.skip_subscription_day(
  p_day_id uuid,
  p_reason text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_day record;
  v_cutoff_hour int;
  v_cutoff_utc timestamptz;
  v_skip_id uuid;
begin
  select sd.id, sd.subscription_id, sd.service_date, sd.status, sd.per_day_value_paise,
         s.student_id, s.status as sub_status, k.skip_cutoff_hour
    into v_day
  from public.subscription_days sd
  join public.subscriptions s on s.id = sd.subscription_id
  join public.kitchens k on k.id = s.kitchen_id
  where sd.id = p_day_id
  for update of sd;

  if not found then
    raise exception 'DAY_NOT_FOUND';
  end if;
  if v_day.student_id <> auth.uid() then
    raise exception 'FORBIDDEN';
  end if;
  if v_day.sub_status not in ('active', 'pending_payment') then
    raise exception 'SUBSCRIPTION_NOT_ACTIVE';
  end if;
  if v_day.status = 'skipped' then
    raise exception 'ALREADY_SKIPPED';
  end if;
  if v_day.status = 'delivered' then
    raise exception 'ALREADY_DELIVERED';
  end if;

  v_cutoff_hour := coalesce(v_day.skip_cutoff_hour, 21);
  -- Cutoff is (service_date - 1) at v_cutoff_hour:00 Asia/Kolkata (IST)
  v_cutoff_utc := ((v_day.service_date - 1)::timestamp + make_interval(hours => v_cutoff_hour))
                  at time zone 'Asia/Kolkata';

  if now() >= v_cutoff_utc then
    raise exception 'CUTOFF_PASSED';
  end if;

  update public.subscription_days
     set status = 'skipped'
   where id = v_day.id and status = 'scheduled';

  if not found then
    raise exception 'ALREADY_SKIPPED';
  end if;

  insert into public.skips (
    subscription_id, subscription_day_id, student_id, service_date, reason, credited_paise
  ) values (
    v_day.subscription_id, v_day.id, auth.uid(), v_day.service_date, p_reason, v_day.per_day_value_paise
  )
  returning id into v_skip_id;

  insert into public.credits (student_id, skip_id, amount_paise, description)
  values (
    auth.uid(), v_skip_id, v_day.per_day_value_paise,
    'Skipped tiffin on ' || v_day.service_date::text
  );

  return jsonb_build_object(
    'skip_id', v_skip_id,
    'service_date', v_day.service_date,
    'credited_paise', v_day.per_day_value_paise
  );
end;
$$;

grant execute on function public.skip_subscription_day(uuid, text) to authenticated;

-- 3. Extra composite indexes for invoices, notifications, and skips
create index if not exists idx_payments_student_created
  on public.payments (student_id, created_at desc);
create index if not exists idx_notifications_user_unread
  on public.notifications (user_id, created_at desc)
  where read_at is null;
create index if not exists idx_kitchens_veg_status
  on public.kitchens (status, is_veg, area);

-- 4. Lock down materialized view from anonymous direct reads
revoke all on public.kitchen_daily_stats from anon;
revoke all on public.kitchen_daily_stats from authenticated;

-- 5. Safe concurrent refresh helper (called by super admin or cron via service role)
create or replace function public.refresh_kitchen_daily_stats()
returns void
language sql
security definer
set search_path = public
as $$
  refresh materialized view concurrently public.kitchen_daily_stats;
$$;

revoke all on function public.refresh_kitchen_daily_stats() from public, anon, authenticated;
