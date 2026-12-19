-- Price database read path: stats, metadata, and list prices.

-- name: GetDailyStats :one
-- Without reading the whole table (it was 47 s for daily on prod, 2026-12-17):
-- the row count is Postgres's estimate (pg_class.reltuples, kept by autovacuum
-- and ANALYZE), the tickers a skip scan over the primary key, and the first and
-- last bars two index probes per ticker.
WITH RECURSIVE t AS (
    (SELECT p.ticker FROM daily_prices p ORDER BY p.ticker LIMIT 1)
    UNION ALL
    SELECT (SELECT p.ticker FROM daily_prices p WHERE p.ticker > t.ticker ORDER BY p.ticker LIMIT 1)
    FROM t WHERE t.ticker IS NOT NULL
)
SELECT
    GREATEST((SELECT c.reltuples FROM pg_catalog.pg_class c WHERE c.oid = 'daily_prices'::regclass), 0)::bigint AS record_count,
    COUNT(t.ticker)::int AS ticker_count,
    MIN((SELECT p.date FROM daily_prices p WHERE p.ticker = t.ticker ORDER BY p.date LIMIT 1))::date AS min_date,
    MAX((SELECT p.date FROM daily_prices p WHERE p.ticker = t.ticker ORDER BY p.date DESC LIMIT 1))::date AS max_date
FROM t
WHERE t.ticker IS NOT NULL;

-- name: GetHourlyStats :one
-- Without reading the whole table (it was 47 s for daily on prod, 2026-12-17):
-- the row count is Postgres's estimate (pg_class.reltuples, kept by autovacuum
-- and ANALYZE), the tickers a skip scan over the primary key, and the first and
-- last bars two index probes per ticker.
WITH RECURSIVE t AS (
    (SELECT p.ticker FROM hourly_prices p ORDER BY p.ticker LIMIT 1)
    UNION ALL
    SELECT (SELECT p.ticker FROM hourly_prices p WHERE p.ticker > t.ticker ORDER BY p.ticker LIMIT 1)
    FROM t WHERE t.ticker IS NOT NULL
)
SELECT
    GREATEST((SELECT c.reltuples FROM pg_catalog.pg_class c WHERE c.oid = 'hourly_prices'::regclass), 0)::bigint AS record_count,
    COUNT(t.ticker)::int AS ticker_count,
    MIN((SELECT p.datetime FROM hourly_prices p WHERE p.ticker = t.ticker ORDER BY p.datetime LIMIT 1)) AS min_datetime,
    MAX((SELECT p.datetime FROM hourly_prices p WHERE p.ticker = t.ticker ORDER BY p.datetime DESC LIMIT 1)) AS max_datetime
FROM t
WHERE t.ticker IS NOT NULL;

-- name: GetWeeklyStats :one
-- Without reading the whole table (it was 47 s for daily on prod, 2026-12-17):
-- the row count is Postgres's estimate (pg_class.reltuples, kept by autovacuum
-- and ANALYZE), the tickers a skip scan over the primary key, and the first and
-- last bars two index probes per ticker.
WITH RECURSIVE t AS (
    (SELECT p.ticker FROM weekly_prices p ORDER BY p.ticker LIMIT 1)
    UNION ALL
    SELECT (SELECT p.ticker FROM weekly_prices p WHERE p.ticker > t.ticker ORDER BY p.ticker LIMIT 1)
    FROM t WHERE t.ticker IS NOT NULL
)
SELECT
    GREATEST((SELECT c.reltuples FROM pg_catalog.pg_class c WHERE c.oid = 'weekly_prices'::regclass), 0)::bigint AS record_count,
    COUNT(t.ticker)::int AS ticker_count,
    MIN((SELECT p.week_ending FROM weekly_prices p WHERE p.ticker = t.ticker ORDER BY p.week_ending LIMIT 1))::date AS min_date,
    MAX((SELECT p.week_ending FROM weekly_prices p WHERE p.ticker = t.ticker ORDER BY p.week_ending DESC LIMIT 1))::date AS max_date
FROM t
WHERE t.ticker IS NOT NULL;

