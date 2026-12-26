-- Migration 0003: Supabase Storage bucket for WebP kitchen images & cron notes.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'kitchen-images',
  'kitchen-images',
  true,
  2097152, -- 2 MB max
  array['image/webp']
)
on conflict (id) do update set
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Public read, kitchen owners / super admins upload
create policy kitchen_images_read on storage.objects for select
  using (bucket_id = 'kitchen-images');

create policy kitchen_images_upload on storage.objects for insert
  with check (
    bucket_id = 'kitchen-images'
    and auth.uid() is not null
    and current_user_role() in ('kitchen_owner', 'super_admin')
  );

-- TODO(Supabase Cron): Enable `pg_cron` + `pg_net` in the Supabase Dashboard
-- (Database -> Extensions), then schedule nightly reminder dispatches:
--
--   select cron.schedule(
--     'tiffin-nightly-reminders',
--     '30 14 * * *', -- 20:00 IST (14:30 UTC)
--     $$ select net.http_post(
--       url := current_setting('app.url') || '/api/cron/reminders',
--       headers := jsonb_build_object('Authorization', 'Bearer ' || current_setting('app.cron_secret'))
--     ); $$
--   );
