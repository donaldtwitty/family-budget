#!/usr/bin/env bash
# Nightly database backup (run by /etc/cron.d/family-budget-backup). Keeps 30 days.
set -euo pipefail
cd /opt/family-budget
mkdir -p /var/backups/family-budget
STAMP=$(date +%F-%H%M)
OUT=/var/backups/family-budget/budget-$STAMP.sql.gz
docker compose -f docker-compose.prod.yml exec -T budget-db pg_dump -U budget -d budget --no-owner | gzip > "$OUT.tmp"
mv "$OUT.tmp" "$OUT"
chmod 600 "$OUT"
find /var/backups/family-budget -name 'budget-*.sql.gz' -mtime +30 -delete
echo "$(date -Is) backup ok: $OUT ($(du -h "$OUT" | cut -f1))"