-- name: GetMonthlyStats :one
-- Without reading the whole table (it was 47 s for daily on prod, 2026-12-17):
-- the row count is Postgres's estimate (pg_class.reltuples, kept by autovacuum
-- and ANALYZE), the tickers a skip scan over the primary key, and the first and
-- last bars two index probes per ticker.
WITH RECURSIVE t AS (
    (SELECT p.ticker FROM monthly_prices p ORDER BY p.ticker LIMIT 1)
    UNION ALL
    SELECT (SELECT p.ticker FROM monthly_prices p WHERE p.ticker > t.ticker ORDER BY p.ticker LIMIT 1)
    FROM t WHERE t.ticker IS NOT NULL
)
SELECT
    GREATEST((SELECT c.reltuples FROM pg_catalog.pg_class c WHERE c.oid = 'monthly_prices'::regclass), 0)::bigint AS record_count,
    COUNT(t.ticker)::int AS ticker_count,
    MIN((SELECT p.month_ending FROM monthly_prices p WHERE p.ticker = t.ticker ORDER BY p.month_ending LIMIT 1))::date AS min_date,
    MAX((SELECT p.month_ending FROM monthly_prices p WHERE p.ticker = t.ticker ORDER BY p.month_ending DESC LIMIT 1))::date AS max_date
FROM t
WHERE t.ticker IS NOT NULL;

-- name: ListStockMetadataForPriceDb :many
SELECT symbol, name, exchange, isin
FROM stock_metadata
ORDER BY symbol;

-- ListFullStockMetadata returns all stock_metadata columns plus ETF fields from raw_payload for the Stock Database UI.
-- name: ListFullStockMetadata :many
SELECT
    symbol,
    isin,
    name,
    exchange,
    country,
    rbics_economy,
    rbics_sector,
    rbics_subsector,
    rbics_industry_group,
    rbics_industry,
    rbics_subindustry,
    closing_price,
    market_value,
    sales,
    avg_daily_volume,
    data_source,
    last_updated,
    asset_type,
    currency,
    raw_payload->>'etf_issuer' AS etf_issuer,
    raw_payload->>'asset_class' AS etf_asset_class,
    raw_payload->>'etf_focus' AS etf_focus,
    raw_payload->>'etf_niche' AS etf_niche,
    COALESCE((raw_payload->>'expense_ratio')::double precision, 0) AS expense_ratio,
    COALESCE((raw_payload->>'aum')::double precision, 0) AS aum
FROM stock_metadata
ORDER BY symbol;

-- ListDailyPrices: tickers null or empty = no ticker filter. day_filter: 0 = all, 1 = weekdays (Mon-Fri), 2 = weekends (Sat-Sun).
-- name: ListDailyPrices :many
SELECT ticker, date, open, high, low, close, volume
FROM daily_prices
WHERE (COALESCE(array_length(sqlc.arg(tickers)::text[], 1), 0) = 0 OR ticker = ANY(sqlc.arg(tickers)))
  AND (sqlc.arg(start_date)::date IS NULL OR date >= sqlc.arg(start_date))
  AND (sqlc.arg(end_date)::date IS NULL OR date <= sqlc.arg(end_date))
  AND (
    sqlc.arg(day_filter)::int IS NULL OR sqlc.arg(day_filter) = 0
    OR (sqlc.arg(day_filter) = 1 AND EXTRACT(ISODOW FROM date) BETWEEN 1 AND 5)
    OR (sqlc.arg(day_filter) = 2 AND EXTRACT(ISODOW FROM date) IN (6, 7))
  )
ORDER BY ticker, date DESC
LIMIT sqlc.arg(limit_rows);

-- name: ListHourlyPrices :many
SELECT ticker, datetime, open, high, low, close, volume
FROM hourly_prices
WHERE (COALESCE(array_length(sqlc.arg(tickers)::text[], 1), 0) = 0 OR ticker = ANY(sqlc.arg(tickers)))
  AND (sqlc.arg(start_ts)::timestamptz IS NULL OR datetime >= sqlc.arg(start_ts))
  AND (sqlc.arg(end_ts)::timestamptz IS NULL OR datetime <= sqlc.arg(end_ts))
  AND (
    sqlc.arg(day_filter)::int IS NULL OR sqlc.arg(day_filter) = 0
    OR (sqlc.arg(day_filter) = 1 AND EXTRACT(ISODOW FROM datetime) BETWEEN 1 AND 5)
    OR (sqlc.arg(day_filter) = 2 AND EXTRACT(ISODOW FROM datetime) IN (6, 7))
  )
ORDER BY ticker, datetime DESC
LIMIT sqlc.arg(limit_rows);

