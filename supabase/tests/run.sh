#!/usr/bin/env bash
# Prueba la migración en un Postgres temporal. Requiere los binarios de Postgres 15+.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
bin="${PG_BIN:-$(pg_config --bindir)}"
tmp="$(mktemp -d)"
trap '"$bin/pg_ctl" -D "$tmp/db" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$tmp"' EXIT
"$bin/initdb" -D "$tmp/db" -U postgres -E UTF8 >/dev/null
"$bin/pg_ctl" -D "$tmp/db" -o "-c listen_addresses='' -k $tmp" -l "$tmp/log" -w start >/dev/null
run() { "$bin/psql" -h "$tmp" -U postgres -v ON_ERROR_STOP=1 -q -o /dev/null "$@"; }
run -f "$here/stubs.sql"
for f in "$here"/../migrations/*.sql; do run -1 -f "$f"; done
run -f "$here/rules.sql"
echo "Todas las reglas pasan"
