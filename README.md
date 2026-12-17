# MailForge — Multi-Sender Email Marketing & Cold Outreach Platform

Production-ready Turborepo monorepo engineered for 100K–1M+ monthly email sends with multi-provider rotation, custom day-wise warmup plans, 4-stage bot/fake-click filtering, and a unified reply inbox (Unibox).

## Monorepo Architecture
- `apps/web` — React (Vite) + Tailwind CSS + shadcn/ui-aligned SPA (Analytics, Leads & Lists, Senders & Warmup, Dual-Mode Template Studio, Campaigns, Unibox)
- `apps/api` — NestJS modular REST API (Leads, Lists, Senders, Warmup, Templates, Campaigns, Unibox, Analytics, AWS SES SNS Webhooks)
- `apps/worker` — Standalone BullMQ background worker runtime (`campaign-dispatch`, `email-send`, `csv-import`, `warmup-tick`, `reply-sync`)
- `apps/tracking-edge` — Stateless HTTP tracking edge (`/t/o/:token`, `/t/c/:token`, `/t/hp/:token`) with 4-stage bot/MPP filtering
- `packages/db` — Drizzle ORM PostgreSQL 16 schema + monthly declarative range partitioning on `tracking_events`
- `packages/email-engine` — Merge-tag personalizer (`{{first_name | default: "there"}}`, `{{business_slug}}`, `{{domain}}`), HMAC tracking injector, 4-stage bot classifier
- `packages/providers` — Adapter pattern for Gmail API, Microsoft 365 Graph, pooled Custom SMTP, and AWS SESv2 + DNS SPF/DMARC verifier
- `packages/shared` — Zod schemas, AES-256-GCM credential encryption, warmup daily cap calculator

## Quick Start
```bash
# 1. Start PostgreSQL 16, Redis 7 (noeviction), and Mailpit (local SMTP test sink)
docker compose up -d

# 2. Configure environment variables
cp .env.example .env

# 3. Install dependencies & verify all workspaces
npm install
npm run test
npm run build

# 4. Run all apps in parallel via Turborepo
npm run dev
```

## AI Coding Skills Setup
```bash
npx skills add pbakaus/impeccable
npx skills add shadcn-ui/ui --skill shadcn-context
npx skills add vercel/turborepo --skill turborepo
npx skills add vercel-labs/agent-skills --skill vercel-react-best-practices
npx skills add supabase/agent-skills
```

## Administrator sign-in

Use Node.js 22 or newer.

Apply the versioned SQL migrations from [003](packages/db/sql/003_reply_read_states.sql) through [013](packages/db/sql/013_contact_template_lookup.sql) before starting the updated API or worker against an existing database. Fresh Docker databases apply the migrations automatically. Set a strong `BETTER_AUTH_SECRET` of at least 32 characters and set `WEB_URL` to the browser origin. Serve the UI and API on the same origin.

An operator can provision an existing administrator after verifying their identity. Set `MAILFORGE_ADMIN_MIGRATE=1` with the administrator�s existing password and run the bootstrap command. Existing sessions need a fresh sign-in. To provision the first administrator of an existing workspace, build the API, inject `DATABASE_URL`, `MAILFORGE_ADMIN_WORKSPACE`, `MAILFORGE_ADMIN_EMAIL`, `MAILFORGE_ADMIN_NAME`, and `MAILFORGE_ADMIN_PASSWORD` into the process environment, then run `npm --workspace=@mailforge/api run bootstrap-admin`. Remove the bootstrap password from the environment afterward.

The SES SNS route currently requires administrator authentication. Public webhook delivery requires SNS signature verification before the route can be opened.

Invitations use a dedicated SMTP transport. Configure `AUTH_SMTP_HOST`, `AUTH_SMTP_PORT`, and `AUTH_SMTP_FROM`, plus `AUTH_SMTP_SECURE`, `AUTH_SMTP_USER`, and `AUTH_SMTP_PASSWORD` as required by that transport. The API stores only a hash of each invitation token. Invitation links expire after 24 hours and can be redeemed once. The same transport delivers one-time password reset links. A successful reset or administrator disable revokes existing sessions.

