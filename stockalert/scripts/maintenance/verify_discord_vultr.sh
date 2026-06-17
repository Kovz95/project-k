#!/usr/bin/env bash
# Runs ON the Vultr server. Read-only Discord-delivery diagnostics for the worker.
# If arg2 == "true", also posts one clearly-labeled test embed to the default
# (general) channel webhook to prove end-to-end delivery.
# Usage: verify_discord_vultr.sh <DEPLOY_PATH> <SEND_TEST:true|false>
set -uo pipefail
DEPLOY_PATH="${1:?deploy path required}"
SEND_TEST="${2:-false}"
cd "$DEPLOY_PATH"

echo "== running worker DISCORD_SEND_ENABLED =="
docker exec stockalert-worker printenv DISCORD_SEND_ENABLED 2>/dev/null || echo "(unset)"

echo "== discord-service health =="
docker inspect -f '{{.State.Health.Status}}' stockalert-discord-service 2>/dev/null || echo "n/a"

echo "== discord config rows present in app_documents =="
docker exec stockalert-postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc "select key from app_documents where key ilike '"'"'%discord%'"'"'"' 2>/dev/null || echo "(query failed)"

echo "== default/general channel name =="
docker exec stockalert-postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc "select payload->>'"'"'default_channel'"'"' from app_documents where key='"'"'discord_channels_config'"'"'"' 2>/dev/null || echo "(query failed)"

echo "== recent worker Discord/job activity (last 60m) =="
docker logs --since 60m stockalert-worker 2>&1 | grep -iE "send disabled|flushed [0-9]+ embeds|alerts_triggered|job complete|prices updated" | tail -40 || echo "(no matching log lines yet)"

if [ "$SEND_TEST" = "true" ]; then
  echo "== sending one labeled test embed to the default-channel webhook =="
  HOOK=$(docker exec stockalert-postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc "select payload->'"'"'channel_mappings'"'"'->(payload->>'"'"'default_channel'"'"')->>'"'"'webhook_url'"'"' from app_documents where key='"'"'discord_channels_config'"'"'"' 2>/dev/null | tr -d '[:space:]')
  if [ -z "$HOOK" ] || [ "$HOOK" = "null" ]; then
    echo "ERROR: could not read a default-channel webhook_url from discord_channels_config"; exit 1
  fi
  CODE=$(curl -s -o /dev/null -w "%{http_code}" -H "Content-Type: application/json" \
    -d '{"content":"[VERIFY] Alert-delivery test to the general channel after the Vultr sync. Safe to ignore."}' "$HOOK")
  echo "test post HTTP status: $CODE (204 = delivered to the channel)"
fi
echo "VERIFY_DONE"
