#!/bin/sh
set -eu
cd "$(dirname "$0")"
umask 077
mkdir -p backups
file=backups/$(date -u +%Y%m%dT%H%M%SZ)-$$.dump
docker compose exec -T postgres pg_dump -U mailforge -Fc mailforge > "$file.partial"
docker compose exec -T postgres pg_restore -l < "$file.partial" >/dev/null
mv "$file.partial" "$file"
echo "$file"
find backups -name '*.dump' -type f -mtime +13 -delete
