# MailForge master contacts and bulk sending plan

## Product rules

- Keep the existing Contacts & Lists experience and custom columns. Master Contacts is the default view and includes every contact assigned to the signed-in executive, regardless of ordinary list membership. Admins get a single workspace-wide view with filters for each executive and admin-owned contacts. Ordinary lists reference contacts without copying them.
- Email is the sole identity. Normalize whitespace and case consistently, preserving plus tags and provider-specific punctuation. Use one canonical email identity across the database and a unique workspace claim per identity. Only one executive can own that claim in a workspace. Independent workspaces can hold private contact records referencing the same identity, without shared profiles or visibility. Confirm whether exclusivity must extend across independent customer workspaces before implementing that policy.
- Treat the main client as a verified, explicitly configured workspace recipient with a dedicated handoff inbox. Admins configure routing and audit events. A missing route holds the handoff safely and stops outreach.
- A live master-audience campaign enrolls eligible contacts added later. The campaign must be explicitly started. Imports alone never start sending. Preserve snapshot campaigns.
- Use a rolling 24-hour quota per physical mailbox across campaigns and replies. At 200 mailboxes with five sends each, capacity is 1,000 per rolling day before other traffic or downtime. A 50,000-recipient backlog takes about 50 days at sustained full capacity.

## 1. Contact identity, migration and authorization

1. Inventory existing normalized-email collisions, owners, list memberships, queued recipients, reply history and qualified contacts. Review conflicting ownership before merging and preserve send history.
2. Introduce a unique canonical email identity table and a unique workspace plus identity constraint on contacts. Keep contact fields, enrichment and map data on workspace-scoped records. Roll out schema, backfill with indexed batches, deploy transactional writes, verify constraints, and retire obsolete identity logic after verification.
3. Implement Master Contacts as an indexed ownership query with 50-row keyset pages and server-side filters. Import and manual creation assign executives to their own contact scope. Administrators can choose the intended owner. Ownership transfers reconcile list access and stop stale pending outreach transactionally.
4. Enforce Better Auth session, workspace, role, ownership and grants across CRUD, search, list membership, campaign recipients, replies, maps/enrichment, reports, downloads and workers. Revocation and account disable must take effect on stale sessions and queued work. Preserve executive export denial. Never disclose another owner's identity or contact details in duplicate errors.

## 2. Streaming imports and live audiences

1. Reuse private staged uploads with preview and confirmation. Apply syntax checks, email normalization, bounded DNS checks and retries, suppression and duplicate detection. Distinguish inconclusive DNS in the row report. DNS verifies mail configuration at the domain level.
2. Commit contact creation, ownership, report status and a durable enrollment event in bounded transactions. Prefer the database constraint for concurrent duplicate protection. Repeat confirmation or restart without duplicate contacts or results.
3. Consume events in batches using durable checkpoints. Respect workspace, campaign owner, audience, contact eligibility and suppression. Enforce a unique campaign/contact recipient and preserve historical attempts during reprocessing.
4. Running campaigns enroll and send eligible contacts. Paused campaigns preserve their backlog without sending. Cancelled campaigns neither enroll nor send. An empty live campaign waits for later imports. Expose import progress, enrollment counts and campaign wait reasons.

## 3. Mailbox rotation, scheduling and recovery

1. Reuse PostgreSQL's send ledger and BullMQ dispatch. Resolve aliases and grants to the same physical mailbox identity so they share the cap. Pick an eligible mailbox with fair rotation and atomically reserve quota immediately before provider handoff. Account for reply traffic, provider cooldowns and revoked grants.
2. Use bounded workers and per-owner scheduling fairness. Keep a limited number of ready jobs in Redis regardless of backlog size. Store cooldowns and next wake-up times durably in PostgreSQL, with deterministic BullMQ job IDs and a periodic reconciler to repair missing wake-ups after restart.
3. When all mailboxes are full, enter quota wait until the earliest slot becomes available. Reevaluate ownership, qualification, suppression, pause and cancellation immediately before send. Keep network calls outside long transactions.
4. Retry confirmed transient failures with backoff. Reconcile ambiguous provider failures before retrying, using stable Message-IDs and durable attempt state. Expose backlog, progress, wait time and failure counts.

## 4. Interested leads

1. Add a verified client role or scoped client grant and inbox. In the qualification transaction, record the destination and audit history, remove the contact from executive surfaces and stop pending outreach. Recheck delayed jobs at execution.
2. Limit client access to routed qualified records. Make repeated qualification, notification and recovery idempotent. Provide admin audit and routing controls and require explicit reenrollment after reversal. Record sends already handed to a provider separately from unsent work.

## 5. Bulk acceptance and rollout

| Scenario | Required result |
|---|---|
| Authentication and isolation | Browser and direct API checks with two executives, an admin, a client and a second workspace. Cover maps, contacts, lists, stale links, report downloads, disabled sessions, grant revocation and pending jobs. |
| Email-only uniqueness | Concurrent manual creates and imports of the same case/space variants yield one workspace contact and no metadata leak. Matching names with different emails stay distinct. |
| Streaming scale | 10,000- and 50,000-row uploads with suppression, duplicates, DNS failures and retries. Check reports, bounded memory, resume and exact enrollment counts. |
| Full dispatch scale | 200 synthetic mailboxes at five each and 50,000 eligible recipients. Use a controlled clock for all rolling windows, plus a smaller real-time wake-up test. Check 1,000 deliveries in the initial window, no cap violations, automatic resume, unique Message-IDs and final delivery count. |
| Concurrent user load | 10–20 owners with thousands of recipients each. Exercise caps of 5, 10 and 15, campaign/reply contention, shared mailbox grants and tenant fairness. |
| Live changes | Import during active sending, quota wait and pause. Verify exactly-once enrollment and that cancelled campaigns stay cancelled. Qualify during dispatch and verify client visibility, audit and removal from executive views. |
| Failure recovery | Restart workers and Redis, lose delayed jobs, inject confirmed SMTP failures and ambiguous acknowledgements. Verify durable wake-ups, retry policy and no duplicated deliveries. |
| Release | Run migrations against a production-shaped copy, workspace build, type checks, suites and browser flows. Use PostgreSQL, Redis and Mailpit or a local SMTP sink with synthetic recipients. Capture latency, throughput, queue depth, memory and recovery time. |

Implement in this order. First settle tenant exclusivity and client routing. Then deliver identity and isolation, followed by client handoff, live enrollment, and mailbox rotation. Gate rollout on reproducible bulk acceptance. Enable live audiences per workspace with a pause control, and verify a constrained pilot before expanding.
