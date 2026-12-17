#!/bin/sh
set -eu
cd "$(dirname "$0")"
test "$1" = schema-compatible
export CHIMP_IMAGE=chimpmail:rollback
docker image inspect "$CHIMP_IMAGE" >/dev/null
docker compose stop -t 120 worker api tracking
docker compose up -d --no-build --wait api tracking worker
sleep 10
sh healthcheck.sh
