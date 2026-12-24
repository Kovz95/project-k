-- name: GetValuationInputsBatch :many
-- What viz sent for workbook names, which the engine's valuation() reads
-- (migration 032; price_service valuation_inputs.go, indicator/valuation.go).
-- Every name asked for that viz sent, with the series asked for (every series
-- when keys is empty): one row per series, or one row with no series for a
-- name none of whose keys were sent. Names viz never sent have no row.
SELECT
    d.ticker,
    d.days,
    d.estimates_as_of,
    d.sent_through,
    d.digest,
    d.updated_at,
    i.key,
    i.kind,
    i.k
FROM valuation_days d
LEFT JOIN valuation_inputs i
    ON i.ticker = d.ticker
   AND (cardinality(sqlc.arg(keys)::text[]) = 0 OR i.key = ANY(sqlc.arg(keys)::text[]))
WHERE d.ticker = ANY(sqlc.arg(tickers)::text[])
ORDER BY d.ticker, i.key;

-- name: UpsertValuationDays :exec
INSERT INTO valuation_days (ticker, days, estimates_as_of, sent_through, digest, updated_at)
VALUES ($1, $2, $3, $4, $5, NOW())
ON CONFLICT (ticker) DO UPDATE SET
    days            = EXCLUDED.days,
    estimates_as_of = EXCLUDED.estimates_as_of,
    sent_through    = EXCLUDED.sent_through,
    digest          = EXCLUDED.digest,
    updated_at      = NOW();

-- name: DeleteValuationInputsNotIn :execrows
-- A name is sent whole: the series it no longer has go.
DELETE FROM valuation_inputs
WHERE ticker = sqlc.arg(ticker)
  AND NOT (key = ANY(sqlc.arg(keys)::text[]));

-- name: UpsertValuationInput :exec
INSERT INTO valuation_inputs (ticker, key, kind, k)
VALUES ($1, $2, $3, $4)
ON CONFLICT (ticker, key) DO UPDATE SET
    kind = EXCLUDED.kind,
    k    = EXCLUDED.k;

-- name: DeleteValuationNames :execrows
-- Names viz no longer has (their series go with them).
DELETE FROM valuation_days WHERE ticker = ANY(sqlc.arg(tickers)::text[]);
