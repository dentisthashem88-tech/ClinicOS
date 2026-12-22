#!/usr/bin/env bash
# Restore test: decrypts the backup just made and restores it into a throwaway PostgreSQL on the runner,
# then compares every table's restored row count with the rows in the backup.
# It never connects to production. The repository is public, so logs never show names, row values or row counts.
# Usage: PASS=... restore_test.sh <backup.sql.gz.gpg> [postgres bin dir]
set -euo pipefail
FILE=$1; BIN=${2:-/usr/lib/postgresql/17/bin}
W=$(mktemp -d); chmod 755 "$W"
as_pg() { if [ "$(id -u)" = 0 ]; then su postgres -s /bin/bash -c "$*"; else bash -c "$*"; fi; }
cleanup() { as_pg "$BIN/pg_ctl" -D "$W/pg/data" stop -m immediate >/dev/null 2>&1 || true; rm -rf "$W"; }
trap cleanup EXIT
fail() { echo "::error::Restore test FAILED: $1"; exit 1; }

gpg --batch --yes --quiet --pinentry-mode loopback --passphrase "$PASS" -d "$FILE" 2>/dev/null > "$W/db.sql.gz" || fail "could not decrypt the backup"
gunzip -t "$W/db.sql.gz" 2>/dev/null || fail "the backup file is damaged"
gunzip -c "$W/db.sql.gz" > "$W/db.sql"
echo "1/4 decrypted"

mkdir "$W/pg"; if [ "$(id -u)" = 0 ]; then chown postgres "$W/pg"; fi
as_pg "$BIN/initdb" -D "$W/pg/data" -U postgres -E UTF8 --locale=C.UTF-8 --auth=trust >/dev/null 2>&1 || fail "could not create the test database"
as_pg "$BIN/pg_ctl" -D "$W/pg/data" -l "$W/pg/log" -o "'-p 5499 -k $W/pg -c listen_addresses='" -w start >/dev/null || fail "could not start the test database"
q() { "$BIN/psql" -X -q -h "$W/pg" -p 5499 -U postgres -d postgres -v ON_ERROR_STOP=1 -v VERBOSITY=sqlstate "$@"; }

# What Supabase provides and the dump leaves out: roles and extensions. The dump creates its own schemas.
q >/dev/null <<'SQL'
do $$ declare r text; begin
  foreach r in array array['anon','authenticated','service_role','authenticator','dashboard_user','supabase_admin','supabase_auth_admin','supabase_storage_admin'] loop
    execute format('create role %I', r);
  end loop; end $$;
drop schema public;
create schema extensions;
create extension pgcrypto schema extensions;
create extension "uuid-ossp" schema extensions;
SQL
grep -q '^CREATE SCHEMA public;' "$W/db.sql" || q -c 'create schema public' >/dev/null
echo "2/4 test database ready"

# Only the error code and line number are shown, because full messages can contain patient data.
q -f "$W/db.sql" >/dev/null 2>"$W/err" || fail "the backup did not restore ($(grep -aoE 'db\.sql:[0-9]+: ERROR: +[0-9A-Z]{5}' "$W/err" | head -1))"
echo "3/4 restored"

awk '!c && /^COPY [a-z_]+\.[^ ]+ \(.*\) FROM stdin;$/ {t=$2; n=0; c=1; next} c && $0=="\\." {print t, n; c=0; next} c {n++}' "$W/db.sql" > "$W/rows"
grep -q '^public\.patients ' "$W/rows" && grep -q '^public\.clinics ' "$W/rows" && grep -q '^auth\.users ' "$W/rows" || fail "main tables are missing from the backup"
bad=0; tables=0; total=0
while read -r t n; do
  got=$(q -At -c "select count(*) from $t" </dev/null)
  tables=$((tables+1)); total=$((total+n))
  [ "$got" = "$n" ] || { echo "row count differs: $t"; bad=1; }
done < "$W/rows"
[ "$bad" = 0 ] || fail "some tables did not restore completely"
[ "$total" -gt 0 ] || fail "the backup has no rows"
[ "$(q -At -c "select count(*) from pg_class where relnamespace='public'::regnamespace and relkind='r' and not relrowsecurity")" = 0 ] || fail "a table came back without row level security"
echo "4/4 all $tables tables came back complete, with protection on"
echo "Restore test PASSED"
