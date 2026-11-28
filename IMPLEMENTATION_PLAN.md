# MailForge — Implementation Plan & System Architecture

> **Purpose**: Master engineering blueprint for MailForge, a multi-sender email marketing and cold outreach platform engineered to scale from **100K to 1M+ monthly sends** without inflated bot/proxy tracking metrics.

---

## 1. Competitor Teardown & Architectural Lessons

| Platform | Core Sending Model | Warmup & Deliverability | Reply Tracking | Architectural Takeaway |
| :--- | :--- | :--- | :--- | :--- |
| [Instantly.ai](https://instantly.ai/blog/best-ai-sdr-tools-platforms-2026/) | Unlimited Gmail, M365, and SMTP accounts with inbox rotation | 4.2M+ account warmup network (5 → 15 → 30/day over 2 weeks), ESP matching | Centralized [Unibox](https://stamina.io/blog/we-tried-5-salesforge-alternatives-%E2%80%94-here%E2%80%99s-what-actually-works) + webhooks | Never bind a campaign to one inbox; rotate across a sender pool with per-inbox daily caps |
| [Smartlead.ai](https://www.smartlead.ai/blog/the-sales-first-ai-email-marketing-software) | Unlimited mailboxes + dedicated IP servers + multi-step sequences | [Portfolio warmup](https://www.smartlead.ai/blog/email-warm-up-guide) with health scores, SPF/DKIM/DMARC checks, continuous warmup | Master Inbox with auto-pause on reply | Reply rate is a stronger deliverability signal than raw open rate |
| [Listmonk](https://listmonk.app/) (OSS) | Single-binary Go multi-SMTP queue (7M+ email campaigns) | External relays (AWS SES, Postmark, SMTP) | Broadcast-only (no two-way Unibox) | PostgreSQL + [JSONB SQL segmentation](https://listmonk.app/docs/querying-and-segmentation/) scales cleanly past millions of leads |
| [Quickly](https://github.com/AbdelftahZowail/Quickly) (OSS) | Self-hosted Gmail & M365 cold outreach + DNS provider matching | Routes Google leads via Google inboxes, M365 via M365 | Real-time Unibox with AI reply classification | Automated OOO/unsubscribe classification keeps Unibox actionable |

---

## 2. Tech Stack Verdicts

- **Monorepo**: **Turborepo** (`apps/web`, `apps/api`, `apps/worker`, `apps/tracking-edge`, `packages/shared`, `packages/db`, `packages/email-engine`, `packages/providers`).
- **Frontend (`apps/web`)**: **React 18 + Vite + TypeScript + Tailwind CSS + shadcn/ui** (chosen over Next.js because an authenticated internal marketing workspace needs zero SSR/SEO and benefits from fast client-side editors and virtualized tables).
- **Backend (`apps/api`)**: **NestJS** modular monolith with Zod validation, scrypt + HS256 JWT auth, and clean Controller → Service → Drizzle DB separation.
- **Background Workers (`apps/worker`)**: **Standalone BullMQ + Redis 7 (`--maxmemory-policy noeviction`)** running completely outside the HTTP server so campaigns, warmup ticks, CSV imports, and reply sync continue reliably even when the browser/UI is closed.
- **Database (`packages/db`)**: **PostgreSQL 16 + Drizzle ORM** — strict relational integrity for M:N `leads <-> lists`, `JSONB` with GIN index for arbitrary custom lead attributes, and **monthly declarative range partitioning** on `tracking_events`.
- **Tracking Edge (`apps/tracking-edge`)**: Stateless HTTP edge service handling open pixels, click redirects, honeypot trap links, and RFC 8058 one-click unsubscribes independently of the main API.

---

## 3. Solving Fake Opens & Fake Clicks (4-Stage Bot/MPP Pipeline)

Raw pixel/link trackers get polluted by [Apple Mail Privacy Protection (MPP)](https://www.zoho.com/blog/marketingautomation/bot-filtering-and-apple-mpp.html) prefetching images and enterprise gateways like [Microsoft Defender Safe Links](https://learn.microsoft.com/en-us/defender-office-365/safe-links-about), Mimecast, and Proofpoint crawling every link within seconds of delivery.

MailForge separates raw audit logs from human metrics via a deterministic 4-stage pipeline in `packages/email-engine/src/bot-classifier.ts`:
1. **Honeypot Invisible Link (`/t/hp/:token`)**: Injects a zero-height hidden anchor (`display:none;max-height:0;opacity:0`). Humans never click it; security scanners crawl every `href` and taint that `recipientId` in Redis (`hp:{rid}`) and PostgreSQL.
2. **Sub-5-Second Timing & 2-Second Burst Correlation**: Flags opens/clicks firing `< 5,000ms` after `delivered_at` or `>= 3` link clicks within a 2-second burst (`burst:{rid}`).
3. **Header, User-Agent & Proxy IP Fingerprinting**: Detects `HEAD` preflights, `Microsoft-Defender-SafeLinks`, `Mimecast`, `Proofpoint`, `GoogleImageProxy`, and Apple MPP proxy IPs (`17.0.0.0/8` + bare `Mozilla/5.0`).
4. **Dual Event Ledger**: Stores every event with `classification: 'human' | 'mpp_proxy' | 'security_scanner'` and `bot_reason`, updating separate `human_open_count` / `bot_open_count` and `human_click_count` / `bot_click_count` rollups on `campaigns`.

---

## 4. Core Capabilities & Production Safeguards

- **Leads & M:N Lists**: Full CRUD, dynamic `custom_fields` JSONB, RFC-4180 CSV parser/exporter, 5,000-row batched upserts, pre-send disposable/role/MX email hygiene, and zero-`OFFSET` keyset cursor pagination.
- **Multi-Provider Sending (`packages/providers`)**: Unified `EmailProviderAdapter` interface implemented by `GmailApiAdapter`, `OutlookGraphAdapter`, `SmtpAdapter` (pooled Nodemailer), and `AwsSesAdapter` (SESv2 + Configuration Sets + [Amazon SNS webhooks](https://docs.aws.amazon.com/ses/latest/dg/event-publishing-retrieving-sns-examples.html)). All credentials encrypted at rest with **AES-256-GCM**.
- **Custom Warmup Plans**: Shared or per-sender day-wise ramp schedules (e.g., Day 1: 5 → Day 30: 50) enforced atomically in Redis (`sender:{id}:sent:{YYYY-MM-DD}`) before BullMQ dispatches any email; nightly repeatable job increments `warmup_day`.
- **Dual-Mode Email Builder & Personalization**: Visual Block Builder (headings, text, hero images, styled CTAs, dividers, brand/canvas color pickers) + Raw HTML/AI Code Mode, supporting deterministic Spintax (`{Hi|Hello|Hey}`) and merge tags (`{{first_name | default: "there"}}`, `{{business_name}}`, `{{business_slug}}`, `{{domain}}`, `{{custom.*}}`).
- **Compliance & Sequences**: Gmail/Yahoo 2024+ **RFC 8058 One-Click `List-Unsubscribe`** headers + `/t/u/:token` handler, global workspace Do-Not-Contact (`suppression_entries`) blocking emails and `@domain.com` rules, business-hours send-window deferral, and `campaign_steps` schema for multi-step follow-ups & A/B variants.
- **Unibox Reply Tracking**: Injects deterministic RFC 5322 `Message-ID: <mf-{recipientId}-{rand}@{domain}>`, matches inbound `In-Reply-To` / `References` headers to `campaign_recipients`, auto-pauses follow-ups, and supports threaded replies directly from the original sender account.

---

## 5. AI Coding Agent Skills Setup

Install these verified skills when continuing development with AI coding agents:
```bash
npx skills add pbakaus/impeccable
npx skills add shadcn-ui/ui --skill shadcn-context
npx skills add vercel/turborepo --skill turborepo
npx skills add vercel-labs/agent-skills --skill vercel-react-best-practices
npx skills add supabase/agent-skills
```
Run `npx impeccable detect http://localhost:5173` against the Vite dev server to audit contrast, spacing, and visual polish.

---

## 6. 7-Phase Execution Roadmap

1. **Phase 1**: Turborepo foundation, Docker Compose (PostgreSQL 16, Redis 7 `noeviction`, Mailpit), Drizzle schema + partitioned `tracking_events`, `AGENTS.md`.
2. **Phase 2**: Leads, M:N Lists, RFC-4180 streaming CSV import/export, cursor pagination.
3. **Phase 3**: Multi-provider encrypted adapters (Gmail, Outlook, SMTP, AWS SES), DNS SPF/DMARC checker, custom day-wise warmup engine.
4. **Phase 4**: Dual-mode Template Studio (Visual Block Builder + Raw HTML), merge tags, spintax, live preview.
5. **Phase 5**: Campaign engine, BullMQ dispatcher & rate-limited sender workers, suppression filtering, A/B & sequence schema.
6. **Phase 6**: Tracking Edge (`/t/o`, `/t/c`, `/t/hp`, `/t/u`), 4-stage bot/MPP filter, AWS SES SNS bounce/complaint webhooks.
7. **Phase 7**: Unibox reply sync & threaded responder, Analytics KPI dashboard, automated tests, and production hardening.
