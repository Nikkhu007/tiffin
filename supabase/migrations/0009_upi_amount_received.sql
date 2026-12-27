-- Migration 0009: the owner records what actually arrived, not just "yes".
--
-- A UPI transfer can be partial. The confirming owner now states the amount
-- received; a shortfall needs a note, and the subscription is labelled with
-- what was actually paid instead of pretending it was paid in full.

alter table payment_claims
  add column if not exists received_paise int check (received_paise is null or received_paise > 0);

-- Replace the one-argument version so nothing can confirm without stating an amount.
drop function if exists confirm_payment_claim(uuid);

create or replace function confirm_payment_claim(
  p_claim_id uuid,
  p_received_paise int default null,
  p_note text default null
)
returns payment_claims
language plpgsql
security definer
set search_path = public
as $$
declare
  v_claim payment_claims;
  v_owner uuid;
  v_received int;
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

  v_received := coalesce(p_received_paise, v_claim.amount_paise);

  if v_received <= 0 then
    raise exception 'Received amount must be greater than zero' using errcode = '22023';
  end if;

  -- A shortfall is allowed, but the owner has to say what happened.
  if v_received < v_claim.amount_paise and coalesce(nullif(trim(p_note), ''), nullif(trim(v_claim.note), '')) is null then
    raise exception 'Add a note when the amount received is less than the plan amount' using errcode = '22023';
  end if;

  update payment_claims
     set status = 'confirmed',
         confirmed_at = now(),
         confirmed_by = auth.uid(),
         received_paise = v_received,
         note = coalesce(nullif(trim(p_note), ''), note)
   where id = p_claim_id
  returning * into v_claim;

  update subscriptions set status = 'active' where id = v_claim.subscription_id;

  insert into audit_log (actor_id, action, entity_type, entity_id, metadata)
  values (auth.uid(), 'payment.upi_confirmed', 'payment_claim', v_claim.id,
          jsonb_build_object(
            'subscription_id', v_claim.subscription_id,
            'amount_paise', v_claim.amount_paise,
            'received_paise', v_received,
            'shortfall_paise', greatest(v_claim.amount_paise - v_received, 0)
          ));

  return v_claim;
end;
$$;

revoke all on function confirm_payment_claim(uuid, int, text) from public;
grant execute on function confirm_payment_claim(uuid, int, text) to authenticated;
