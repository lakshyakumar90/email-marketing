# MailForge — Architecture & Agent Handoff Guide

> **Audience**: AI coding agents and engineers picking up the repository (`https://github.com/lakshyakumar90/email-marketing.git`). Read this file alongside `AGENTS.md`, `IMPLEMENTATION_PLAN.md`, and `PROGRESS.md` before making changes.

---

## 1. Repository Map

```text
mailforge/
├── docker-compose.yml # PostgreSQL 16, Redis 7 (noeviction), Mailpit SMTP sink
├── turbo.json # Turborepo task graph (build, typecheck, test, dev)
├── AGENTS.md # Hard engineering invariants & official skills
├── IMPLEMENTATION_PLAN.md # Full architectural design & competitor benchmarks
├── PROGRESS.md # Current completion status & prioritized next tasks
├── packages/
│ ├── shared/ # Zod schemas, AES-256-GCM crypto, RFC-4180 CSV, warmup math
│ ├── db/ # Drizzle ORM modular schemas (core, campaigns, tracking) + init.sql + seed.ts
│ ├── email-engine/ # Personalizer, Spintax, Tracking Injector, 4-Stage Bot Classifier, RFC 8058, Hygiene
│ └── providers/ # Adapter Pattern: Gmail, Outlook Graph, Pooled SMTP, AWS SESv2 + DNS SPF/DMARC
└── apps/
 ├── api/ # NestJS REST API (Auth, Leads, Lists, Senders, Warmup, Templates, Campaigns, Unibox, Webhooks, Suppression)
 ├── worker/ # Standalone BullMQ runtime (4 modular processor files under src/processors/)
 ├── tracking-edge/ # Stateless HTTP tracking & RFC 8058 unsubscribe edge (src/handlers/)
 └── web/ # React 18 + Vite + Tailwind + shadcn/ui SPA (src/views/ + src/features/)
```

---

## 2. Hard Engineering Invariants

1. **Zero `OFFSET` Pagination**: Always use keyset cursor pagination (`WHERE id > $cursor ORDER BY id LIMIT $limit`) on `leads`, `campaign_recipients`, `tracking_events`, and `replies`.
2. **Encrypt All Sender Credentials**: Every OAuth token, SMTP password, or AWS secret MUST pass through `encryptSecret` / `decryptSecret` (AES-256-GCM) in `@mailforge/shared`.
3. **Deterministic Idempotent Jobs**: Never enqueue an `email-send` job without `jobId: send:${campaignId}:${leadId}` and the PostgreSQL unique index on `(campaign_id, lead_id)`.
4. **Provider Boundary**: Never import `nodemailer` or `@aws-sdk/client-sesv2` inside `apps/api` or `apps/worker` directly — always use `createEmailProvider()` from `@mailforge/providers`.
5. **Dual-Ledger Tracking**: Never discard bot or Apple MPP hits. Always classify through `classifyTrackingEvent` and persist both `human_*` and `bot_*` counts.
6. **Redis Eviction Policy**: BullMQ requires Redis `--maxmemory-policy noeviction` (already configured in `docker-compose.yml`).

---

## 3. Verification Commands

Run these after every change before committing:
```bash
npm install
npm run build # Verifies all 8 workspaces + Vite production bundle
npm run typecheck # Verifies strict TypeScript across 12 Turbo tasks
npm run test # Runs 22 Vitest unit & integration tests across 5 suites
```
