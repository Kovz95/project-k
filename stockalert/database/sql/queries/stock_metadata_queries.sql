-- name: GetStockEconomyBySymbol :one
SELECT symbol, rbics_economy, asset_type
FROM stock_metadata
WHERE symbol = $1;

-- Scheduler: load metadata for all tickers needed by alert formatting and Discord routing.

-- name: ListStockMetadataForAlerts :many
SELECT symbol, name, isin, exchange, country, rbics_economy, asset_type
FROM stock_metadata
ORDER BY symbol;

-- name: GetStockMetadataBySymbol :one
SELECT symbol, name, isin, exchange, country, rbics_economy, asset_type
FROM stock_metadata
WHERE symbol = $1;

-- Alert service: the listing an alert's ticker resolves to, so CreateAlert
-- stores the exchange whose scheduled job actually prices and evaluates it
-- (not the Add Alert form's filter value). Matching mirrors the alert filters:
-- exact symbol first, then base + '-US', then base (suffix stripped). Rows with
-- no exchange are skipped. Served by idx_stock_metadata_symbol_upper.

-- name: ResolveStockListing :one
SELECT symbol,
       exchange::text AS exchange,
       COALESCE(country, '')::text AS country
FROM stock_metadata
WHERE upper(symbol) IN (
        upper(sqlc.arg(ticker)::text),
        upper(split_part(sqlc.arg(ticker)::text, '-', 1)) || '-US',
        upper(split_part(sqlc.arg(ticker)::text, '-', 1)))
  AND COALESCE(exchange, '') <> ''
ORDER BY CASE upper(symbol)
           WHEN upper(sqlc.arg(ticker)::text) THEN 0
           WHEN upper(split_part(sqlc.arg(ticker)::text, '-', 1)) || '-US' THEN 1
           ELSE 2
         END,
         symbol
LIMIT 1;

-- name: ListListingCurrencies :many
-- Every listing and its quote currency (migration 027; NULL until the worker's
-- currency pass has read it: apps/scheduler/internal/price/reference.go).
SELECT symbol, currency FROM stock_metadata ORDER BY symbol;

-- name: SetListingCurrencies :execrows
-- The quote currencies FMP's profiles give; a row is written only when its
-- currency changes.
UPDATE stock_metadata AS s SET currency = v.currency
FROM (
    SELECT unnest(@symbols::text[])    AS symbol,
           unnest(@currencies::text[]) AS currency
) AS v
WHERE s.symbol = v.symbol AND s.currency IS DISTINCT FROM v.currency;