-- name: ListWeeklyPrices :many
SELECT ticker, week_ending, open, high, low, close, volume
FROM weekly_prices
WHERE (COALESCE(array_length(sqlc.arg(tickers)::text[], 1), 0) = 0 OR ticker = ANY(sqlc.arg(tickers)))
  AND (sqlc.arg(start_date)::date IS NULL OR week_ending >= sqlc.arg(start_date))
  AND (sqlc.arg(end_date)::date IS NULL OR week_ending <= sqlc.arg(end_date))
  AND (
    sqlc.arg(day_filter)::int IS NULL OR sqlc.arg(day_filter) = 0
    OR (sqlc.arg(day_filter) = 1 AND EXTRACT(ISODOW FROM week_ending) BETWEEN 1 AND 5)
    OR (sqlc.arg(day_filter) = 2 AND EXTRACT(ISODOW FROM week_ending) IN (6, 7))
  )
ORDER BY ticker, week_ending DESC
LIMIT sqlc.arg(limit_rows);

-- name: ListMonthlyPrices :many
SELECT ticker, month_ending, open, high, low, close, volume
FROM monthly_prices
WHERE (COALESCE(array_length(sqlc.arg(tickers)::text[], 1), 0) = 0 OR ticker = ANY(sqlc.arg(tickers)))
  AND (sqlc.arg(start_date)::date IS NULL OR month_ending >= sqlc.arg(start_date))
  AND (sqlc.arg(end_date)::date IS NULL OR month_ending <= sqlc.arg(end_date))
  AND (
    sqlc.arg(day_filter)::int IS NULL OR sqlc.arg(day_filter) = 0
    OR (sqlc.arg(day_filter) = 1 AND EXTRACT(ISODOW FROM month_ending) BETWEEN 1 AND 5)
    OR (sqlc.arg(day_filter) = 2 AND EXTRACT(ISODOW FROM month_ending) IN (6, 7))
  )
ORDER BY ticker, month_ending DESC
LIMIT sqlc.arg(limit_rows);

-- Stale scan: last date per ticker for daily (join metadata for exchange/name; Go filters by expected date).
-- name: LastDailyPerTicker :many
-- A skip scan over the primary key and one index probe per ticker, not a
-- GROUP BY over every bar (5 s on prod 2026-12-17, growing with the history).
WITH RECURSIVE t AS (
    (SELECT p.ticker FROM daily_prices p ORDER BY p.ticker LIMIT 1)
    UNION ALL
    SELECT (SELECT p.ticker FROM daily_prices p WHERE p.ticker > t.ticker ORDER BY p.ticker LIMIT 1)
    FROM t WHERE t.ticker IS NOT NULL
)
SELECT d.ticker::text AS ticker, d.last_date, m.name, m.exchange
FROM (
    SELECT t.ticker, (SELECT p.date FROM daily_prices p WHERE p.ticker = t.ticker ORDER BY p.date DESC LIMIT 1)::date AS last_date
    FROM t WHERE t.ticker IS NOT NULL
) d
LEFT JOIN stock_metadata m ON m.symbol = d.ticker
ORDER BY d.last_date ASC;

-- Stale weekly: tickers where max(week_ending) < expected_week_ending; optional limit.
-- name: StaleWeeklyTickers :many
SELECT w.ticker, w.last_date, (sqlc.arg(expected_week_ending)::date - w.last_date)::int AS days_old, m.name, m.exchange
FROM (
    SELECT ticker, MAX(week_ending)::date AS last_date
    FROM weekly_prices
    GROUP BY ticker
    HAVING MAX(week_ending) < sqlc.arg(expected_week_ending)::date
) w
LEFT JOIN stock_metadata m ON m.symbol = w.ticker
ORDER BY w.last_date ASC
LIMIT sqlc.arg(limit_rows);

-- Stale weekly: last week_ending per ticker (used by smart price updater to compute fetch limits).
-- name: LastWeeklyPerTicker :many
-- A skip scan over the primary key and one index probe per ticker.
WITH RECURSIVE t AS (
    (SELECT p.ticker FROM weekly_prices p ORDER BY p.ticker LIMIT 1)
    UNION ALL
    SELECT (SELECT p.ticker FROM weekly_prices p WHERE p.ticker > t.ticker ORDER BY p.ticker LIMIT 1)
    FROM t WHERE t.ticker IS NOT NULL
)
SELECT d.ticker::text AS ticker, d.last_date
FROM (
    SELECT t.ticker, (SELECT p.week_ending FROM weekly_prices p WHERE p.ticker = t.ticker ORDER BY p.week_ending DESC LIMIT 1)::date AS last_date
    FROM t WHERE t.ticker IS NOT NULL
) d
ORDER BY d.last_date ASC;

