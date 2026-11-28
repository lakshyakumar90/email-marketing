# MailForge — AI Agent & Engineering Guidelines (AGENTS.md)

## Architecture Overview
MailForge is a Turborepo monorepo designed for 100K–1M+ monthly email sends across Gmail API, Microsoft 365 Graph, Custom SMTP, and AWS SES:
- `apps/web`: React (Vite) + TanStack + shadcn/ui SPA (no SSR/SEO required)
- `apps/api`: NestJS REST API (Auth, Leads, Lists, Senders, Warmup, Templates, Campaigns, Unibox, Analytics, SES SNS Webhooks)
- `apps/worker`: Standalone BullMQ worker runtime (Campaign Dispatch, Rate-Limited Email Send, Warmup Tick, Streaming CSV Import, Reply Sync)
- `apps/tracking-edge`: Lightweight open-pixel, click-redirect, and honeypot-trap edge service with 4-stage bot/MPP classification
- `packages/db`: Drizzle ORM schema, SQL migrations, monthly `tracking_events` partitioning
- `packages/email-engine`: Personalization merge-tag engine, HTML/CSS inlining, tracking injection, 4-stage bot classifier
- `packages/providers`: Adapter pattern for Gmail, Outlook Graph, SMTP, AWS SES + DNS SPF/DKIM/DMARC verifier
- `packages/shared`: Zod schemas, shared DTOs, AES-256-GCM encryption utility, cursor pagination helpers

## Recommended Official Agent Skills
Install these skills before extending the codebase with AI coding agents:
```bash
npx skills add pbakaus/impeccable
npx skills add shadcn-ui/ui --skill shadcn-context
npx skills add vercel/turborepo --skill turborepo
npx skills add vercel-labs/agent-skills --skill vercel-react-best-practices
npx skills add supabase/agent-skills
```
Run `npx impeccable detect http://localhost:5173` against the Vite dev server to audit contrast, typography, and UI polish.

## Hard Engineering Invariants (Never Violate)
1. **Zero `OFFSET` Pagination on Large Tables**: Always use keyset/cursor pagination (`WHERE id > $cursor ORDER BY id LIMIT $limit`) on `leads`, `tracking_events`, `campaign_recipients`, and `replies`.
2. **Encrypt All Sender Secrets**: Never store OAuth refresh tokens, SMTP passwords, or AWS keys in plaintext. Always use `encryptSecret` / `decryptSecret` (AES-256-GCM) from `@mailforge/shared`.
3. **Idempotent BullMQ Jobs**: Every email-send job MUST use deterministic job IDs (`send:${campaignId}:${leadId}`) and enforce a PostgreSQL unique constraint on `(campaign_id, lead_id)` so retries never double-send.
4. **Provider Boundary**: Controllers and services MUST NEVER import `nodemailer`, `@aws-sdk/client-sesv2`, or `googleapis` directly. Always route through `ProviderFactory` in `@mailforge/providers`.
5. **Dual-Ledger Tracking**: Never drop bot or Apple MPP events. Classify every open/click via `BotClassifier` (`human` | `mpp_proxy` | `security_scanner`) and store both raw and human-verified signals.
6. **Redis Eviction Policy**: Redis backing BullMQ MUST run with `--maxmemory-policy noeviction`.

## Workspace Commands
- `npm run dev` — Start all apps in parallel via Turborepo
- `npm run build` — Build all packages and apps in dependency order
- `npm run typecheck` — Strict TypeScript check across every workspace
- `npm run test` — Run Vitest suites across packages and apps
