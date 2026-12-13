#!/bin/bash
# Proves that a Postgres backup in R2 can be restored (ADR-0018). Run by cron on the VM on the
# first of every month (installed by `make deploy`), or by hand:
#
#   /srv/riffscribe/stack/restore_check.sh                       # the newest backup
#   /srv/riffscribe/stack/restore_check.sh backups/<time>.dump   # a chosen one
#
# It downloads the dump from R2 (the off-site copy, not anything on this disk), restores it into
# a throwaway Postgres container with no network, compares every table's row count and the
# schema version with the live database, prints how long each step took, and removes the
# container and the dump. Nothing touches the live database except read-only counts, and no
# data leaves the VM: the output is table names and numbers only.
set -euo pipefail
export LC_ALL=C  # join needs both lists sorted the same way
cd "$(dirname "$0")"
dump="$PWD/restore-check.dump"
scratch=riffscribe-restore-check
cleanup() { rm -f "$dump"; docker rm -f "$scratch" >/dev/null 2>&1 || true; }
# Optional check-in (Healthchecks.io style): a URL in .env is called on success and with /fail
# on failure, so a backup that stops running or starts failing sends an email (ADR-0018).
ping_url=$(grep -E '^RESTORE_CHECK_PING_URL=' .env | cut -d= -f2- || true)
ping() { [ -z "$ping_url" ] || curl -fsS -m 10 --retry 3 -o /dev/null "$ping_url$1" || true; }
on_exit() { local status=$?; cleanup; if [ "$status" -eq 0 ]; then ping ""; else ping /fail; fi; }
trap on_exit EXIT
r2() { docker compose run --rm -T --no-deps -v "$PWD/backup_to_r2.py:/backup_to_r2.py:ro" api python /backup_to_r2.py "$@" 2>/dev/null; }
now() { date +%s; }

# Row count of every table, one "table count" line each, sorted.
COUNTS="select table_name || ' ' || (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I', table_name), false, true, '')))[1]::text
        from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1"
VERSION="select version_num from alembic_version"

start=$(now)
key=${1:-$(r2 list | tail -1 | cut -d' ' -f1)}
[ -n "$key" ] || { echo "FAIL: no backups in R2"; exit 1; }
r2 download "$key" > "$dump" || { echo "FAIL: could not download $key from R2"; exit 1; }
size=$(stat -c %s "$dump")
[ "$size" -gt 0 ] || { echo "FAIL: $key downloaded empty"; exit 1; }
downloaded=$(now)

docker run -d --rm --network none --name "$scratch" -e POSTGRES_USER=riffscribe \
  -e POSTGRES_PASSWORD=restore-check -e POSTGRES_DB=riffscribe postgres:16-alpine >/dev/null
until docker exec "$scratch" pg_isready -U riffscribe -d riffscribe -q 2>/dev/null; do sleep 1; done
sleep 2  # the image restarts Postgres once after its first-run setup
until docker exec "$scratch" pg_isready -U riffscribe -d riffscribe -q 2>/dev/null; do sleep 1; done
docker exec -i "$scratch" pg_restore -U riffscribe -d riffscribe --no-owner --exit-on-error < "$dump"
restored=$(now)

restored_counts=$(docker exec "$scratch" psql -U riffscribe -d riffscribe -Atc "$COUNTS" | sort)
live_counts=$(docker compose exec -T postgres psql -U riffscribe -d riffscribe -Atc "$COUNTS" | sort)
restored_version=$(docker exec "$scratch" psql -U riffscribe -d riffscribe -Atc "$VERSION")
live_version=$(docker compose exec -T postgres psql -U riffscribe -d riffscribe -Atc "$VERSION")

echo "backup:  $key ($size bytes)"
echo "schema:  restored $restored_version, live $live_version"
printf '%-24s %10s %10s\n' table restored live
join -a1 -a2 -e missing -o 0,1.2,2.2 <(echo "$restored_counts") <(echo "$live_counts") \
  | while read -r table r l; do printf '%-24s %10s %10s\n' "$table" "$r" "$l"; done
echo "time:    download $((downloaded - start)) s, restore $((restored - downloaded)) s, total $(($(now) - start)) s"

# Counts differ by whatever was written or deleted since the backup; a table that exists live
# but not in the backup means the backup is incomplete.
missing=$(join -v2 <(echo "$restored_counts") <(echo "$live_counts") | cut -d' ' -f1)
if [ "$(echo "$restored_counts" | grep -c .)" -eq 0 ]; then
  echo "FAIL: the restored database has no tables"; exit 1
elif [ -n "$missing" ]; then
  echo "FAIL: tables missing from the backup: ${missing//$'\n'/ }"; exit 1
fi
[ "$restored_version" = "$live_version" ] || echo "note: a migration ran after this backup"
echo "OK: $key restores"