-- Stale monthly: tickers where max(month_ending) < expected_month_ending; optional limit.
-- name: StaleMonthlyTickers :many
SELECT m.ticker, m.last_date, (sqlc.arg(expected_month_ending)::date - m.last_date)::int AS days_old, sm.name, sm.exchange
FROM (
    SELECT ticker, MAX(month_ending)::date AS last_date
    FROM monthly_prices
    GROUP BY ticker
    HAVING MAX(month_ending) < sqlc.arg(expected_month_ending)::date
) m
LEFT JOIN stock_metadata sm ON sm.symbol = m.ticker
ORDER BY m.last_date ASC
LIMIT sqlc.arg(limit_rows);

-- Stale monthly: last month_ending per ticker (used by smart price updater to compute fetch limits).
-- name: LastMonthlyPerTicker :many
-- A skip scan over the primary key and one index probe per ticker.
WITH RECURSIVE t AS (
    (SELECT p.ticker FROM monthly_prices p ORDER BY p.ticker LIMIT 1)
    UNION ALL
    SELECT (SELECT p.ticker FROM monthly_prices p WHERE p.ticker > t.ticker ORDER BY p.ticker LIMIT 1)
    FROM t WHERE t.ticker IS NOT NULL
)
SELECT d.ticker::text AS ticker, d.last_date
FROM (
    SELECT t.ticker, (SELECT p.month_ending FROM monthly_prices p WHERE p.ticker = t.ticker ORDER BY p.month_ending DESC LIMIT 1)::date AS last_date
    FROM t WHERE t.ticker IS NOT NULL
) d
ORDER BY d.last_date ASC;

-- Stale hourly: last datetime per ticker (Go computes expected hour and hours_behind).
-- name: LastHourlyPerTicker :many
-- A skip scan over the primary key and one index probe per ticker.
WITH RECURSIVE t AS (
    (SELECT p.ticker FROM hourly_prices p ORDER BY p.ticker LIMIT 1)
    UNION ALL
    SELECT (SELECT p.ticker FROM hourly_prices p WHERE p.ticker > t.ticker ORDER BY p.ticker LIMIT 1)
    FROM t WHERE t.ticker IS NOT NULL
)
SELECT d.ticker::text AS ticker, d.last_dt
FROM (
    SELECT t.ticker, (SELECT p.datetime FROM hourly_prices p WHERE p.ticker = t.ticker ORDER BY p.datetime DESC LIMIT 1) AS last_dt
    FROM t WHERE t.ticker IS NOT NULL
) d
ORDER BY d.last_dt ASC;

-- Hourly data quality: stale count (last_dt < now - 48h).
-- name: HourlyQualityStale :one
WITH last_points AS (
    SELECT ticker, MAX(datetime) AS last_dt
    FROM hourly_prices
    GROUP BY ticker
)
SELECT
    COUNT(*)::int AS total_tickers,
    COUNT(*) FILTER (WHERE last_dt < NOW() - INTERVAL '48 hours')::int AS stale_tickers,
    MIN(last_dt) FILTER (WHERE last_dt < NOW() - INTERVAL '48 hours') AS oldest_stale
FROM last_points;

-- Scheduler batch price loading: loads recent prices for multiple tickers.
-- Go code handles per-ticker truncation to the desired lookback window.

-- name: GetDailyPricesBatch :many
SELECT ticker, date, open, high, low, close, volume
FROM daily_prices
WHERE ticker = ANY(sqlc.arg(tickers)::text[])
  AND date >= sqlc.arg(since_date)::date
ORDER BY ticker, date ASC;

-- name: GetHourlyPricesBatch :many
SELECT ticker, datetime, open, high, low, close, volume
FROM hourly_prices
WHERE ticker = ANY(sqlc.arg(tickers)::text[])
  AND datetime >= sqlc.arg(since_ts)::timestamptz
ORDER BY ticker, datetime ASC;

