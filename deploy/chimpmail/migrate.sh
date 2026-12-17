#!/bin/sh
set -eu
# Run inside postgres. Normalize line endings before hashing.
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
{
cat <<'SQL'
BEGIN;
SET LOCAL lock_timeout = '10s';
SELECT pg_advisory_xact_lock(465301);
DO $$
BEGIN
 IF to_regclass('public.deployment_history') IS NULL AND
    EXISTS (SELECT FROM pg_tables WHERE schemaname='public') THEN
    RAISE EXCEPTION 'Untracked database. Inspect schema and backup before adoption';
 END IF;
END $$;
CREATE TABLE IF NOT EXISTS deployment_history(filename text PRIMARY KEY, digest text NOT NULL, applied timestamptz DEFAULT now());
SQL
for f in /schema/init.sql /schema/[0-9]*.sql; do
  name=$(basename "$f")
  hash=$(tr -d '\r' < "$f" | sha256sum | cut -d' ' -f1)
  echo "SELECT EXISTS(SELECT FROM deployment_history WHERE filename='$name' AND digest='$hash') AS done \gset"
  echo '\if :done'
  echo '\else'
  echo "INSERT INTO deployment_history(filename,digest) VALUES ('$name','$hash');"
  tr -d '\r' < "$f" | sed '/^BEGIN;$/d;/^COMMIT;$/d'
  echo
  echo '\endif'
done
cat <<'SQL'
SET LOCAL timezone='UTC';
DO $$
DECLARE m date;
BEGIN
 FOR i IN 0..3 LOOP
   m := date_trunc('month',now()) + make_interval(months=>i);
   EXECUTE format('CREATE TABLE IF NOT EXISTS %I PARTITION OF tracking_events FOR VALUES FROM (%L) TO (%L)',
     'tracking_events_'||to_char(m,'YYYY_MM'),m,m+interval '1 month');
 END LOOP;
END $$;
COMMIT;
SQL
} > "$tmp"
psql -X -q -v ON_ERROR_STOP=1 -U mailforge -d mailforge -f "$tmp"
