-- Migration 0006: Tamper-proof append-only audit_log, materialized daily stats view,
-- and archival helper indexes.

-- 1. Make audit_log strictly append-only (tamper-proof against UPDATE/DELETE)
create or replace function prevent_audit_log_mutation()
returns trigger language plpgsql as $$
begin
  raise exception 'audit_log is append-only; % is not allowed', tg_op;
end;
$$;

drop trigger if exists trg_audit_log_immutable on audit_log;
create trigger trg_audit_log_immutable
  before update or delete on audit_log
  for each row execute function prevent_audit_log_mutation();

-- 2. Materialized view for fast kitchen owner / admin daily delivery reports
create materialized view if not exists kitchen_daily_stats as
select
  s.kitchen_id,
  sd.service_date,
  count(*) filter (where sd.status = 'delivered') as delivered_count,
  count(*) filter (where sd.status = 'skipped') as skipped_count,
  count(*) filter (where sd.status = 'scheduled') as scheduled_count,
  count(*) as total_days,
  coalesce(sum(case when sd.status = 'skipped' then sd.per_day_value_paise else 0 end), 0) as skipped_credit_paise
from subscription_days sd
join subscriptions s on s.id = sd.subscription_id
group by s.kitchen_id, sd.service_date;

create unique index if not exists idx_kitchen_daily_stats_pk
  on kitchen_daily_stats (kitchen_id, service_date);

-- Refresh nightly with:
--   refresh materialized view concurrently kitchen_daily_stats;

-- 3. Archival helper index for read notifications older than retention window
create index if not exists idx_notifications_archival
  on notifications (read_at, created_at)
  where read_at is not null;
