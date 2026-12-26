#!/usr/bin/env bash
# Read-only: what is the worker pulling from FMP, and is it needed?
set -uo pipefail
cd "$1" || exit 1
PSQL="docker exec stockalert-postgres psql -U ${POSTGRES_USER:-stockalertapp} -d ${POSTGRES_DB:-stockalertapp} -At -F |"
KEY=$(grep -E '^FMP_API_KEY=' .env 2>/dev/null | cut -d= -f2- | tr -d '"'"'"' \r')
echo "FMP key fingerprint (sha256[0:10]): $(printf %s "$KEY" | sha256sum | cut -c1-10)"
echo; echo "== containers =="; docker ps --format '{{.Names}}\t{{.Status}}'
echo; echo "== alerts by timeframe =="; $PSQL -c "SELECT coalesce(timeframe,'(null)'), count(*) FROM alerts GROUP BY 1 ORDER BY 2 DESC"
echo "alerts with mixed/multi TF params:"; $PSQL -c "SELECT count(*) FROM alerts WHERE (mixed_timeframe_params IS NOT NULL AND mixed_timeframe_params::text NOT IN ('null','{}','[]')) OR (multi_timeframe_params IS NOT NULL AND multi_timeframe_params::text NOT IN ('null','{}','[]'))"
echo "alerts whose conditions/params mention 1h/hourly:"; $PSQL -c "SELECT count(*) FROM alerts WHERE coalesce(conditions::text,'')||coalesce(mixed_timeframe_params::text,'')||coalesce(multi_timeframe_params::text,'') ~* '(_1h|\"1h\"|hourly)'"
echo; echo "== stock_metadata =="; $PSQL -c "SELECT count(*) FROM stock_metadata"
echo; echo "== hourly_prices writes =="; $PSQL -c "SELECT count(*) AS rows_updated_24h, count(DISTINCT ticker) AS tickers_24h, max(updated_at) FROM hourly_prices WHERE updated_at > now() - interval '24 hours'"
$PSQL -c "SELECT date_trunc('hour', updated_at) h, count(DISTINCT ticker) FROM hourly_prices WHERE updated_at > now() - interval '24 hours' GROUP BY 1 ORDER BY 1"
echo; echo "== worker hourly jobs (last 24h) =="
docker logs --since 24h stockalert-worker 2>&1 | grep -i "hourly" | grep -E "prices updated|alerts loaded|no alerts|job complete" | tail -40
echo; echo "hourly 'prices updated' lines in 24h: $(docker logs --since 24h stockalert-worker 2>&1 | grep -i hourly | grep -c 'prices updated')"
echo; echo "== worker daily/weekly 'prices updated' (last 24h, tail) =="
docker logs --since 24h stockalert-worker 2>&1 | grep -E "prices updated" | grep -v -i hourly | tail -10
