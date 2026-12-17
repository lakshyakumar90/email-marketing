#!/bin/sh
set -eu
psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 <<'SQL'
\getenv pass APP_DB_PASSWORD
CREATE ROLE mailforge LOGIN PASSWORD :'pass';
CREATE DATABASE mailforge OWNER mailforge;
SQL
sh /migrate.sh