-- name: GetWeeklyPricesBatch :many
SELECT ticker, week_ending, open, high, low, close, volume
FROM weekly_prices
WHERE ticker = ANY(sqlc.arg(tickers)::text[])
  AND week_ending >= sqlc.arg(since_date)::date
ORDER BY ticker, week_ending ASC;

-- name: GetMonthlyPricesBatch :many
SELECT ticker, month_ending, open, high, low, close, volume
FROM monthly_prices
WHERE ticker = ANY(sqlc.arg(tickers)::text[])
  AND month_ending >= sqlc.arg(since_date)::date
ORDER BY ticker, month_ending ASC;

-- Removes a ticker's stored daily bars on the given dates. The price writers
-- use it for weekend-dated duplicates of a weekday bar
-- (calendar.WeekendDuplicates): one stored before FMP published its weekday
-- twin goes once a fetch shows both.

-- name: DeleteDailyPricesOnDates :execrows
DELETE FROM daily_prices
WHERE ticker = sqlc.arg(ticker)::text
  AND date = ANY(sqlc.arg(dates)::date[]);

-- Scheduler price upserts: insert or update a single price row.

-- name: UpsertDailyPrice :exec
INSERT INTO daily_prices (ticker, date, open, high, low, close, volume, updated_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
ON CONFLICT (ticker, date) DO UPDATE SET
    open = EXCLUDED.open,
    high = EXCLUDED.high,
    low = EXCLUDED.low,
    close = EXCLUDED.close,
    volume = EXCLUDED.volume,
    updated_at = NOW();

-- name: UpsertHourlyPrice :exec
INSERT INTO hourly_prices (ticker, datetime, open, high, low, close, volume, updated_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
ON CONFLICT (ticker, datetime) DO UPDATE SET
    open = EXCLUDED.open,
    high = EXCLUDED.high,
    low = EXCLUDED.low,
    close = EXCLUDED.close,
    volume = EXCLUDED.volume,
    updated_at = NOW();

-- Weekly and monthly upserts replace the period's bar: any other row of the
-- ticker in the same Monday-to-Sunday week, or calendar month, is deleted, so
-- a period never holds two bars (a legacy builder stamped holiday and partial
-- weeks Monday to Thursday, and a month's stamp is its last daily date, which
-- moves when a partial month is completed).

-- name: UpsertWeeklyPrice :exec
WITH superseded AS (
    DELETE FROM weekly_prices
    WHERE weekly_prices.ticker = $1
      AND weekly_prices.week_ending >= $2::date - (EXTRACT(ISODOW FROM $2::date)::int - 1)
      AND weekly_prices.week_ending <= $2::date - (EXTRACT(ISODOW FROM $2::date)::int - 1) + 6
      AND weekly_prices.week_ending <> $2::date
)
INSERT INTO weekly_prices (ticker, week_ending, open, high, low, close, volume, updated_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
ON CONFLICT (ticker, week_ending) DO UPDATE SET
    open = EXCLUDED.open,
    high = EXCLUDED.high,
    low = EXCLUDED.low,
    close = EXCLUDED.close,
    volume = EXCLUDED.volume,
    updated_at = NOW();

-- name: UpsertMonthlyPrice :exec
WITH superseded AS (
    DELETE FROM monthly_prices
    WHERE monthly_prices.ticker = $1
      AND monthly_prices.month_ending >= date_trunc('month', $2::date)::date
      AND monthly_prices.month_ending < (date_trunc('month', $2::date) + INTERVAL '1 month')::date
      AND monthly_prices.month_ending <> $2::date
)
INSERT INTO monthly_prices (ticker, month_ending, open, high, low, close, volume, updated_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())
ON CONFLICT (ticker, month_ending) DO UPDATE SET
    open = EXCLUDED.open,
    high = EXCLUDED.high,
    low = EXCLUDED.low,
    close = EXCLUDED.close,
    volume = EXCLUDED.volume,
    updated_at = NOW();

-- One ticker's daily bars in one statement (the worker's writes). A bar
-- already stored with the same values is left alone, so updated_at (and
-- price_ticker_changes) only move when a bar changes.
-- name: BulkUpsertDailyPrices :execrows
INSERT INTO daily_prices AS p (ticker, date, open, high, low, close, volume, updated_at)
SELECT sqlc.arg(ticker)::text, unnest(sqlc.arg(dates)::date[]), unnest(sqlc.arg(opens)::float8[]),
       unnest(sqlc.arg(highs)::float8[]), unnest(sqlc.arg(lows)::float8[]), unnest(sqlc.arg(closes)::float8[]),
       unnest(sqlc.arg(volumes)::bigint[]), NOW()
ON CONFLICT (ticker, date) DO UPDATE SET
    open = EXCLUDED.open,
    high = EXCLUDED.high,
    low = EXCLUDED.low,
    close = EXCLUDED.close,
    volume = EXCLUDED.volume,
    updated_at = NOW()
WHERE (p.open, p.high, p.low, p.close, p.volume)
      IS DISTINCT FROM (EXCLUDED.open, EXCLUDED.high, EXCLUDED.low, EXCLUDED.close, EXCLUDED.volume);

-- One ticker's rebuilt weekly bars (a whole history written again). Pair it
-- with DeleteWeeklyPricesNotIn over the same span: that removes any other row,
-- which keeps one bar per week.
-- name: BulkUpsertWeeklyPrices :execrows
INSERT INTO weekly_prices AS p (ticker, week_ending, open, high, low, close, volume, updated_at)
SELECT sqlc.arg(ticker)::text, unnest(sqlc.arg(week_endings)::date[]), unnest(sqlc.arg(opens)::float8[]),
       unnest(sqlc.arg(highs)::float8[]), unnest(sqlc.arg(lows)::float8[]), unnest(sqlc.arg(closes)::float8[]),
       unnest(sqlc.arg(volumes)::bigint[]), NOW()
ON CONFLICT (ticker, week_ending) DO UPDATE SET
    open = EXCLUDED.open,
    high = EXCLUDED.high,
    low = EXCLUDED.low,
    close = EXCLUDED.close,
    volume = EXCLUDED.volume,
    updated_at = NOW()
WHERE (p.open, p.high, p.low, p.close, p.volume)
      IS DISTINCT FROM (EXCLUDED.open, EXCLUDED.high, EXCLUDED.low, EXCLUDED.close, EXCLUDED.volume);

-- name: DeleteWeeklyPricesNotIn :execrows
DELETE FROM weekly_prices
WHERE ticker = sqlc.arg(ticker)
  AND week_ending BETWEEN sqlc.arg(from_date)::date AND sqlc.arg(to_date)::date
  AND NOT (week_ending = ANY(sqlc.arg(keep)::date[]));

-- name: BulkUpsertMonthlyPrices :execrows
INSERT INTO monthly_prices AS p (ticker, month_ending, open, high, low, close, volume, updated_at)
SELECT sqlc.arg(ticker)::text, unnest(sqlc.arg(month_endings)::date[]), unnest(sqlc.arg(opens)::float8[]),
       unnest(sqlc.arg(highs)::float8[]), unnest(sqlc.arg(lows)::float8[]), unnest(sqlc.arg(closes)::float8[]),
       unnest(sqlc.arg(volumes)::bigint[]), NOW()
ON CONFLICT (ticker, month_ending) DO UPDATE SET
    open = EXCLUDED.open,
    high = EXCLUDED.high,
    low = EXCLUDED.low,
    close = EXCLUDED.close,
    volume = EXCLUDED.volume,
    updated_at = NOW()
WHERE (p.open, p.high, p.low, p.close, p.volume)
      IS DISTINCT FROM (EXCLUDED.open, EXCLUDED.high, EXCLUDED.low, EXCLUDED.close, EXCLUDED.volume);

-- name: DeleteMonthlyPricesNotIn :execrows
DELETE FROM monthly_prices
WHERE ticker = sqlc.arg(ticker)
  AND month_ending BETWEEN sqlc.arg(from_date)::date AND sqlc.arg(to_date)::date
  AND NOT (month_ending = ANY(sqlc.arg(keep)::date[]));

-- Each ticker's newest stored daily date: one index probe per ticker.
-- name: NewestDailyDates :many
SELECT t.ticker::text AS ticker, d.date
FROM unnest(sqlc.arg(tickers)::text[]) AS t(ticker)
CROSS JOIN LATERAL (
    SELECT dp.date FROM daily_prices dp
    WHERE dp.ticker = t.ticker
    ORDER BY dp.date DESC
    LIMIT 1
) d;

-- Dividends, any tickers (FMP's per-ticker history or its dividend calendar).
-- name: BulkUpsertDividends :execrows
INSERT INTO dividends AS v (ticker, ex_date, amount, dividend, record_date, payment_date, declaration_date, updated_at)
SELECT unnest(sqlc.arg(tickers)::text[]), unnest(sqlc.arg(ex_dates)::date[]), unnest(sqlc.arg(amounts)::float8[]),
       unnest(sqlc.arg(declared)::float8[]), unnest(sqlc.arg(record_dates)::date[]), unnest(sqlc.arg(payment_dates)::date[]),
       unnest(sqlc.arg(declaration_dates)::date[]), NOW()
ON CONFLICT (ticker, ex_date) DO UPDATE SET
    amount = EXCLUDED.amount,
    dividend = EXCLUDED.dividend,
    record_date = EXCLUDED.record_date,
    payment_date = EXCLUDED.payment_date,
    declaration_date = EXCLUDED.declaration_date,
    updated_at = NOW()
WHERE (v.amount, v.dividend, v.record_date, v.payment_date, v.declaration_date)
      IS DISTINCT FROM (EXCLUDED.amount, EXCLUDED.dividend, EXCLUDED.record_date, EXCLUDED.payment_date, EXCLUDED.declaration_date);

-- A ticker's dividends FMP's whole history no longer lists.
-- name: DeleteDividendsNotIn :execrows
DELETE FROM dividends
WHERE ticker = sqlc.arg(ticker)
  AND NOT (ex_date = ANY(sqlc.arg(keep)::date[]));

-- Bulk price upserts via COPY protocol (used by scheduler price updater).

-- name: CopyDailyPrices :copyfrom
INSERT INTO daily_prices (ticker, date, open, high, low, close, volume) VALUES ($1, $2, $3, $4, $5, $6, $7);

-- name: CopyHourlyPrices :copyfrom
INSERT INTO hourly_prices (ticker, datetime, open, high, low, close, volume) VALUES ($1, $2, $3, $4, $5, $6, $7);

-- Bulk upsert hourly prices (arrays; used by scheduler for fast hourly update).
-- name: BulkUpsertHourlyPrices :exec
INSERT INTO hourly_prices (ticker, datetime, open, high, low, close, volume)
SELECT unnest($1::text[]), unnest($2::timestamptz[]), unnest($3::float8[]), unnest($4::float8[]),
       unnest($5::float8[]), unnest($6::float8[]), unnest($7::bigint[])
ON CONFLICT (ticker, datetime) DO UPDATE SET
    open = EXCLUDED.open,
    high = EXCLUDED.high,
    low = EXCLUDED.low,
    close = EXCLUDED.close,
    volume = EXCLUDED.volume,
    updated_at = NOW();

-- name: CopyWeeklyPrices :copyfrom
INSERT INTO weekly_prices (ticker, week_ending, open, high, low, close, volume) VALUES ($1, $2, $3, $4, $5, $6, $7);

-- name: CopyMonthlyPrices :copyfrom
INSERT INTO monthly_prices (ticker, month_ending, open, high, low, close, volume) VALUES ($1, $2, $3, $4, $5, $6, $7);

-- Hourly data quality: gap metrics (trading-hour gaps in last 60 days).
-- name: HourlyQualityGaps :one
WITH recent AS (
    SELECT ticker, datetime
    FROM hourly_prices
    WHERE datetime >= NOW() - INTERVAL '60 days'
),
ordered AS (
    SELECT ticker, datetime,
           LEAD(datetime) OVER (PARTITION BY ticker ORDER BY datetime) AS next_dt
    FROM recent
),
gaps AS (
    SELECT ticker,
           EXTRACT(EPOCH FROM (next_dt - datetime))/3600.0 AS gap_hours,
           (SELECT COUNT(*)::float FROM generate_series(datetime, next_dt - INTERVAL '1 hour', INTERVAL '1 hour') gs(dt)
            WHERE EXTRACT(ISODOW FROM gs.dt) BETWEEN 1 AND 5) AS trading_gap_hours
    FROM ordered
    WHERE next_dt IS NOT NULL
)
SELECT
    COUNT(DISTINCT ticker) FILTER (WHERE trading_gap_hours > 72)::int AS gap_tickers,
    COALESCE(MAX(trading_gap_hours), 0)::double precision AS worst_gap_hours,
    COALESCE(MAX(gap_hours), 0)::double precision AS worst_calendar_gap_hours
FROM gaps;
