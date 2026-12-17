# 16 December 2026

## Campaign and sender release — latest

The latest UI is deployed to [app.chimpmail.store](https://app.chimpmail.store) from Pages deployment [2141a15d](https://2141a15d.chimpmail.pages.dev). The API is running `chimpmail:continuous-final` in ap-southeast-2; its health endpoint returned 200. A PostgreSQL dump was verified before the API container was recreated. Eleven sender accounts are present and all are inactive. The two demo campaigns, one custom and one live-audience bulk, remain drafts. No verification or campaign-send action was triggered during smoke checks.

Signed-in Chrome checks passed for the sender page, both campaign listing and creation pages, and login branding/password visibility toggle. The sender page renders all 11 per-sender controls plus Verify all and Enable all with no browser errors. Build, typecheck and the workspace test suite passed. Vite still reports a JavaScript chunk above 500 kB.

**[Dashboard live](https://app.chimpmail.store). SES remains sandboxed.** The Sydney instance is running. [Pages](https://chimpmail.pages.dev) is published. [Deployment](https://e2bb4a15.chimpmail.pages.dev) includes the Function and headers. The root and dashboard fallback returned 200. API returned the intentional 503 on pages.dev. Chrome rendered the [desktop](evidence/pages-1440.png) and [mobile](evidence/pages-390.png) sign-in screen without horizontal overflow.

AWS STS confirmed account 733385857130. The correct region is ap-southeast-2. Sydney accepted the dedicated profile. Lightsail instance chimpmail-production uses Ubuntu 24.04.5 and static IPv4 13.237.46.147. The Sydney SES sandbox reports 200 messages per day and 1 per second. Both SES identities, DKIM and the root identity custom MAIL FROM are verified. SES SMTP accepted one mailbox simulator submission. No external recipients were contacted. Cloudflare Pages reports the custom domain active. Public DNS resolves through Cloudflare and Google. The Windows default resolver intermittently failed on some new records.

## Sydney production verification

The backend release chimpmail:sydney-683478bd was built on the server with Node 22, seven successful build tasks and a checksum-verified allowlisted source archive. Six services are running. Caddy serves HTTPS with direct DNS records for apex, www, api and track. Apex and www redirected to the dashboard. Both health endpoints returned 200 and the Pages API proxy returned private no-store responses.

The API and tracking health checks returned 200 over the private network. A malformed tracking token returned 400. Both production identities authenticated with status 201, retrieved sessions and listed leads, campaigns and lists. Member administration returned 200 for admin and 403 for executive. Foreign-origin logout returned 403. Both logouts invalidated the cookies and left zero sessions. Wrong passwords returned 401. Secure, HttpOnly, Strict and Max-Age attributes were present. No real senders were configured or messages sent.

PostgreSQL 16.16 has all 19 migration records and five partitions including default. A pre-bootstrap dump restored into a separate database and the test database was removed. Redis AOF every second and noeviction were verified. Daily local backups, ten-minute diagnostics and monthly partitions are in /etc/cron.d/chimpmail. Disk was 8% used. No queue failures were reported. No external alerts or recurring off-host transfer are configured.

## Earlier isolated rehearsal

| Evidence | Result |
|---|---|
| Isolated npm ci, build, typecheck and test | Passed. 50 tests across six suites. Web and DB have no Vitest tests. Vite reported a 524 kB JS bundle and a test shutdown warning. |
| Docker Node 22 and Compose | Image built, five backend services started. Caddy configuration validated separately. Final pool change was compiled and copied into the rehearsal worker. Rebuild before release. |
| PostgreSQL 16 | Fresh initialization and repeat run, 19 files through 019, four UTC months plus default, non-superuser application role. Dump restored with two identities. Legacy upgrade rehearsal passed against a disposable port and container. |
| Authentication and authorization | Both roles passed local login and logout, wrong password, session lookup, origin rejection and member-list restrictions. Service-level CSV, duplicate handling, isolation, qualification, reporting, export and reversal passed. |
| Tracking | Local GIF 200, redirect 302, malformed token 400, honeypot 204 classified as scanner, unsubscribe POST 200 and one suppression row. Synthetic signed IDs, no mail delivered. |
| Redis 7 and BullMQ 5.81.6 | Verified AOF everysec and noeviction. Two submissions with the same synthetic ID left one waiting job across restart. Worker survived a subsequent database restart after connection handling fix. |
| Operations | Backup and separate restore scripts passed. Health probe reported queue counts and flagged local disk at 98%. Linux host checks, cron, rollback, notification delivery and off-host recovery untested. |

Chrome verified both production sessions on the active dashboard, refresh, API reads, navigation and logout. Screenshots are under evidence/live-*.png. Admin analytics fits 390 and 1440 pixels. Real campaigns, inbox sync, full data workflows, external password reset delivery, invitations and production load are unverified.



