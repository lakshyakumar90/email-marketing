#!/bin/sh
set -eu
cd "$(dirname "$0")"
docker compose exec -T postgres psql -U mailforge -d mailforge -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
SET LOCAL lock_timeout='10s';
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
