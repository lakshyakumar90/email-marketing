# Release runbook

1. Run PowerShell 7 `./deploy/chimpmail/verify.ps1` from the repository. Stop on identity or access failures. Inspect existing instances, IPs and DNS before provisioning. Confirm Ubuntu, Sydney zone and USD 24 IPv4 bundle. Reuse only verified project infrastructure. The Sydney server already exists. Reuse chimpmail-production and chimpmail-ip.
2. From a reviewed clean release directory run `npm ci`, `npm run build`, `npm run typecheck`, `npm run test`. Build locally with `docker build -f deploy/chimpmail/Dockerfile -t chimpmail:RELEASE .` using a unique tag. Use docker save and verified SSH transfer of the archive, deploy/chimpmail runtime files and packages/db/sql, preserving paths under /opt/chimpmail. Exclude secrets and backups. Load with docker load on the server.
3. Under /opt/chimpmail/deploy/chimpmail as root, export CHIMP_IMAGE=chimpmail:RELEASE. Confirm docker compose config -q after secret generation. On a new host only use `sh first-install.sh`. Protect the credentials as described in CREDENTIALS_GUIDE.md. Check the custom domains before enabling traffic.
4. For updates run `flock -n /run/chimpmail.lock sh update.sh chimpmail:RELEASE`. This stops writers, saves the current API image as rollback, dumps the database and applies pending SQL. Failed operations leave writers stopped for inspection. Persist the chosen CHIMP_IMAGE in the protected .env after verification. Recreate the proxy if its configuration changed. Run `sh healthcheck.sh`, check external health and log in as both roles.
5. For schema-compatible application rollback use `sh rollback.sh schema-compatible` and pin the rollback image under a new release tag before another update. Never reverse SQL automatically. Roll back Pages separately to a compatible deployment.
6. From apps/web under the confirmed Wrangler binding run `wrangler pages deploy dist --project-name chimpmail --branch main --profile chimpmail`. Confirm Functions upload and production API_ORIGIN. Verify API calls through app.chimpmail.store with controlled fixtures before enabling users.
7. After commissioning, install maintenance.cron as /etc/cron.d/chimpmail owned by root with mode 0644 and LF endings. Check journal output and arrange external alerts and encrypted backup replication. Scheduling has not been enabled.

Use `docker compose restart api tracking worker` for an application restart and `docker compose logs --tail 100 worker` for diagnosis. Drain active work before changes. Do not use down with volume deletion.


## Operator access

From the original Windows account use PowerShell 7 with the deployment-specific host key store.

~~~powershell
$dir="$HOME/.ssh/chimpmail-sydney"
ssh -F NUL -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o "UserKnownHostsFile=$dir/hosts" -i "$dir/production" ubuntu@13.237.46.147
~~~

The SSH firewall allows only the provisioning address. If it changes update the single trusted /32 through the dedicated profile after checking identity. Preserve HTTP and HTTPS and keep database ports private. Run sudo -i before entering /opt/chimpmail/deploy/chimpmail. Docker Compose reads .env there. Never print docker compose config with secrets.
