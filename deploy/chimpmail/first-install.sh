#!/bin/sh
set -eu
cd "$(dirname "$0")"
umask 077
if [ ! -e .env ]; then
  if docker volume inspect chimpmail_db >/dev/null 2>&1; then
    echo 'Existing volume. Recover original secrets first.' >&2
    exit 1
  fi
  set -C
  for key in POSTGRES_PASSWORD APP_DB_PASSWORD BETTER_AUTH_SECRET JWT_SECRET CREDENTIALS_ENCRYPTION_KEY; do
    value=$(openssl rand -hex 32)
    printf '%s=%s\n' "$key" "$value"
  done > .env
fi
chmod 600 .env
docker compose config -q
docker image inspect "${CHIMP_IMAGE:-chimpmail:local}" >/dev/null
docker compose up -d --wait postgres redis
count=$(docker compose exec -T postgres psql -U mailforge -Atc 'select count(*) from workspaces')
if [ "$count" = 0 ]; then
  install -d -m 700 /root/chimpmail-initial
  docker compose run --rm --no-deps --user 0:0 -v /root/chimpmail-initial:/run/initial api node deploy/chimpmail/bootstrap.cjs
else
  linked=$(docker compose exec -T postgres psql -U mailforge -Atc "
    SELECT count(distinct u.email) FROM users u JOIN workspaces w ON w.id=u.workspace_id
    JOIN auth_users a ON a.id=u.auth_user_id AND a.email=u.email
    JOIN auth_accounts c ON c.\"userId\"=a.id
    WHERE w.slug='chimpmail' AND a.\"emailVerified\" AND u.disabled_at IS NULL
    AND c.\"providerId\"='credential' AND length(c.password)>0
    AND (u.email,u.role) IN (('admin@chimpmail.store','admin'),('gaurav@chimpmail.store','executive'))")
  test "$linked" = 2 || { echo 'Existing installation needs manual account review'; exit 1; }
fi
docker compose up -d --no-build --wait
sleep 10
sh healthcheck.sh
