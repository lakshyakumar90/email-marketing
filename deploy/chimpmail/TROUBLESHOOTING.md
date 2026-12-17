# Troubleshooting

- Use account 733385857130 in ap-southeast-2. The earlier Mumbai policy denial does not affect Sydney. Do not switch profiles. Repeat verify.ps1.
- For Cloudflare 403, use a token scoped to chimpmail.store with DNS Edit and Zone Settings Read. Request write access for settings only if actually required. Check DNS before adding any records.
- For a 503 on pages.dev, forwarding is intentionally unavailable there. Check app.chimpmail.store and API_ORIGIN. Verify /api/v1/health on API and /health on tracking.
- For a failed database start, inspect `docker compose logs --tail 80 postgres`. Confirm LF shell files. If initial role and database creation succeeded but migrations failed on an empty database, inspect state then run `docker compose exec -T postgres sh /migrate.sh`. A pre-existing untracked schema or changed digest requires manual review and a backup.
- For queue delays inspect `sh healthcheck.sh`, Redis memory and failed counts. Never flush Redis or change eviction. Review `journalctl -t chimpmail-health`. The probe reports a nonzero result at 85% disk use. It does not deliver external alerts.
- For failed invitation or reset delivery, verify SMTP configuration with an isolated sink. The reset route intentionally hides delivery failure. Never log tokens or full environment output.


