#!/usr/bin/env bash
# Runs ON the Vultr server (invoked by the sync-tickers-to-vultr workflow over SSH).
#
# APPEND-ONLY stock_metadata sync. Unlike sync_to_vultr_server.sh (which does a
# full pg_restore --clean and WIPES alerts/portfolios/Discord config), this only
# upserts the rows in the staging CSV via refresh_stock_universe.sql:
#   - inserts new symbols, refreshes fundamentals/RBICS on existing ones
#   - never deletes; preserves each row's exchange/country/asset_type/raw_payload
# It does NOT touch alerts, alert_audits, portfolios, app_documents, the .env, or
# restart the stack.
#
# Usage: sync_tickers_to_vultr_server.sh <DEPLOY_PATH> <RUN_ID>
# Expects (docker cp'd / scp'd into place first):
#   /tmp/korea_stage.csv            staging CSV
#   /tmp/refresh_stock_universe.sql upsert script (reads /tmp/stage.csv in-container)
set -uo pipefail
DEPLOY_PATH="${1:?deploy path required}"
RUN_ID="${2:-manual}"
cd "$DEPLOY_PATH"

count() {
  docker exec stockalert-postgres sh -c \
    'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc "select count(*) from stock_metadata"' \
    | tr -d '[:space:]'
}

echo "::group::Backup stock_metadata (safety, append-only sync)"
docker exec stockalert-postgres sh -c \
  'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -t stock_metadata -f /tmp/stock_metadata_pre.dump'
mkdir -p db_snapshot
docker cp stockalert-postgres:/tmp/stock_metadata_pre.dump \
  "db_snapshot/stock_metadata_pre_${RUN_ID}.dump"
ls -lh "db_snapshot/stock_metadata_pre_${RUN_ID}.dump"
echo "::endgroup::"

BEFORE=$(count)
echo "stock_metadata rows before: ${BEFORE:-0}"

echo "::group::Upsert staging CSV (add + update only)"
docker cp /tmp/korea_stage.csv stockalert-postgres:/tmp/stage.csv
set +e
docker exec -i stockalert-postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"' \
  < /tmp/refresh_stock_universe.sql
RC=$?
set -e
echo "psql exit code: $RC"
echo "::endgroup::"

AFTER=$(count)
echo "stock_metadata rows after: ${AFTER:-0}"

if [ "$RC" -ne 0 ]; then
  echo "ERROR: psql upsert failed (exit $RC); the transaction rolled back. Aborting."
  exit 1
fi
# Append-only: the row count must never drop. (Equal is fine — all rows already existed.)
if [ "${AFTER:-0}" -lt "${BEFORE:-0}" ]; then
  echo "ERROR: stock_metadata dropped from ${BEFORE} to ${AFTER}; aborting."
  exit 1
fi
echo "TICKER_SYNC_COMPLETE (before=${BEFORE} after=${AFTER})"
