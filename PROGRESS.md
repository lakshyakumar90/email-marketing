# MailForge — Implementation Progress & Handoff Status

> **Last Verified**: 2026-11-28 · **Monorepo Scope**: 8 Turborepo workspaces · **Build**: 8/8 passing · **Typecheck**: 12/12 passing · **Tests**: 22/22 passing

---

## 1. Completed Work by Workspace

### `packages/shared` (`@mailforge/shared`) — Complete & Tested (6/6 tests)
- `src/crypto.ts`: AES-256-GCM authenticated encryption (`encryptSecret` / `decryptSecret`) with unique 12-byte IVs + `hashIpAddress`.
- `src/csv.ts`: RFC-4180 CSV parser & serializer handling quoted commas, escaped quotes (`""`), and CRLF/LF endings.
- `src/schemas.ts`: Zod validation schemas (`CreateLeadSchema` with `.trim().email().toLowerCase()`, `CreateListSchema`, `CreateWarmupPlanSchema`, `CreateTemplateSchema`, `CreateCampaignSchema`, `CursorPaginationSchema`) and `QUEUE_NAMES`.
- `src/warmup.ts`: `resolveWarmupDailyCap` and `generateWarmupPreview` supporting day-wise custom overrides and linear ramps.

### `packages/db` (`@mailforge/db`) — Complete & Compiled
- Split into modular domain schemas under `src/schema/`:
 - `core.schema.ts`: `workspaces`, `users`, `leads` (with `custom_fields` JSONB), `lists`, `list_leads` (M:N), `suppression_entries` (global DNC email/`@domain.com` blocklist).
 - `campaigns.schema.ts`: `warmup_plans`, `sender_accounts`, `templates`, `campaigns`, `campaign_steps` (multi-step sequences & A/B variants), `campaign_recipients` (unique `(campaign_id, lead_id)` idempotency lock).
 - `tracking.schema.ts`: `tracking_events` (partitioned by month), `replies` (Unibox indexed by campaign/template/received_at).
- `sql/init.sql`: Full PostgreSQL 16 DDL with GIN index on `leads.custom_fields` and declarative `PARTITION BY RANGE (created_at)` on `tracking_events`.
- `src/seed.ts`: Demo workspace, lists, leads, warmup plan, and starter template seeder.

### `packages/email-engine` (`@mailforge/email-engine`) — Complete & Tested (8/8 tests)
- `src/personalizer.ts`: Merge-tag engine supporting `{{first_name | default: "there"}}`, `{{business_name}}`, `{{business_slug}}`, `{{domain}}`, `{{website}}`, `{{custom.*}}`, and XSS-safe HTML escaping.
- `src/spintax.ts`: Deterministic spintax resolver (`{Hi|Hello|Hey}`) that ignores Handlebars `{{...}}` tags.
- `src/tracker-injector.ts`: HMAC-SHA256 signed click redirects (`/t/c/:token`), 1x1 open pixel (`/t/o/:token`), and invisible honeypot trap link (`/t/hp/:token`).
- `src/bot-classifier.ts`: 4-stage bot/MPP classifier (`honeypot_trap_triggered`, `sub_5s_delivery_burst`, `multi_link_burst_crawl`, `security_gateway_header`, `scanner_ua_match`, `apple_mpp_image_prefetch`, `gmail_image_proxy_cache`).
- `src/unsubscribe.ts`: RFC 8058 One-Click `List-Unsubscribe` + `List-Unsubscribe-Post` header generator.
- `src/schedule-window.ts`: UTC business-hours window deferral calculator.
- `src/email-validator.ts`: Pre-send syntax, disposable domain, role-sink (`noreply`, `postmaster`), and optional DNS MX validator.

### `packages/providers` (`@mailforge/providers`) — Complete & Tested (1/1 test)
- Adapter Pattern (`EmailProviderAdapter`): `SmtpAdapter` (pooled Nodemailer), `AwsSesAdapter` (SESv2 + Configuration Set), `GmailApiAdapter` (OAuth2 REST), `OutlookGraphAdapter` (Microsoft Graph).
- `src/factory.ts`: `createEmailProvider` factory + `checkDomainDeliverabilityDns` (live SPF & DMARC TXT lookup).

