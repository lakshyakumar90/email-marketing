# Target architecture

The production server is chimpmail-production in ap-southeast-2a. Ubuntu 24.04.5 LTS runs at 13.237.46.147. Port 22 accepts the operator address only. Ports 80 and 443 are public.

~~~mermaid
flowchart LR
 Browser --> Pages
 Pages -->|same origin API proxy| Caddy
 Receivers --> Caddy
 Caddy --> NestJS
 Caddy --> Tracking
 NestJS --> PostgreSQL
 NestJS --> Redis
 Tracking --> PostgreSQL
 Tracking --> Redis
 Worker --> Redis
 Worker --> PostgreSQL
~~~

The active medium_3_2 Ubuntu LTS IPv4 Lightsail server is provisioned with 4 GB, two vCPUs and 80 GB disk. Confirm the actual bundle before purchase. Require static IP, TCP 80/443, key-only SSH restricted to operator IP, time sync, security updates and monitored disk usage. No database or queue host ports.

Compose caps API, worker and tracking at 512 MiB each, Caddy at 128 MiB, PostgreSQL at 1 GiB and Redis at 512 MiB. Redis uses 256 MiB maxmemory, noeviction and AOF every second. Monitor rejected writes and pending jobs. PostgreSQL uses 12 connections per application pool and 192 MiB shared buffers. Named volumes retain data, AOF and TLS state. Load capacity remains unmeasured.

The worker runs dispatch, reconciliation, sending, CSV import, inbox sync and scheduled warmup. Keep real senders disconnected until release acceptance. Deterministic send IDs use hyphens in current source. Never change IDs with jobs outstanding.

