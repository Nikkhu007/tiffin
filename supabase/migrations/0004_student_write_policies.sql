-- Migration 0004: let students write the rows the app creates on their behalf.
--
-- The API creates meal days and skip credits with the student's own session,
-- so these tables need explicit INSERT policies. RLS denies by default, which
-- meant subscription_days and credits inserts were silently rejected and the
-- subscription was created with no meals and the skip earned no credit.
--
-- Scope: a student may insert meal days only for a subscription they own, and
-- credit rows only for themselves. Nothing else is opened up.

create policy subscription_days_insert_own on subscription_days for insert
  with check (
    exists (
      select 1 from subscriptions s
      where s.id = subscription_days.subscription_id
        and s.student_id = auth.uid()
    )
  );

create policy credits_insert_own on credits for insert
  with check (student_id = auth.uid());
