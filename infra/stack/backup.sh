#!/bin/bash
# Nightly Postgres backup to R2 (ADR-0010, ADR-0018), run by cron on the VM
# (/etc/cron.d/riffscribe-backup, installed by `make deploy`). The dump is written to the VM's
# disk first and only uploaded if pg_dump succeeded, so a failed dump never replaces a good one
# in R2.
set -euo pipefail
cd "$(dirname "$0")"
dump="$PWD/backup.dump"  # in the stack folder, which the ubuntu user owns
# Optional check-in (Healthchecks.io style): a URL in .env is called on success and with /fail
# on failure, so a backup that stops running or starts failing sends an email (ADR-0018).
ping_url=$(grep -E '^BACKUP_PING_URL=' .env | cut -d= -f2- || true)
ping() { [ -z "$ping_url" ] || curl -fsS -m 10 --retry 3 -o /dev/null "$ping_url$1" || true; }
on_exit() { local status=$?; rm -f "$dump"; if [ "$status" -eq 0 ]; then ping ""; else ping /fail; fi; }
trap on_exit EXIT
r2() { docker compose run --rm -T --no-deps -v "$PWD/backup_to_r2.py:/backup_to_r2.py:ro" api python /backup_to_r2.py "$@"; }

docker compose exec -T postgres pg_dump -U riffscribe -d riffscribe --format=custom > "$dump"
r2 upload < "$dump"
r2 prune
