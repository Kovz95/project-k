#!/usr/bin/env bash
# Runs ON the Vultr server (invoked by the set-hourly-webhook-vultr workflow over SSH).
# Sets DISCORD_WEBHOOK_HOURLY in the server .env (idempotent) and recreates the worker
# so it re-reads the value, enabling "Hourly Alert Check" status messages.
#
# The webhook URL is passed via the DISCORD_WEBHOOK_HOURLY environment variable (not a
# positional arg) to keep it out of the process table / arg list. The value is never
# printed by this script.
#
# Usage: DISCORD_WEBHOOK_HOURLY=<url> set_hourly_webhook_vultr.sh <DEPLOY_PATH>
set -uo pipefail
DEPLOY_PATH="${1:?deploy path required}"
: "${DISCORD_WEBHOOK_HOURLY:?DISCORD_WEBHOOK_HOURLY env var required}"
cd "$DEPLOY_PATH"

echo "::group::Set DISCORD_WEBHOOK_HOURLY in server .env"
if grep -q '^DISCORD_WEBHOOK_HOURLY=' .env; then
  # Use '#' as the sed delimiter because the webhook URL contains slashes.
  sed -i "s#^DISCORD_WEBHOOK_HOURLY=.*#DISCORD_WEBHOOK_HOURLY=${DISCORD_WEBHOOK_HOURLY}#" .env
else
  echo "DISCORD_WEBHOOK_HOURLY=${DISCORD_WEBHOOK_HOURLY}" >> .env
fi
# Confirm a non-empty value is present without printing the secret.
if grep -q '^DISCORD_WEBHOOK_HOURLY=.\+' .env; then
  echo "DISCORD_WEBHOOK_HOURLY is set in .env (value hidden)"
else
  echo "ERROR: DISCORD_WEBHOOK_HOURLY not set in .env"; exit 1
fi
echo "::endgroup::"

echo "::group::Recreate worker (re-read .env)"
docker-compose up -d worker
echo "::endgroup::"

echo "::group::Verify worker sees it"
if docker exec stockalert-worker printenv DISCORD_WEBHOOK_HOURLY >/dev/null 2>&1; then
  echo "worker reports DISCORD_WEBHOOK_HOURLY (value hidden)"
else
  echo "WARN: worker does not report DISCORD_WEBHOOK_HOURLY yet"
fi
# Startup log line confirms the worker booted with the webhook configured.
docker logs --since 2m stockalert-worker 2>&1 | grep -i "discord_webhook_hourly_set" | tail -3 \
  || echo "(no startup log line yet; check again after the worker finishes booting)"
echo "::endgroup::"
echo "SET_HOURLY_WEBHOOK_DONE"