### `apps/api` (`@mailforge/api`) — Complete & Tested (4/4 tests)
- `src/common/infra.module.ts`: Global Drizzle DB, Redis, and BullMQ Queue provider with clean shutdown hooks.
- `src/modules/auth.module.ts`: scrypt password hashing, HS256 JWT sign/verify, `/auth/register`, `/auth/login`, `/auth/me`.
- `src/modules/leads.module.ts`: Keyset cursor pagination, CRUD, bulk delete, BullMQ CSV import enqueue, CSV export.
- `src/modules/lists.module.ts`: M:N list CRUD and lead membership endpoints.
- `src/modules/senders-warmup.module.ts`: Encrypted multi-provider sender CRUD, live connection + DNS SPF/DMARC verifier, warmup plan CRUD.
- `src/modules/templates.module.ts`: Template CRUD + live merge-tag preview endpoint.
- `src/modules/campaigns.module.ts`: Campaign CRUD, BullMQ dispatch launch, pause/resume controls.
- `src/modules/unibox-analytics.module.ts`: Filterable Unibox replies (campaign, template, sender, category, unreadOnly), threaded reply dispatch via `ProviderFactory`, dual-ledger overview KPIs, and bot breakdown endpoint.
- `src/modules/webhooks.module.ts`: AWS SES SNS subscription confirmation + Delivery/Bounce/Complaint auto-suppression.
- `src/modules/suppression/`: Modular `suppression.controller.ts`, `suppression.service.ts`, `suppression.module.ts`.

### `apps/worker` (`@mailforge/worker`) — Complete & Compiled
- Modular processors under `src/processors/`:
 - `campaign-dispatch.processor.ts`: Filters global `suppression_entries`, assigns A/B variants, rotates senders round-robin, enqueues deterministic `send:${campaignId}:${leadId}` jobs.
 - `email-send.processor.ts`: Enforces atomic Redis daily warmup cap, resolves spintax + merge tags, injects tracking + honeypot + RFC 8058 unsubscribe headers, dispatches via `ProviderFactory`.
 - `csv-import.processor.ts`: RFC-4180 parser + pre-send disposable/role hygiene filter + 5,000-row chunked upserts.
 - `warmup-reply.processor.ts`: Nightly warmup day progression + Unibox `In-Reply-To` thread matching and reply counter updates.

### `apps/tracking-edge` (`@mailforge/tracking-edge`) — Complete & Tested (3/3 tests)
- `src/handlers/tracking.handler.ts`: Open pixel (1x1 transparent GIF), click redirect (`302`), and honeypot trap (`204`) with 4-stage bot/MPP classification and Redis 2-second burst detection.
- `src/handlers/unsubscribe.handler.ts`: RFC 8058 `GET` & `POST /t/u/:token` handler marking leads `unsubscribed` and inserting into `suppression_entries`.

### `apps/web` (`@mailforge/web`) — Complete & Production Vite Bundle Built (`230.90 kB`)
- 7 interactive views: `DashboardView`, `LeadsListsView` (CRUD modals, `.csv` file upload, export, pagination), `SendersWarmupView` (Connect Sender modal + editable 14-day day-by-day warmup grid), `TemplateStudioView` (modular `VisualBlockEditor` + `block-compiler` + Raw HTML/AI Code Mode + live lead preview), `CampaignsView` (Launch Wizard modal + Pause/Resume), `UniboxView` (Campaign/Template/Category/Unread filters + threaded reply history), and `SuppressionView` (Global DNC blocklist).

---

## 2. Recommended Next Steps for Future Agents

1. **Connect Frontend Views to Live NestJS API via TanStack Query**: Replace the local React state initializers in `apps/web/src/views/*` with `@tanstack/react-query` hooks backed by `apps/web/src/lib/api.ts`, and add a Login/Register screen wired to `/api/v1/auth/login` and `/api/v1/auth/register`.
2. **OAuth2 Interactive Callback Flows & IMAP Sync Daemon**: Add `/api/v1/oauth/google/callback` and `/api/v1/oauth/microsoft/callback` for one-click Gmail/Outlook token acquisition, plus an `imapflow` polling/IDLE loop inside `apps/worker` to feed `reply-sync`.
3. **Multi-Step Sequence Scheduler**: Extend `email-send.processor.ts` to read `campaign_steps` and schedule Step 2 / Step 3 delayed jobs when `stopOnReply` has not been triggered.
4. **Full Modular Split of Remaining API Modules**: Mirror the `apps/api/src/modules/suppression/` folder pattern (`*.controller.ts`, `*.service.ts`, `*.module.ts`) across `leads`, `lists`, `senders`, `templates`, `campaigns`, and `unibox`.
5. **Docker E2E Tests**: Add an end-to-end test suite against `docker-compose.yml` (PostgreSQL + Redis + Mailpit) verifying a full CSV import → Campaign dispatch → Mailpit delivery → Tracking Edge open/click/honeypot → Unibox reply flow.
