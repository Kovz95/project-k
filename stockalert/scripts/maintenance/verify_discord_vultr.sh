#!/usr/bin/env bash
# Runs ON the Vultr server. Read-only Discord-delivery diagnostics for the worker.
# If arg2 == "true", also posts one clearly-labeled test embed to the default
# (General) channel webhook from discord_channels_config to prove delivery.
# Usage: verify_discord_vultr.sh <DEPLOY_PATH> <SEND_TEST:true|false>
set -uo pipefail
DEPLOY_PATH="${1:?deploy path required}"
SEND_TEST="${2:-false}"
cd "$DEPLOY_PATH"

PSQL() { docker exec stockalert-postgres sh -c "psql -U \"\$POSTGRES_USER\" -d \"\$POSTGRES_DB\" -tAc \"$1\""; }

echo "== running worker DISCORD_SEND_ENABLED =="
docker exec stockalert-worker printenv DISCORD_SEND_ENABLED 2>/dev/null || echo "(unset)"

echo "== discord-service health =="
docker inspect -f '{{.State.Health.Status}}' stockalert-discord-service 2>/dev/null || echo "n/a"

echo "== discord_channels_config present? (1=yes) =="
PSQL "select count(*) from app_documents where document_key='discord_channels_config'"

echo "== default channel name =="
PSQL "select payload->>'default_channel' from app_documents where document_key='discord_channels_config'"

echo "== default channel has a non-empty webhook_url? (t/f) =="
PSQL "select coalesce(payload->'channel_mappings'->(payload->>'default_channel')->>'webhook_url','') <> '' from app_documents where document_key='discord_channels_config'"

echo "== recent worker Discord/job activity (last 90m) =="
docker logs --since 90m stockalert-worker 2>&1 | grep -iE "send disabled|flushed [0-9]+ embeds|alerts_triggered|job complete|prices updated" | tail -30 || echo "(no matching log lines yet)"

if [ "$SEND_TEST" = "true" ]; then
  echo "== posting one labeled test embed to the default(General)-channel webhook =="
  HOOK=$(PSQL "select payload->'channel_mappings'->(payload->>'default_channel')->>'webhook_url' from app_documents where document_key='discord_channels_config'" | tr -d '[:space:]')
  if [ -z "$HOOK" ] || [ "$HOOK" = "null" ]; then
    echo "ERROR: could not read a default-channel webhook_url from discord_channels_config"; exit 1
  fi
  echo "webhook host: $(echo "$HOOK" | cut -d/ -f3)"
  CODE=$(curl -s -o /dev/null -w "%{http_code}" -H "Content-Type: application/json" \
    -d '{"content":"[VERIFY] Alert-delivery test to the General channel after the Vultr sync. Safe to ignore."}' "$HOOK")
  echo "test post HTTP status: $CODE (204 = delivered to the channel)"
fi
echo "VERIFY_DONE"
