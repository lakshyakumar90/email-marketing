#!/bin/sh
set -eu
cd "$(dirname "$0")"
test -s "$1"
db=restore_check_$(date +%s)
docker compose exec -T postgres createdb -U postgres -O mailforge "$db"
docker compose exec -T postgres pg_restore -U mailforge --exit-on-error -d "$db" < "$1"
docker compose exec -T postgres psql -U mailforge -d "$db" -c 'SELECT count(*) FROM deployment_history'
echo "Restored to separate database $db. Inspect before any cutover."
