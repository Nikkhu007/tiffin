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
psql "$DATABASE_URL" -f supabase/migrations/0006_hardening_audit_and_views.sql
psql "$DATABASE_URL" -f supabase/migrations/0007_auth_sync_and_atomic_rpcs.sql
```

## Install as an app (phone + desktop)

Tiffin is a PWA. On Android Chrome, Windows/macOS Chrome or Edge, tap the **Install app** button (or the install icon in the address bar). On iPhone Safari use Share → Add to Home Screen. It opens in its own window, with an offline fallback page; API, auth, payment, and non-OK responses are never cached.

## Verification

```bash
npm run typecheck   # TypeScript strict check
npm run lint        # ESLint
npm test            # Vitest (RLS policy checks, webhook/checkout signatures, 3 critical flows, resilience, IST/hardening)
npm run build       # Production Next.js build
```

## Requirement-by-Requirement Checklist

| Requirement | File(s) |
|---|---|
| Row level security on every table, policy per role | `supabase/migrations/0002_rls_policies.sql`, `0004_student_write_policies.sql` |
| Test proving student cannot read another student's subscription | `tests/rls.test.ts` |
| Auth user sync (Phone OTP + Email magic link) + atomic skip RPC | `supabase/migrations/0007_auth_sync_and_atomic_rpcs.sql` |
| Versioned SQL migrations, all 13 tables, `created_at`/`updated_at`, FKs, integer paise | `supabase/migrations/0001_initial_schema.sql`–`0007_*.sql`, `src/lib/money.ts` |
| Tamper-proof append-only `audit_log` + `kitchen_daily_stats` materialized view | `supabase/migrations/0006_hardening_audit_and_views.sql`, `src/app/admin/page.tsx` |
| Indexes on every FK and filter/sort column | `supabase/migrations/0001_initial_schema.sql`, `0006_*.sql`, `0007_*.sql` |
| Server-side validation & PostgREST search sanitization | `src/lib/validation.ts` + all `src/app/api/*/route.ts` |
| Redis O(1) versioned caching + stampede guard (single-flight + jitter) | `src/lib/redis.ts`, `src/app/api/kitchens/route.ts`, `src/app/api/menus/route.ts` |
| Debounced search + Veg filter + daily menu preview | `src/hooks/useDebouncedValue.ts`, `src/app/page.tsx` |
| Pagination on lists that can grow | `src/app/page.tsx`, `/api/kitchens`, `/api/menus`, `/api/subscriptions`, `/api/deliveries`, `/api/credits`, `/api/invoices`, `/api/notifications` |
| Skeleton loaders, empty states, error states with retry, ErrorBoundary | `src/components/States.tsx`, `src/components/ErrorBoundary.tsx` |
| Optimistic UI for skip and delivery marking with rollback on failure | `src/app/dashboard/page.tsx`, `src/app/delivery/page.tsx` |
| Credits ledger, invoices per billing cycle, reminders feed | `src/app/dashboard/page.tsx`, `/api/credits`, `/api/invoices`, `/api/notifications` |
| Toasts & inline form errors | `src/components/ToastProvider.tsx`, `src/app/login/page.tsx`, `src/app/owner/page.tsx` |
| Idempotency keys on subscriptions/payments + `23505` race recovery | `src/app/page.tsx`, `src/app/api/subscriptions/route.ts`, `supabase/migrations/0001_initial_schema.sql` |
| Razorpay test-mode checkout + `/api/payments/verify` + webhook HMAC/idempotency/amount guards | `src/lib/razorpay.ts`, `src/lib/razorpay-client.ts`, `/api/payments/verify`, `/api/webhooks/razorpay`, `tests/webhook.test.ts` |
| Timeouts, retries with backoff, circuit breaker + snapshot | `src/lib/resilience.ts`, `/api/health`, `/api/metrics`, `tests/resilience.test.ts` |
| Rate limiting with fail-soft in-memory fallback (survives Upstash free-tier limits) | `src/lib/redis.ts`, `/api/auth/*`, `/api/kitchens`, `/api/menus`, `/api/subscriptions`, `/api/skips`, `/api/deliveries*` |
| Structured JSON logging, `X-Request-ID` tracing, CSRF Origin guard, SSRF guard, p95 metrics | `src/middleware.ts`, `src/lib/logger.ts`, `src/lib/security.ts`, `src/lib/metrics.ts`, `/api/metrics` |
| Dynamic health endpoint checking database, Redis & circuit breakers | `src/app/api/health/route.ts` |
| Background reminder queue (QStash) + deduplicated IST nightly cron | `src/lib/qstash.ts`, `src/lib/date.ts`, `/api/cron/reminders`, `supabase/migrations/0005_pg_cron_reminders.sql` |
| CI (typecheck, lint, test, build) + Dependabot weekly security updates | `.github/workflows/ci.yml`, `.github/dependabot.yml` |
| CSP, HSTS, Cache-Control, Supabase `remotePatterns` | `next.config.mjs` |
| No-flash dark/light theme, `Ctrl+K` palette, autosave drafts, bulk delivery, reduced-motion | `src/app/layout.tsx`, `src/components/CommandPalette.tsx`, `src/app/owner/page.tsx`, `src/app/delivery/page.tsx` |
| Images converted client-side & stored as WebP (<=2 MB) with responsive sizes | `src/lib/webp.ts`, `src/app/owner/page.tsx`, `next.config.mjs`, `supabase/migrations/0003_storage_and_cron.sql` |
| No secrets in repo; `.env.example` with empty values only | `.env.example`, `.gitignore` |

## Payments: Razorpay, or UPI with owner confirmation

Two payment paths exist. Which one a student sees is decided at runtime, never in the UI code:

- **Razorpay (automated).** Used whenever `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` are set. The subscription is created, an order is opened, the checkout signature is verified server-side, and `/api/payments/verify` (plus the HMAC-checked webhook) marks the payment captured and activates the plan. Nothing about this path changed when UPI was added.
- **UPI QR (manual).** Used when those keys are absent. `GET /api/payments/methods` reports which path is live.

`GET /api/payments/methods` -> `{ "razorpay": false, "upi": { "enabled": true, "qr_url": "..." } }` on a project without Razorpay keys.

### States

| State | Where it lives | Meaning |
|---|---|---|
| `pending_payment`, no claim | `subscriptions.status` | Plan created, nothing paid yet. Student sees the QR and an **I have paid** button. |
| `pending_payment` + claim `pending` | `payment_claims.status` | Student says they paid. Card shows **awaiting confirmation**; nothing is activated. |
| `active` + claim `confirmed` | both rows | Owner checked the transfer and marked it received. |
| `active` + `received_paise < amount_paise` | `payment_claims.received_paise` | Partly paid. The card reads **paid ₹X of ₹Y**, and the shortfall is in `audit_log`. |

A claim never activates anything by itself: `claim_upi_payment()` records the intent and leaves the subscription in `pending_payment`.

### Who can confirm

Only the owner of that kitchen, or a super admin. Enforced in Postgres, not in the browser: `confirm_payment_claim()` is `security definer` and raises `42501` for anyone else, which the API returns as **403**. A student confirming their own claim gets 403, and so does another kitchen's owner. Students can never set or edit the amount received.

The owner's **Mark as received** form is pre-filled with the plan amount. A smaller amount is allowed only with a one-line note explaining the shortfall.

### Where the QR lives

The image is a public object in Supabase Storage (`public-assets/assets/upi-qr.jpg`). The app renders `NEXT_PUBLIC_UPI_QR_URL`, falling back to that object's public URL, so the QR can be swapped either by replacing the object or by pointing the env var somewhere else - no code change, no redeploy of the app code.

```bash
# swap the image without touching code
curl -X POST "https://<ref>.supabase.co/storage/v1/object/public-assets/assets/upi-qr.jpg" \
  -H "Authorization: Bearer $SUPABASE_SERVICE_ROLE_KEY" \
  -H "Content-Type: image/jpeg" -H "x-upsert: true" --data-binary @new-qr.jpg
```

### Files

| Piece | File |
|---|---|
| Claims table, RLS, claim/confirm functions | `supabase/migrations/0008_upi_manual_payments.sql`, `0009_upi_amount_received.sql` |
| Available methods | `src/app/api/payments/methods/route.ts` |
| Claim, confirm, owner queue | `src/app/api/payments/upi/route.ts` |
| Student screen | `src/app/dashboard/page.tsx` |
| Owner screen | `src/app/owner/page.tsx` |

## External Services / TODOs
The following require connecting your own free-tier accounts/keys before running live:
- **Supabase (`pg_cron` + Phone OTP SMS provider):** Enable `pg_cron` and `pg_net` in the Supabase Dashboard (see commented schedule in `supabase/migrations/0003_storage_and_cron.sql`) and configure an SMS provider (e.g. Twilio/MSG91) for Phone OTP.
- **Upstash Redis & QStash:** Add `UPSTASH_REDIS_REST_*` and `QSTASH_*` env vars. Without them, caching/rate limits/queue publishing fail soft with structured logs.
- **Razorpay test mode:** Add `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET` from the Razorpay Test Mode dashboard.
- **Staging deploy:** Connect this repo to Vercel (Preview deployments = staging) or Cloudflare Pages and set separate env vars for Preview vs Production.
