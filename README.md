# Tiffin — Mess Subscription Manager for PG Students in Ravet

Weekly and monthly tiffin/mess subscription manager built with **Next.js (App Router) + TypeScript + Tailwind CSS**, **Supabase** (Postgres, Auth Phone OTP, Storage, Cron), **Upstash Redis** (caching & rate limiting), **Upstash QStash** (reminder queues), and **Razorpay** (test mode).

## Quick Start (One Command)

```bash
cp .env.example .env.local   # fill in your Supabase / Upstash / Razorpay test keys
npm install && npm run dev
```

Apply database migrations in Supabase:
```bash
psql "$DATABASE_URL" -f supabase/migrations/0001_initial_schema.sql
psql "$DATABASE_URL" -f supabase/migrations/0002_rls_policies.sql
psql "$DATABASE_URL" -f supabase/migrations/0003_storage_and_cron.sql
psql "$DATABASE_URL" -f supabase/migrations/0004_student_write_policies.sql
psql "$DATABASE_URL" -f supabase/migrations/0005_pg_cron_reminders.sql
```

## Install as an app (phone + desktop)

Tiffin is a PWA. On Android Chrome, Windows/macOS Chrome or Edge, tap the **Install app** button (or the install icon in the address bar). On iPhone Safari use Share → Add to Home Screen. It opens in its own window, with an offline fallback page; API, auth and payment requests are never cached.

## Verification

```bash
npm run typecheck   # TypeScript strict check
npm run lint        # ESLint
npm test            # Vitest (RLS policy checks, webhook signature, 3 critical flows, resilience)
npm run build       # Production Next.js build
```

## Requirement-by-Requirement Checklist

| Requirement | File(s) |
|---|---|
| Row level security on every table, policy per role | `supabase/migrations/0002_rls_policies.sql` |
| Test proving student cannot read another student's subscription | `tests/rls.test.ts` |
| Versioned SQL migrations, all 13 tables, `created_at`/`updated_at`, FKs, integer paise | `supabase/migrations/0001_initial_schema.sql`, `src/lib/money.ts` |
| Indexes on every FK and filter/sort column | `supabase/migrations/0001_initial_schema.sql` |
| Server-side validation on every mutation | `src/lib/validation.ts` + all `src/app/api/*/route.ts` |
| Redis caching for menus & kitchens with explicit invalidation on edit | `src/lib/redis.ts`, `src/app/api/kitchens/route.ts`, `src/app/api/menus/route.ts` |
| Debounced search on kitchen and menu lists | `src/hooks/useDebouncedValue.ts`, `src/app/page.tsx` |
| Pagination on lists that can grow | `src/app/page.tsx`, `src/app/api/kitchens/route.ts`, `src/app/api/menus/route.ts`, `src/app/api/subscriptions/route.ts`, `src/app/api/deliveries/route.ts` |
| Skeleton loaders, empty states, error states with retry | `src/components/States.tsx`, `src/app/page.tsx`, `src/app/dashboard/page.tsx`, `src/app/delivery/page.tsx` |
| Optimistic UI for skip and delivery marking with rollback on failure | `src/app/dashboard/page.tsx`, `src/app/delivery/page.tsx` |
| Toasts for every action result | `src/components/ToastProvider.tsx` |
| Inline form errors (never generic alerts) | `src/app/login/page.tsx`, `src/app/owner/page.tsx` |
| Idempotency keys on every payment and subscription POST | `src/app/api/subscriptions/route.ts`, `supabase/migrations/0001_initial_schema.sql` |
| Razorpay webhook signature verification + forged webhook test | `src/lib/razorpay.ts`, `src/app/api/webhooks/razorpay/route.ts`, `tests/webhook.test.ts` |
| Timeouts, retries with backoff, and circuit breaker on external calls | `src/lib/resilience.ts`, `tests/resilience.test.ts` |
| Rate limiting on login, payment, and public endpoints | `src/lib/redis.ts`, `src/app/api/auth/otp/route.ts`, `src/app/api/subscriptions/route.ts`, `src/app/api/kitchens/route.ts`, `src/app/api/menus/route.ts` |
| Structured JSON logging + error tracking hook | `src/lib/logger.ts` |
| Health endpoint checking database and Redis | `src/app/api/health/route.ts` |
| Background reminder queue (QStash) + nightly cron endpoint | `src/lib/qstash.ts`, `src/app/api/cron/reminders/route.ts`, `supabase/migrations/0003_storage_and_cron.sql` |
| CI running typecheck, lint, tests, and build on every PR | `.github/workflows/ci.yml` |
| Staging deploy config separate from production | `vercel.json` (Vercel creates isolated Preview deploys per PR; set separate `APP_ENV=staging` & test keys in Preview env vars) |
| Integration tests for 3 critical flows (subscribe & pay, skip a day, mark delivery) | `tests/flows.test.ts` |
| CSP, HSTS, and Cache-Control policy for hashed assets vs HTML | `next.config.mjs` |
| Dark/light theme, keyboard nav, visible focus, reduced-motion | `src/app/globals.css`, `src/components/ThemeToggle.tsx`, `src/components/Navbar.tsx` |
| Images uploaded/served as WebP with responsive sizes | `next.config.mjs`, `src/app/page.tsx`, `supabase/migrations/0003_storage_and_cron.sql` |
| No secrets in repo; `.env.example` with empty values only | `.env.example`, `.gitignore` |

## External Services / TODOs
The following require connecting your own free-tier accounts/keys before running live:
- **Supabase (`pg_cron` + Phone OTP SMS provider):** Enable `pg_cron` and `pg_net` in the Supabase Dashboard (see commented schedule in `supabase/migrations/0003_storage_and_cron.sql`) and configure an SMS provider (e.g. Twilio/MSG91) for Phone OTP.
- **Upstash Redis & QStash:** Add `UPSTASH_REDIS_REST_*` and `QSTASH_*` env vars. Without them, caching/rate limits/queue publishing fail soft with structured logs.
- **Razorpay test mode:** Add `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` from the Razorpay Test Mode dashboard.
- **Staging deploy:** Connect this repo to Vercel (Preview deployments = staging) or Cloudflare Pages and set separate env vars for Preview vs Production.
