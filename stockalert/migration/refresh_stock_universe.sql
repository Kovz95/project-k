-- Load a FactSet screen staging CSV into stock_metadata (ADD + UPDATE only).
--
-- The staging CSV comes from reit-viz/scripts/universe-refresh.ts (the FactSet →
-- FMP rule viz's Global Universe joins with; it replaced refresh_stock_universe.py
-- on 2026-12-05, reit-viz/docs/universe-sync-plan.md). On prod, run
-- .github/workflows/server-universe-refresh.yml: dry run (this file ending in
-- ROLLBACK), then apply.
--
-- Expects /tmp/stage.csv inside the Postgres container (docker cp it first).
-- Inserts new symbols and refreshes fundamentals/RBICS on existing ones. It never
-- deletes rows, and on UPDATE it intentionally PRESERVES each existing row's
-- exchange, country, asset_type and raw_payload (so ETFs are never reclassified
-- and operational fields are safe).
--
--   docker cp stage.csv stockalert-postgres:/tmp/stage.csv
--   docker exec -i stockalert-postgres sh -c \
--       'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < refresh_stock_universe.sql

\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '30s';

CREATE TEMP TABLE stage (
  symbol text, name text, isin text, exchange text, country text,
  closing_price double precision, market_value double precision, sales double precision, avg_daily_volume double precision,
  rbics_economy text, rbics_sector text, rbics_subsector text, rbics_industry_group text, rbics_industry text, rbics_subindustry text,
  asset_type text, data_source text
) ON COMMIT DROP;

\copy stage FROM '/tmp/stage.csv' WITH (FORMAT csv, HEADER true)

SELECT 'before' AS k, count(*) AS total,
       count(*) FILTER (WHERE asset_type = 'ETF') AS etfs,
       count(*) FILTER (WHERE asset_type = 'Stock') AS stocks
FROM stock_metadata;

INSERT INTO stock_metadata (
  symbol, isin, name, exchange, country,
  rbics_economy, rbics_sector, rbics_subsector, rbics_industry_group, rbics_industry, rbics_subindustry,
  closing_price, market_value, sales, avg_daily_volume, data_source, last_updated, asset_type)
SELECT
  symbol, isin, name, exchange, country,
  rbics_economy, rbics_sector, rbics_subsector, rbics_industry_group, rbics_industry, rbics_subindustry,
  closing_price, market_value, sales, avg_daily_volume, data_source, now(), asset_type
FROM stage
ON CONFLICT (symbol) DO UPDATE SET
  isin = EXCLUDED.isin,
  name = EXCLUDED.name,
  rbics_economy = EXCLUDED.rbics_economy,
  rbics_sector = EXCLUDED.rbics_sector,
  rbics_subsector = EXCLUDED.rbics_subsector,
  rbics_industry_group = EXCLUDED.rbics_industry_group,
  rbics_industry = EXCLUDED.rbics_industry,
  rbics_subindustry = EXCLUDED.rbics_subindustry,
  closing_price = EXCLUDED.closing_price,
  market_value = EXCLUDED.market_value,
  sales = EXCLUDED.sales,
  avg_daily_volume = EXCLUDED.avg_daily_volume,
  data_source = EXCLUDED.data_source,
  last_updated = now();
  -- exchange, country, asset_type, raw_payload intentionally preserved on update.

SELECT 'after' AS k, count(*) AS total,
       count(*) FILTER (WHERE asset_type = 'ETF') AS etfs,
       count(*) FILTER (WHERE asset_type = 'Stock') AS stocks
FROM stock_metadata;

COMMIT;
