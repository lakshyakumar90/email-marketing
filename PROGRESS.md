# MailForge — Implementation Progress & Handoff Status

> **Last Verified**: 2026-11-28 · **Monorepo Scope**: 8 Turborepo workspaces · **Build**: 8/8 passing · **Typecheck**: 12/12 passing · **Tests**: 25/25 passing

---

## 1. Completed Work by Workspace

### `packages/shared` (`@mailforge/shared`) — Complete & Tested (6/6 tests)
- `src/crypto.ts`: AES-256-GCM authenticated encryption (`encryptSecret` / `decryptSecret`) with unique 12-byte IVs + `hashIpAddress`.
- `src/csv.ts`: RFC-4180 CSV parser & serializer handling quoted commas, escaped quotes (`""`), and CRLF/LF endings.
- `src/schemas.ts`: Zod validation schemas (`CreateLeadSchema`, `CreateListSchema`, `CreateWarmupPlanSchema`, `CreateTemplateSchema`, `CreateCampaignSchema`, `CursorPaginationSchema`) and `QUEUE_NAMES`.
- `src/warmup.ts`: `resolveWarmupDailyCap` and `generateWarmupPreview` supporting day-wise custom overrides and linear ramps.

### `packages/db` (`@mailforge/db`) — Complete & Compiled
- Modular Drizzle ORM schemas under `src/schema/`:
  - `core.schema.ts`: `workspaces`, `users`, `leads` (with `custom_fields` JSONB), `lists`, `list_leads` (M:N), `suppression_entries` (global DNC email/`@domain.com` blocklist).
  - `campaigns.schema.ts`: `warmup_plans`, `sender_accounts`, `templates`, `campaigns`, `campaign_steps`, `campaign_recipients` (unique `(campaign_id, lead_id)` idempotency lock).
  - `tracking.schema.ts`: `tracking_events` (partitioned by month), `replies` (Unibox indexed by campaign/template/received_at).
- `sql/init.sql`: Full PostgreSQL 16 DDL with GIN index on `leads.custom_fields` and declarative `PARTITION BY RANGE (created_at)` on `tracking_events`.

### `packages/email-engine` (`@mailforge/email-engine`) — Complete & Tested (8/8 tests)
- `src/personalizer.ts`: Merge-tag engine supporting `{{first_name | default: "there"}}`, `{{business_name}}`, `{{business_slug}}`, `{{domain}}`, `{{website}}`, `{{custom.*}}`, and XSS-safe HTML escaping.
- `src/spintax.ts`: Deterministic spintax resolver (`{Hi|Hello|Hey}`) that ignores Handlebars `{{...}}` tags.
- `src/tracker-injector.ts`: HMAC-SHA256 signed click redirects (`/t/c/:token`), 1x1 open pixel (`/t/o/:token`), and invisible honeypot trap link (`/t/hp/:token`). Skips rewriting unsubscribe links.
- `src/bot-classifier.ts`: 4-stage bot/MPP classifier (`honeypot_trap_triggered`, `sub_5s_delivery_burst`, `multi_link_burst_crawl`, `security_gateway_header`, `scanner_ua_match`, `apple_mpp_image_prefetch`, `gmail_image_proxy_cache`).
- `src/unsubscribe.ts`: RFC 8058 One-Click `List-Unsubscribe` + `List-Unsubscribe-Post` header generator AND `injectUnsubscribeFooter(html, unsubscribeUrl)` ensuring every outgoing email contains a visible bottom **Unsubscribe** button without duplicating existing placeholders.
- `src/schedule-window.ts` & `src/email-validator.ts`: Business-hours deferral and pre-send disposable/role/MX hygiene.

### `packages/providers` (`@mailforge/providers`) — Complete & Tested (1/1 test)
- Adapter Pattern (`EmailProviderAdapter`): `SmtpAdapter` (pooled Nodemailer, including Gmail App Password via `smtp.gmail.com:587`), `AwsSesAdapter` (SESv2 + Configuration Set), `GmailApiAdapter` (OAuth2 REST), `OutlookGraphAdapter` (Microsoft Graph).
- `src/factory.ts`: `createEmailProvider` factory + `checkDomainDeliverabilityDns` (live SPF & DMARC TXT lookup).

