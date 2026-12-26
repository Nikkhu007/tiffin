-- Migration 0005: schedule the nightly reminder dispatch with pg_cron + pg_net.
--
-- The staging host and the cron secret are NOT stored in this file or in any
-- other tracked file. They live in private.app_settings, a schema the Data API
-- does not expose, and are written outside the repo:
--
--   insert into private.app_settings (key, value) values
--     ('app_url', 'https://<staging-host>'),
--     ('cron_secret', '<CRON_SECRET value>')
--   on conflict (key) do update set value = excluded.value;
--
-- The job is guarded: with no settings row it does nothing instead of firing a
-- request with an empty bearer token.

create schema if not exists private;

create table if not exists private.app_settings (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);

revoke all on private.app_settings from anon, authenticated;

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Drop a previous version of the job if this migration is re-run.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'tiffin-nightly-reminders') then
    perform cron.unschedule('tiffin-nightly-reminders');
  end if;
end $$;

select cron.schedule(
  'tiffin-nightly-reminders',
  '30 14 * * *', -- 20:00 IST (14:30 UTC)
  $job$
  select net.http_post(
    url := (select value from private.app_settings where key = 'app_url') || '/api/cron/reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (select value from private.app_settings where key = 'cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000
  )
  where exists (select 1 from private.app_settings where key = 'app_url')
    and exists (select 1 from private.app_settings where key = 'cron_secret');
  $job$
);
