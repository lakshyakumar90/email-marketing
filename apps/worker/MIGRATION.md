# MailForge migration and rollback checklist

## Design before the first send

* Keep the public frontend, API and tracking hostnames registered to your organization. Example hostnames are mail.ophanimtechnologies.com, api.mail.ophanimtechnologies.com and track.ophanimtechnologies.com. Do not put provider addresses in production emails.
* Set DEFAULT_TRACKING_BASE_URL to the HTTPS tracking origin. Inventory sender_accounts.tracking_domain overrides and keep every historical hostname, route and TLS certificate available. Keep path and query strings intact. Bypass all CDN caching for tracking and unsubscribe URLs. Retain the domain for the lifetime of the messages.
* Store JWT_SECRET and CREDENTIALS_ENCRYPTION_KEY outside the VM in encrypted storage. Preserve exact values and all other auth secrets. Do not rotate signing keys during the move. Record WEB_URL, API_ORIGIN, DATABASE_URL, REDIS_URL, OAuth redirects, sender DNS, SNS topic mappings and return addresses. Never put credentials in source control.
* Back up PostgreSQL off-host, encrypt the backups, retain multiple restore points and test a full restore. Use private DB networking or a secure tunnel with verified TLS. Run Redis privately with persistent AOF, noeviction and restart supervision. Never copy a running PostgreSQL data directory to a different version.

## Rehearsal

1. Start before credits end. Budget for overlap, transfer charges and paid continuity. Use the same PostgreSQL major version where possible. Verify target privileges, extensions, collations, timezone, partition setup, storage, connection limits and TLS. Use application-compatible schema versions on both servers. Keep destination email workers off.
2. Restore a rehearsal dump to a separate empty target. Use restrictive permissions for the backup file, a matching PostgreSQL toolchain and PGSERVICE definitions with protected credentials. Example terminal commands follow.

    pg_dump --dbname=service=mf_source --format=custom --file=mailforge.dump
    pg_restore --list mailforge.dump
    pg_restore --dbname=service=mf_empty_target --exit-on-error --single-transaction --no-owner --no-privileges mailforge.dump

3. Recreate required roles, grants, ownership, extensions and database-level settings. Compare counts and sampled checksums per workspace and partition, including recipients, steps, replies, contact identities, suppressions, grants, mailbox send ledger, tracking events and all sequence counters. Verify decryption on test records without printing secrets. Test a previously generated link for a dummy recipient and confirm its original attribution, click target and opt-out.
4. For a large database, use a supported migration service with initial copy and continuous change capture. Confirm replica identity on updated/deleted tables, WAL retention, replication slots, schema and sequence handling, and partitioned tracking_events behavior before going live. Freeze schema changes until completion.

## Changeover

* VM only, same database. Start the new API and tracking origin against the same DB and Redis. Test health, preserve forwarded client addresses, switch the reverse proxy and drain the old origin. Transfer the worker and scheduler roles once. If moving Redis, pause producers and consumers, drain in-flight jobs, migrate persistent state and verify delayed jobs and idempotency records. Never start two independent queues for the same campaign.
* DB only. Stop dispatch, scheduling and worker writes. Drain external submissions and reconcile uncertain provider outcomes before retrying. Put the app into maintenance and account for every remaining writer, including webhooks, inbox sync, authentication, tracking, and unsubscribes. For a small offline move take a NEW final dump after writes stop and restore to an empty destination. For continuous replication wait for every committed change to apply, validate final positions and synchronize sequences before promotion.
* Both. Prefer separate changes. First perform the database migration, then change the VM using the same authoritative database. Keep a private temporary network route between environments if needed. Switch API, workers and tracking together to the new database, restarting connection pools. Keep old public routes forwarding to the current origin. No independent writes to both databases.
* Event continuity. MailForge currently has no durable migration buffer. If zero event gaps matter, provision and test a separate durable ingress before freezing any event writer. It must preserve signed URLs, original event IDs, timestamps, bot classification inputs and redirect destinations. Deduplicate replays, persist opt-outs before acknowledging them, replay suppression and replies before resuming sending, and reconcile webhook retries. A maintenance response can lose opens and clicks. DNS alone cannot prevent this.
* Test the original links and a fresh dummy campaign. Check login, counts, click redirects, tracking, replies, unsubscribe enforcement, daily quota and next scheduled job. Keep sending paused until verified. Monitor old-origin access and keep the old database read-only for rollback.
* Before any target writes, roll back by pointing all services back to the old database. After target writes, stop again and reconcile or reverse-replicate the new changes first. Rolling back to a stale snapshot can lose unsubscribes and duplicate sends. Delete old resources only after restoration and reconciliation are proven.