### `apps/api` (`@mailforge/api`) — Complete & Tested (4/4 tests)
- `src/modules/unibox-analytics.module.ts`:
  - **Analytics**: `GET /analytics/overview`, `GET /analytics/by-campaign`, `GET /analytics/by-template`, and `GET /analytics/bot-breakdown` computing live open/click/reply/bounce/bot metrics (zero hardcoded placeholders).
  - **Unibox Replies & Priority Next-Day Queueing**: `GET /unibox/replies` (with `campaignId`, `templateId`, `senderId`, `category`, `unreadOnly`, and `search`), `PATCH /unibox/replies/:id`, and `POST /unibox/replies/:id/respond`.
  - **Original-Sender Pinning Invariant**: Replies are strictly dispatched from the original `reply.senderId` inbox that emailed the lead. If that sender's Redis daily quota (`sender:{id}:sent:{YYYY-MM-DD}`) has reached its effective daily cap, the API automatically enqueues a **`priority-reply`** BullMQ job (`priority: 1`) scheduled for next day `00:05 UTC` so replies dispatch **before** regular campaign sends (`priority: 10`).
- `src/modules/campaigns.module.ts`:
  - `GET /campaigns`, `GET /campaigns/:id` (full campaign detail with template + recipient list), `POST /campaigns`, `PATCH /campaigns/:id` (edit `minDelaySeconds` and tracking flags at any time), `POST /campaigns/:id/recipients` (enroll existing `leadIds` or new raw `emails` into a running/paused/draft campaign, honoring suppression and delay spacing), `POST /campaigns/:id/launch`, `POST /campaigns/:id/pause`, `POST /campaigns/:id/resume`, and `POST /campaigns/:id/cancel`.
- `src/modules/leads.module.ts`, `lists.module.ts`, `senders-warmup.module.ts`, `templates.module.ts`, `webhooks.module.ts`, `auth.module.ts`, and `suppression/`.

### `apps/worker` (`@mailforge/worker`) — Complete & Compiled
- `src/processors/email-send.processor.ts`:
  - Handles **`priority-reply`** jobs (`priority: 1`) first on the next day's quota window before regular campaign sends (`priority: 10`).
  - Enforces atomic Redis daily warmup caps, resolves spintax + merge tags, injects the bottom Unsubscribe button (`injectUnsubscribeFooter`), injects tracking pixel/clicks/honeypot, and dispatches via `ProviderFactory`.
- `src/processors/campaign-dispatch.processor.ts`, `csv-import.processor.ts`, and `warmup-reply.processor.ts`.

### `apps/tracking-edge` (`@mailforge/tracking-edge`) — Complete & Tested (6/6 tests)
- `src/handlers/tracking.handler.ts`: Open pixel (1x1 transparent GIF), click redirect (`302`), and honeypot trap (`204`) with 4-stage bot/MPP classification and Redis 2-second burst detection.
- `src/handlers/unsubscribe.handler.ts`: RFC 8058 `GET` & `POST /t/u/:token` handler marking leads `unsubscribed` and inserting into `suppression_entries`, styled with DM Sans.
- `src/tracking-edge.test.ts`: 6 passing tests covering HMAC integrity, open/click/honeypot injection, bottom unsubscribe preservation (not rewritten by click tracker), Apple MPP, sub-5s bursts, multi-link crawls, and Microsoft Defender SafeLinks headers.

### `apps/web` (`@mailforge/web`) — Complete & Production Vite Bundle Built
- **Pure Black & White Monochrome Shadcn UI + DM Sans**:
  - Real Radix UI primitives (`dialog`, `select`, `dropdown-menu`, `tabs`, `switch`, `checkbox`, `label`, `separator`, `slot`, `progress`, `tooltip`, `scroll-area`) + `class-variance-authority` under `src/components/ui/`.
  - Pure monochrome light & dark CSS variables (no bluish-gray tint) with persisted theme switcher (`src/lib/theme.tsx`) and **DM Sans** + **JetBrains Mono** typography.
  - All `Table` components (`src/components/ui/table.tsx`) enforce `overflow-x-auto`, `min-w-max`, and `whitespace-nowrap` so columns and cell text never wrap awkwardly.
  - Native number input spinner arrows disabled globally (`index.css`) and numeric-only text inputs used in Warmup schedules and delay controls.