## Workflow integration test

Build the workspaces and apply all SQL migrations to a disposable database named `mailforge_workflow_test_<suffix>`. Point `DATABASE_URL` at that database and set `REDIS_URL` to a dedicated test Redis instance or an unused database 14. Start Mailpit on local ports 1025 and 8025, set a test `BETTER_AUTH_SECRET`, then run `node apps/worker/workflow-smoke.cjs`. The test uses reserved-domain addresses and writes test fixtures to the disposable database.

CSV previews are stored privately in PostgreSQL for 24 hours. A new preview removes expired previews and their row reports. The integration test supplies deterministic MX results for its reserved test domains. Send history from campaign recipients is backfilled for the preceding 24 hours. When recent reply send history is incomplete, pause the affected sender pool for 24 hours before switching to the ledger.

Executives can sign in to view, import, and export their assigned prospects. Original records without an owner remain administrator-only. Administrators can use **Assign owner** in Leads & Lists to assign selected prospects or a whole list.

### Outlook and SES configuration

Outlook uses a delegated Microsoft Graph token. Grant `User.Read` for the connection check and `Mail.Send` for sending. Graph returns HTTP 202 when it accepts a send request and provides no message body or delivery confirmation. [Graph profile permissions](https://learn.microsoft.com/en-us/graph/api/user-get?view=graph-rest-1.0) � [Graph sendMail](https://learn.microsoft.com/en-us/graph/api/user-sendmail?view=graph-rest-1.0)

SES credentials and the verified sender identity need to be in the configured AWS region. The account check needs `ses:GetAccount` and email submission needs `ses:SendEmail`. The account check does not verify the specific sender or production access. SES returns a submission MessageId. [SES GetAccount](https://docs.aws.amazon.com/ses/latest/APIReference-V2/API_GetAccount.html) � [SES SendEmail](https://docs.aws.amazon.com/ses/latest/APIReference-V2/API_SendEmail.html)

For the 1,000-recipient acceptance case, prepare a fresh disposable database and isolated Redis database 14, build the workspaces, then run `node apps/worker/campaign-acceptance.cjs`. This test injects an SMTP test transport and advances only its own ledger timestamps to simulate rolling-window boundaries.

### Rollout rehearsal and recovery

Run `pwsh -NoProfile -File scripts/rehearse-rollout.ps1` after building. It creates two disposable databases in the local MailForge PostgreSQL container, backs up a seeded legacy database, restores the backup, applies the migrations twice, and verifies the old identity, recipient state, quota history, and ownership defaults. It prints the disposable database names and backup location.

For a real rollout, stop campaign and reply workers, record pending BullMQ jobs, and take PostgreSQL and Redis backups before applying migrations. Reconcile recently accepted messages and ambiguous submissions before enabling the new workers. The send ledger seeds the preceding 24 hours of campaign sends from recorded recipients. If recent provider history is incomplete for a mailbox, leave it paused for a full rolling window. Configure HTTPS, verify administrator identity and sender grants, and pilot with approved recipients. Keep the PostgreSQL send ledger through application rollback. Restoring a pre-cutover snapshot over a live database can erase accepted-send evidence.

Campaign queues are rebuilt from PostgreSQL after Redis data loss. Redis AOF protects Redis-only jobs such as deferred replies. Confirmed SMTP 4xx replies release their reservation and allow a bounded retry. SMTP 5xx replies stop the send. An SMTP session interrupted before the receiver gives a definitive response goes to manual review. [SMTP reply codes](https://www.rfc-editor.org/rfc/rfc5321.html#section-4.2.1)

The recovery test requires a disposable PostgreSQL database named `mailforge_workflow_test_recovery012` with all migrations applied and a dedicated Redis container named `mailforge-recovery-redis-012`, bound only to `127.0.0.1:6383`, with snapshots and AOF disabled. Set `REDIS_URL=redis://127.0.0.1:6383/14` and run `node apps/worker/rollout-recovery.cjs`. The test restarts that container.
