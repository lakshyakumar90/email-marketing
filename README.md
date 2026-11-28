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