- **7 Interactive Views backed by unified `WorkspaceProvider` (`src/lib/store.tsx`)**:
  1. **Analytics (`DashboardView.tsx`)**: Live computed KPIs, dedicated Campaign & Template dropdown filter bar, By-Campaign table, By-Template table, and 4-stage Bot & MPP Defense breakdown.
  2. **Leads & Lists (`LeadsListsView.tsx`)**: Decluttered UI, **Unassigned / Global** lead option, shadcn Select dropdown filters (List, Status, Template), full search (including custom fields), dynamic **Custom Columns** manager (`customFields` JSONB + CSV auto-column import/export), and Edit Lead modal.
  3. **Senders & Warmup (`SendersWarmupView.tsx`)**: Multi-provider Connect Sender dialog (Gmail App Password, Gmail OAuth2, Outlook, Custom SMTP, AWS SES) with live `/senders` & `/senders/:id/verify` API wiring, plus redesigned Warmup Plans view with generous spacing, visual 14-day bar chart, and arrow-free numeric-only daily cap inputs.
  4. **Template Studio (`TemplateStudioView.tsx`)**: Full-viewport Google Docs-style WYSIWYG document editor (headings, bold/italic/underline/strikethrough, alignment, lists, dividers, merge tags, drag-and-drop / upload images), **clickable Button & Link Inspector** (click any button like `"View 2-Minute Audit"` or pick from `"Edit Buttons & Links"` dropdown to edit text, URL, CTA style, and colors live), automatic **Bottom Unsubscribe Button** toggle, formatted HTML Code Mode (`Format HTML` + monochrome `bg-neutral-950` editor), and Desktop/Mobile Live Preview.
  5. **Campaigns (`CampaignsView.tsx`)**: Full Campaign Detail view (KPIs, Recipients table, Settings & Senders, Template preview), **Pause / Resume / Cancel** controls, **editable Send Delay** presets (`10s`, `15s`, `30s`, `1 min`, `2 min`, `5 min`, or custom seconds) during creation and while running, and **"+ Add Leads / Emails"** modal to enroll existing leads or new raw emails into running campaigns.
  6. **Unibox Replies (`UniboxView.tsx`)**: Full-width, full-height split-pane layout, clear unread indicators & filters, **Original-Sender Pinning** lock badge, and automatic **Priority #1 Next-Day Reply Scheduling** banner & delivery status badge when the pinned sender has reached its daily quota.
  7. **Suppression / DNC (`SuppressionView.tsx`)**: Consistent shadcn UI blocklist for exact emails and `@domain.com` rules.

---

## 2. Recommended Next Steps for Future Agents

1. **Full TanStack Query Hydration on Initial Load**: Hydrate all `WorkspaceProvider` slices (`leads`, `lists`, `senders`, `warmupPlans`, `templates`, `campaigns`, `replies`, `suppressions`) from live NestJS endpoints on login when PostgreSQL + Redis are running, plus add a Login/Register screen wired to `/api/v1/auth/login` and `/api/v1/auth/register`.
2. **OAuth2 Interactive Callback Flows & IMAP Sync Daemon**: Add `/api/v1/oauth/google/callback` and `/api/v1/oauth/microsoft/callback`, plus an `imapflow` IDLE loop inside `apps/worker` to feed `reply-sync`.
3. **Multi-Step Sequence Scheduler**: Extend `email-send.processor.ts` to schedule Step 2 / Step 3 delayed jobs from `campaign_steps` when `stopOnReply` has not been triggered.
4. **Docker E2E Integration Suite**: Add an automated E2E test against `docker-compose.yml` (PostgreSQL + Redis + Mailpit) verifying CSV import → Campaign dispatch with delay → Live recipient enrollment → Priority next-day reply → Tracking Edge open/click/honeypot/unsubscribe.

## Reliability audit — 2026-11-28 (in progress)
Previous completion labels above describe implemented surfaces, not verified end-to-end behavior.
Confirmed runtime failures: missing inbox fetch daemon, Unibox response shape mismatch, missing campaign_recipient columns, browser-only list assignment and CSV imports, discarded campaign recipients during hydration, false verification success after API errors.
Implemented corrections: SMTP IMAP polling, stable inbound queue IDs, MailForge-reference filtering, Unibox message mapping, additive schema repair, list membership read/write, persisted custom column configuration, CSV lead persistence, sender limit PATCH/UI, scheduled verification, campaign recipient hydration and sender attribution, suppression recheck before sending.
Live evidence: devtinder93@gmail.com reply to MailForge delivery test is stored and returned with one inbound message by /unibox/replies.
Still requires audit/implementation: outbound conversation persistence, transactional inbound deduplication, Gmail OAuth/Graph inbound fetch and callbacks, multi-step scheduling, complete campaign pause/resume/retry behavior, SMTP bounce ingestion, public tracking URL configuration, authenticated tenant authorization, full browser regression and campaign lifecycle integration coverage. Do not describe the platform as fully verified.
