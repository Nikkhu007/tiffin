-- Migration 0008: manual UPI payments (student claims, owner confirms).
--
-- Razorpay stays the automated path. This adds the offline path used when the
-- gateway is not configured: the student scans the kitchen's UPI QR, pays, and
-- taps "I have paid". The subscription stays pending_payment until the kitchen
-- owner (or a super admin) confirms the money actually arrived. A student can
-- never confirm their own payment.

create table if not exists payment_claims (
  id uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references subscriptions(id) on delete cascade,
  kitchen_id uuid not null references kitchens(id) on delete cascade,
  student_id uuid not null references users(id) on delete cascade,
  amount_paise int not null check (amount_paise > 0),
  method text not null default 'upi' check (method in ('upi')),
  status text not null default 'pending' check (status in ('pending', 'confirmed', 'rejected')),
  note text,
  claimed_at timestamptz not null default now(),
  confirmed_at timestamptz,
  confirmed_by uuid references users(id) on delete set null
);

create index if not exists idx_payment_claims_kitchen_status on payment_claims(kitchen_id, status, claimed_at desc);
create index if not exists idx_payment_claims_student on payment_claims(student_id, claimed_at desc);
create index if not exists idx_payment_claims_subscription on payment_claims(subscription_id);

-- At most one open claim per subscription.
create unique index if not exists uniq_payment_claims_open
  on payment_claims(subscription_id)
  where status = 'pending';

alter table payment_claims enable row level security;

-- Students read their own claims.
create policy payment_claims_student_read on payment_claims
  for select using (student_id = auth.uid());

-- Kitchen owners read claims for their kitchens; super admins read everything.
create policy payment_claims_owner_read on payment_claims
  for select using (
    is_super_admin()
    or exists (select 1 from kitchens k where k.id = payment_claims.kitchen_id and k.owner_id = auth.uid())
  );

-- No direct client writes: claims are created and confirmed only through the
-- security-definer functions below, so a student cannot flip their own status.
revoke insert, update, delete on payment_claims from anon, authenticated;

-- Student marks "I have paid" for their own pending subscription.
create or replace function claim_upi_payment(p_subscription_id uuid, p_note text default null)
returns payment_claims
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sub subscriptions;
  v_claim payment_claims;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_sub from subscriptions where id = p_subscription_id;
  if not found then
    raise exception 'Subscription not found' using errcode = 'P0002';
  end if;
  if v_sub.student_id <> auth.uid() then
    raise exception 'Not your subscription' using errcode = '42501';
  end if;
  if v_sub.status = 'active' then
    raise exception 'Subscription is already active' using errcode = '22023';
  end if;

  select * into v_claim
  from payment_claims
  where subscription_id = p_subscription_id and status = 'pending';

  if found then
    return v_claim;
  end if;

  insert into payment_claims (subscription_id, kitchen_id, student_id, amount_paise, note)
  values (p_subscription_id, v_sub.kitchen_id, v_sub.student_id, v_sub.amount_paise, p_note)
  returning * into v_claim;

  -- Claiming never activates anything; it only records that money was sent.
  update subscriptions set status = 'pending_payment' where id = p_subscription_id and status <> 'pending_payment';

  insert into audit_log (actor_id, action, entity_type, entity_id, metadata)
  values (auth.uid(), 'payment.upi_claimed', 'payment_claim', v_claim.id,
          jsonb_build_object('subscription_id', p_subscription_id, 'amount_paise', v_sub.amount_paise));

  return v_claim;
end;
$$;

-- Owner (or super admin) confirms the money arrived and activates the subscription.
create or replace function confirm_payment_claim(p_claim_id uuid)
returns payment_claims
language plpgsql
security definer
set search_path = public
as $$
declare
  v_claim payment_claims;
  v_owner uuid;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_claim from payment_claims where id = p_claim_id for update;
  if not found then
    raise exception 'Payment claim not found' using errcode = 'P0002';
  end if;

  select owner_id into v_owner from kitchens where id = v_claim.kitchen_id;

  if not (is_super_admin() or v_owner = auth.uid()) then
    raise exception 'Only the kitchen owner or a super admin can confirm this payment' using errcode = '42501';
  end if;

  if v_claim.status = 'confirmed' then
    return v_claim;
  end if;

  update payment_claims
     set status = 'confirmed', confirmed_at = now(), confirmed_by = auth.uid()
   where id = p_claim_id
  returning * into v_claim;

  update subscriptions set status = 'active' where id = v_claim.subscription_id;

  insert into audit_log (actor_id, action, entity_type, entity_id, metadata)
  values (auth.uid(), 'payment.upi_confirmed', 'payment_claim', v_claim.id,
          jsonb_build_object('subscription_id', v_claim.subscription_id, 'amount_paise', v_claim.amount_paise));

  return v_claim;
end;
$$;

revoke all on function claim_upi_payment(uuid, text) from public;
revoke all on function confirm_payment_claim(uuid) from public;
grant execute on function claim_upi_payment(uuid, text) to authenticated;
grant execute on function confirm_payment_claim(uuid) to authenticated;
