#!/bin/sh
# Nightly backup of the alert database (reit-viz/docs/valuation-alerts-and-lists-plan.md, L0).
#
# Dumps every table in custom format, with the price tables' schema but not their rows: daily, weekly, monthly
# and hourly bars and dividends are 10 GB that FMP can give again (the worker downloads a missing history whole).
# Everything else is in it: alerts, the audit and trigger log, portfolios, Inbox channels and rules, Discord
# settings (app_documents), signal fires, listings.
#
# Run as root by /etc/cron.d/stockalert-db-backup (installed by .github/workflows/deploy-stack.yml) at 02:30 UTC.
# Keeps the newest 14 in /opt/backups/stockalert/nightly (mode 700: the dumps hold Discord webhooks).
# server-alert-backup.yml shows them and restores the newest into a throwaway database to prove it reads.
set -eu

NB=/opt/backups/stockalert/nightly
ENVF=/opt/stockalert/.env
KEEP=14
PRICE_TABLES="daily_prices weekly_prices monthly_prices hourly_prices dividends"

val() { grep -E "^$1=" "$ENVF" 2>/dev/null | tail -1 | cut -d= -f2- | tr -d "\"' \r" || true; }
PGU=$(val POSTGRES_USER); PGU=${PGU:-stockalertapp}
PGD=$(val POSTGRES_DB); PGD=${PGD:-stockalertapp}

umask 077
mkdir -p "$NB"
chmod 700 "$NB"

excl=""
for t in $PRICE_TABLES; do excl="$excl --exclude-table-data=public.$t"; done

TS=$(date -u +%Y%m%d-%H%M%S)
F="$NB/alert-db-$TS.dump"
# A dump that fails part-way stays a .part and never counts as one of the 14.
# shellcheck disable=SC2086
if docker exec stockalert-postgres pg_dump -U "$PGU" -d "$PGD" -Fc -Z 6 $excl > "$F.part"; then
  mv "$F.part" "$F"
  echo "$(date -u +%FT%TZ) dump ok: $(basename "$F"), $(du -h "$F" | cut -f1)"
else
  rm -f "$F.part"
  echo "$(date -u +%FT%TZ) dump FAILED" >&2
  exit 1
fi

# The newest $KEEP stay.
ls -1t "$NB"/alert-db-*.dump 2>/dev/null | tail -n +$((KEEP + 1)) | while read -r old; do rm -f "$old"; done
echo "$(date -u +%FT%TZ) kept: $(ls -1 "$NB"/alert-db-*.dump | wc -l)"
