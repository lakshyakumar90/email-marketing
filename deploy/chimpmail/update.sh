#!/bin/sh
set -eu
cd "$(dirname "$0")"
test -s .env
export CHIMP_IMAGE="${1:?Supply a locally loaded, unique release image tag}"
case "$CHIMP_IMAGE" in chimpmail:*) ;; *) exit 1;; esac
docker image inspect "$CHIMP_IMAGE" >/dev/null
old=$(docker inspect --format '{{.Image}}' "$(docker compose ps -q api)")
docker image tag "$old" chimpmail:rollback
docker compose stop -t 120 worker api tracking
sh backup.sh
docker compose exec -T postgres sh /migrate.sh
docker compose up -d --no-build --wait api tracking worker
sleep 10
sh healthcheck.sh
