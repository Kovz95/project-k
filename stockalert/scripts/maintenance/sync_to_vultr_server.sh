#!/usr/bin/env bash
# Runs ON the Vultr server (invoked by the sync-db-to-vultr workflow over SSH).
# 1) backs up the server's current DB, 2) restores the local snapshot
# (full overwrite), 3) sets DISCORD_SEND_ENABLED=true in the server .env,
# 4) recreates the stack. Uses the postgres container's own POSTGRES_USER/DB.
#
# Usage: sync_to_vultr_server.sh <DEPLOY_PATH> <RUN_ID>
set -uo pipefail
DEPLOY_PATH="${1:?deploy path required}"
RUN_ID="${2:-manual}"
cd "$DEPLOY_PATH"

echo "::group::Backup current Vultr DB (safety)"
docker exec stockalert-postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -f /tmp/vultr_pre_restore.dump'
mkdir -p db_snapshot
docker cp stockalert-postgres:/tmp/vultr_pre_restore.dump "db_snapshot/vultr_pre_restore_${RUN_ID}.dump"
ls -lh "db_snapshot/vultr_pre_restore_${RUN_ID}.dump"
echo "::endgroup::"

echo "::group::Restore local snapshot (overwrite)"
docker cp /tmp/stockalert_full.dump stockalert-postgres:/tmp/restore.dump
set +e
docker exec stockalert-postgres sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --clean --if-exists --no-owner --no-acl /tmp/restore.dump'
RC=$?
set -e
echo "pg_restore exit code: $RC (non-zero is usually ignorable with --clean; verifying via row counts)"
echo "::endgroup::"

echo "::group::Verify restore"
CNT=$(docker exec stockalert-postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc "select count(*) from stock_metadata"' | tr -d '[:space:]')
echo "stock_metadata rows on server: $CNT (expected ~10673)"
if [ "${CNT:-0}" -lt 10000 ]; then echo "ERROR: restore looks wrong; aborting before env/restart."; exit 1; fi
docker exec stockalert-postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc "select count(*) from information_schema.columns where table_name='"'"'alert_audits'"'"' and column_name='"'"'is_mixed_timeframe'"'"'"' | sed "s/^/is_mixed_timeframe column present (1=yes): /"
echo "::endgroup::"

echo "::group::Set DISCORD_SEND_ENABLED=true in server .env"
if grep -q '^DISCORD_SEND_ENABLED=' .env; then
  sed -i 's/^DISCORD_SEND_ENABLED=.*/DISCORD_SEND_ENABLED=true/' .env
else
  echo 'DISCORD_SEND_ENABLED=true' >> .env
fi
grep '^DISCORD_SEND_ENABLED=' .env
echo "::endgroup::"

echo "::group::Recreate stack (pick up env + reconnect to restored DB)"
docker-compose up -d
docker-compose restart
docker-compose ps
echo "::endgroup::"
echo "SYNC_COMPLETE"
