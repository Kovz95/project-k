-- name: ListAlerts :many
SELECT
    alert_id, name, stock_name, ticker, ticker1, ticker2,
    conditions, combination_logic, last_triggered, action,
    timeframe, exchange, country, ratio, is_ratio,
    multi_timeframe_params,
    mixed_timeframe_params, raw_payload, created_at, updated_at,
    trigger_on_change, paused, repeat_within_day
FROM alerts
ORDER BY updated_at DESC, name ASC, alert_id ASC;

-- name: ListAlertsPaginated :many
SELECT
    alert_id, name, stock_name, ticker, ticker1, ticker2,
    conditions, combination_logic, last_triggered, action,
    timeframe, exchange, country, ratio, is_ratio,
    multi_timeframe_params,
    mixed_timeframe_params, raw_payload, created_at, updated_at,
    trigger_on_change, paused, repeat_within_day
FROM alerts
-- alert_id last so equal updated_at + name never swap between pages.
ORDER BY updated_at DESC, name ASC, alert_id ASC
LIMIT $1 OFFSET $2;

-- name: CountAlerts :one
SELECT COUNT(*) FROM alerts;

-- name: GetAlert :one
SELECT
    alert_id, name, stock_name, ticker, ticker1, ticker2,
    conditions, combination_logic, last_triggered, action,
    timeframe, exchange, country, ratio, is_ratio,
    multi_timeframe_params,
    mixed_timeframe_params, raw_payload, created_at, updated_at,
    trigger_on_change, paused, repeat_within_day
FROM alerts
WHERE alert_id = $1;

-- name: CreateAlert :one
INSERT INTO alerts (
    alert_id, name, stock_name, ticker, ticker1, ticker2,
    conditions, combination_logic, last_triggered, action,
    timeframe, exchange, country, ratio, is_ratio,
    multi_timeframe_params,
    mixed_timeframe_params, raw_payload, created_at, updated_at,
    trigger_on_change, repeat_within_day
) VALUES (
    $1, $2, $3, $4, $5, $6,
    $7, $8, $9, $10,
    $11, $12, $13, $14, $15,
    $16, $17, $18, NOW(), NOW(),
    $19, $20
)
RETURNING *;

-- name: UpdateAlert :one
-- Named parameters (not $N) because trigger_on_change needs sqlc.narg: a NULL
-- (field absent from the request) keeps the stored value, so a client that
-- doesn't send it can't silently switch an alert back to level-triggered.
-- repeat_within_day likewise: absent keeps an hourly alert's choice.
UPDATE alerts SET
    name = sqlc.arg(name),
    stock_name = sqlc.arg(stock_name),
    ticker = sqlc.arg(ticker),
    ticker1 = sqlc.arg(ticker1),
    ticker2 = sqlc.arg(ticker2),
    conditions = sqlc.arg(conditions),
    combination_logic = sqlc.arg(combination_logic),
    action = sqlc.arg(action),
    timeframe = sqlc.arg(timeframe),
    exchange = sqlc.arg(exchange),
    country = sqlc.arg(country),
    ratio = sqlc.arg(ratio),
    is_ratio = sqlc.arg(is_ratio),
    multi_timeframe_params = sqlc.arg(multi_timeframe_params),
    mixed_timeframe_params = sqlc.arg(mixed_timeframe_params),
    raw_payload = sqlc.arg(raw_payload),
    trigger_on_change = COALESCE(sqlc.narg(trigger_on_change), trigger_on_change),
    repeat_within_day = COALESCE(sqlc.narg(repeat_within_day), repeat_within_day),
    updated_at = NOW()
WHERE alert_id = sqlc.arg(alert_id)
RETURNING *;

-- name: DeleteAlert :exec
DELETE FROM alerts WHERE alert_id = $1;

-- name: BulkDeleteAlerts :execrows
DELETE FROM alerts WHERE alert_id = ANY($1::uuid[]);

-- Pause or resume alerts. updated_at is left alone: the alert's definition
-- didn't change, and the lists sort by it. Rows already in that state aren't
-- counted.
-- name: SetAlertsPaused :execrows
UPDATE alerts SET paused = sqlc.arg(paused)::boolean
WHERE alert_id = ANY(sqlc.arg(alert_ids)::uuid[])
  AND paused <> sqlc.arg(paused)::boolean;

-- name: ExistingAlertIDs :many
SELECT alert_id FROM alerts WHERE alert_id = ANY(sqlc.arg(alert_ids)::uuid[]);

-- name: BulkUpdateLastTriggered :exec
UPDATE alerts SET
    last_triggered = $2,
    updated_at = NOW()
WHERE alert_id = $1;

-- Server-side filtered + paginated alert search (delete alerts page).

-- name: SearchAlertsPaginated :many
SELECT
    alert_id, name, stock_name, ticker, ticker1, ticker2,
    conditions, combination_logic, last_triggered, action,
    timeframe, exchange, country, ratio, is_ratio,
    multi_timeframe_params,
    mixed_timeframe_params, raw_payload, created_at, updated_at,
    trigger_on_change, paused, repeat_within_day
FROM alerts
WHERE
  (sqlc.arg(search)::text = '' OR
    name ILIKE '%' || sqlc.arg(search)::text || '%' OR
    ticker ILIKE '%' || sqlc.arg(search)::text || '%' OR
    stock_name ILIKE '%' || sqlc.arg(search)::text || '%')
  AND (cardinality(COALESCE(sqlc.arg(filter_exchanges)::text[], '{}'::text[])) = 0 OR exchange = ANY(COALESCE(sqlc.arg(filter_exchanges)::text[], '{}'::text[])))
  AND (cardinality(COALESCE(sqlc.arg(filter_timeframes)::text[], '{}'::text[])) = 0 OR timeframe = ANY(COALESCE(sqlc.arg(filter_timeframes)::text[], '{}'::text[])))
  AND (cardinality(COALESCE(sqlc.arg(filter_countries)::text[], '{}'::text[])) = 0 OR country = ANY(COALESCE(sqlc.arg(filter_countries)::text[], '{}'::text[])))
  AND (CASE sqlc.arg(triggered_filter)::text
    WHEN '' THEN TRUE
    WHEN 'never' THEN last_triggered IS NULL
    -- today, this_week, this_month, this_year: the caller works out the start in
    -- the reader's time zone (apps/grpc/alert_service/days.go).
    ELSE sqlc.narg(triggered_since)::timestamptz IS NULL
      OR last_triggered >= sqlc.narg(triggered_since)::timestamptz END)
  AND (sqlc.arg(condition_search)::text = '' OR
    conditions::text ILIKE '%' || sqlc.arg(condition_search)::text || '%')
  -- 'paused' or 'running'; anything else = both.
  AND (CASE sqlc.arg(paused_filter)::text
    WHEN 'paused' THEN paused
    WHEN 'running' THEN NOT paused
    ELSE TRUE END)
  -- Ticker-set filter (portfolio membership). Case-insensitive exact match on
  -- the primary ticker. Empty array = no filter.
  AND (cardinality(COALESCE(sqlc.arg(filter_tickers)::text[], '{}'::text[])) = 0
    OR upper(ticker) = ANY(SELECT upper(t) FROM unnest(COALESCE(sqlc.arg(filter_tickers)::text[], '{}'::text[])) AS t))
  -- Market-data filters (RBICS / asset type / ETF) live on stock_metadata, so
  -- they are applied as a semi-join. When no market-data filter is set the
  -- guard short-circuits, keeping alerts whose ticker has no metadata row.
  -- The symbol predicate mirrors the UI's matching: exact, base (suffix
  -- stripped), or base + '-US'. Served by idx_stock_metadata_symbol_upper.
  AND (cardinality(
        COALESCE(sqlc.arg(filter_asset_types)::text[], '{}'::text[]) ||
        COALESCE(sqlc.arg(filter_economies)::text[], '{}'::text[]) ||
        COALESCE(sqlc.arg(filter_sectors)::text[], '{}'::text[]) ||
        COALESCE(sqlc.arg(filter_subsectors)::text[], '{}'::text[]) ||
        COALESCE(sqlc.arg(filter_industry_groups)::text[], '{}'::text[]) ||
        COALESCE(sqlc.arg(filter_industries)::text[], '{}'::text[]) ||
        COALESCE(sqlc.arg(filter_subindustries)::text[], '{}'::text[]) ||
        COALESCE(sqlc.arg(filter_etf_issuers)::text[], '{}'::text[]) ||
        COALESCE(sqlc.arg(filter_asset_classes)::text[], '{}'::text[]) ||
        COALESCE(sqlc.arg(filter_etf_focuses)::text[], '{}'::text[]) ||
        COALESCE(sqlc.arg(filter_etf_niches)::text[], '{}'::text[])) = 0
    OR EXISTS (
      SELECT 1 FROM stock_metadata m
      WHERE upper(m.symbol) IN (
              upper(alerts.ticker),
              upper(split_part(alerts.ticker, '-', 1)),
              upper(split_part(alerts.ticker, '-', 1)) || '-US')
        AND (cardinality(COALESCE(sqlc.arg(filter_asset_types)::text[], '{}'::text[])) = 0 OR m.asset_type = ANY(COALESCE(sqlc.arg(filter_asset_types)::text[], '{}'::text[])))
        AND (cardinality(COALESCE(sqlc.arg(filter_economies)::text[], '{}'::text[])) = 0 OR m.rbics_economy = ANY(COALESCE(sqlc.arg(filter_economies)::text[], '{}'::text[])))
        AND (cardinality(COALESCE(sqlc.arg(filter_sectors)::text[], '{}'::text[])) = 0 OR m.rbics_sector = ANY(COALESCE(sqlc.arg(filter_sectors)::text[], '{}'::text[])))
        AND (cardinality(COALESCE(sqlc.arg(filter_subsectors)::text[], '{}'::text[])) = 0 OR m.rbics_subsector = ANY(COALESCE(sqlc.arg(filter_subsectors)::text[], '{}'::text[])))
        AND (cardinality(COALESCE(sqlc.arg(filter_industry_groups)::text[], '{}'::text[])) = 0 OR m.rbics_industry_group = ANY(COALESCE(sqlc.arg(filter_industry_groups)::text[], '{}'::text[])))
        AND (cardinality(COALESCE(sqlc.arg(filter_industries)::text[], '{}'::text[])) = 0 OR m.rbics_industry = ANY(COALESCE(sqlc.arg(filter_industries)::text[], '{}'::text[])))
        AND (cardinality(COALESCE(sqlc.arg(filter_subindustries)::text[], '{}'::text[])) = 0 OR m.rbics_subindustry = ANY(COALESCE(sqlc.arg(filter_subindustries)::text[], '{}'::text[])))
        AND (cardinality(COALESCE(sqlc.arg(filter_etf_issuers)::text[], '{}'::text[])) = 0 OR m.raw_payload->>'etf_issuer' = ANY(COALESCE(sqlc.arg(filter_etf_issuers)::text[], '{}'::text[])))
        AND (cardinality(COALESCE(sqlc.arg(filter_asset_classes)::text[], '{}'::text[])) = 0 OR m.raw_payload->>'asset_class' = ANY(COALESCE(sqlc.arg(filter_asset_classes)::text[], '{}'::text[])))
        AND (cardinality(COALESCE(sqlc.arg(filter_etf_focuses)::text[], '{}'::text[])) = 0 OR m.raw_payload->>'etf_focus' = ANY(COALESCE(sqlc.arg(filter_etf_focuses)::text[], '{}'::text[])))
        AND (cardinality(COALESCE(sqlc.arg(filter_etf_niches)::text[], '{}'::text[])) = 0 OR m.raw_payload->>'etf_niche' = ANY(COALESCE(sqlc.arg(filter_etf_niches)::text[], '{}'::text[])))
    ))
-- Sort (docs/ALERTS_TABLE_SORT_PLAN.md). sort_by is one of the keys below
-- (the handler maps anything else to ''); each key has an ASC and a DESC
-- entry, and only the pair matching sort_by / sort_desc is non-NULL, so the
-- query stays static. Text ignores case and compares bytewise (COLLATE "C"),
-- whatever the database locale, so the UI's browser-side sort can match it.
-- Blanks and never-triggered alerts go last both ways. The tail is the
-- default order plus alert_id, so equal keys always come back in one order and
-- paging can't repeat or skip a row. alertSortKeys in
-- apps/grpc/alert_service/sort.go lists the keys; a test keeps the two in step.
ORDER BY
  CASE WHEN sqlc.arg(sort_by)::text = 'name'           AND NOT sqlc.arg(sort_desc)::bool THEN lower(NULLIF(name, '')) COLLATE "C" END ASC NULLS LAST,
  CASE WHEN sqlc.arg(sort_by)::text = 'name'           AND sqlc.arg(sort_desc)::bool     THEN lower(NULLIF(name, '')) COLLATE "C" END DESC NULLS LAST,
  CASE WHEN sqlc.arg(sort_by)::text = 'ticker'         AND NOT sqlc.arg(sort_desc)::bool THEN lower(NULLIF(CASE WHEN is_ratio THEN concat(ticker1, '/', ticker2) ELSE ticker END, '')) COLLATE "C" END ASC NULLS LAST,
  CASE WHEN sqlc.arg(sort_by)::text = 'ticker'         AND sqlc.arg(sort_desc)::bool     THEN lower(NULLIF(CASE WHEN is_ratio THEN concat(ticker1, '/', ticker2) ELSE ticker END, '')) COLLATE "C" END DESC NULLS LAST,
  CASE WHEN sqlc.arg(sort_by)::text = 'timeframe'      AND NOT sqlc.arg(sort_desc)::bool THEN lower(NULLIF(timeframe, '')) COLLATE "C" END ASC NULLS LAST,
  CASE WHEN sqlc.arg(sort_by)::text = 'timeframe'      AND sqlc.arg(sort_desc)::bool     THEN lower(NULLIF(timeframe, '')) COLLATE "C" END DESC NULLS LAST,
  CASE WHEN sqlc.arg(sort_by)::text = 'exchange'       AND NOT sqlc.arg(sort_desc)::bool THEN lower(NULLIF(exchange, '')) COLLATE "C" END ASC NULLS LAST,
  CASE WHEN sqlc.arg(sort_by)::text = 'exchange'       AND sqlc.arg(sort_desc)::bool     THEN lower(NULLIF(exchange, '')) COLLATE "C" END DESC NULLS LAST,
  CASE WHEN sqlc.arg(sort_by)::text = 'last_triggered' AND NOT sqlc.arg(sort_desc)::bool THEN last_triggered END ASC NULLS LAST,
  CASE WHEN sqlc.arg(sort_by)::text = 'last_triggered' AND sqlc.arg(sort_desc)::bool     THEN last_triggered END DESC NULLS LAST,
  CASE WHEN sqlc.arg(sort_by)::text = 'updated_at'     AND NOT sqlc.arg(sort_desc)::bool THEN updated_at END ASC NULLS LAST,
  CASE WHEN sqlc.arg(sort_by)::text = 'updated_at'     AND sqlc.arg(sort_desc)::bool     THEN updated_at END DESC NULLS LAST,
  updated_at DESC, name ASC, alert_id ASC
LIMIT sqlc.arg(lim) OFFSET sqlc.arg(off);

-- name: CountSearchAlerts :one
SELECT COUNT(*) FROM alerts
WHERE
  (sqlc.arg(search)::text = '' OR
    name ILIKE '%' || sqlc.arg(search)::text || '%' OR
    ticker ILIKE '%' || sqlc.arg(search)::text || '%' OR
    stock_name ILIKE '%' || sqlc.arg(search)::text || '%')
  AND (cardinality(COALESCE(sqlc.arg(filter_exchanges)::text[], '{}'::text[])) = 0 OR exchange = ANY(COALESCE(sqlc.arg(filter_exchanges)::text[], '{}'::text[])))
  AND (cardinality(COALESCE(sqlc.arg(filter_timeframes)::text[], '{}'::text[])) = 0 OR timeframe = ANY(COALESCE(sqlc.arg(filter_timeframes)::text[], '{}'::text[])))
  AND (cardinality(COALESCE(sqlc.arg(filter_countries)::text[], '{}'::text[])) = 0 OR country = ANY(COALESCE(sqlc.arg(filter_countries)::text[], '{}'::text[])))
  AND (CASE sqlc.arg(triggered_filter)::text
    WHEN '' THEN TRUE
    WHEN 'never' THEN last_triggered IS NULL
    -- today, this_week, this_month, this_year: the caller works out the start in
    -- the reader's time zone (apps/grpc/alert_service/days.go).
    ELSE sqlc.narg(triggered_since)::timestamptz IS NULL
      OR last_triggered >= sqlc.narg(triggered_since)::timestamptz END)
  AND (sqlc.arg(condition_search)::text = '' OR
    conditions::text ILIKE '%' || sqlc.arg(condition_search)::text || '%')
  -- 'paused' or 'running'; anything else = both.
  AND (CASE sqlc.arg(paused_filter)::text
    WHEN 'paused' THEN paused
    WHEN 'running' THEN NOT paused
    ELSE TRUE END)
  -- Ticker-set filter (portfolio membership). Must stay identical to
  -- SearchAlertsPaginated's clause or the count will disagree with the rows.
  AND (cardinality(COALESCE(sqlc.arg(filter_tickers)::text[], '{}'::text[])) = 0
    OR upper(ticker) = ANY(SELECT upper(t) FROM unnest(COALESCE(sqlc.arg(filter_tickers)::text[], '{}'::text[])) AS t))
  -- Must stay identical to SearchAlertsPaginated's market-data clause, or the
  -- reported total will disagree with the rows actually returned.
  AND (cardinality(
        COALESCE(sqlc.arg(filter_asset_types)::text[], '{}'::text[]) ||
        COALESCE(sqlc.arg(filter_economies)::text[], '{}'::text[]) ||
        COALESCE(sqlc.arg(filter_sectors)::text[], '{}'::text[]) ||
        COALESCE(sqlc.arg(filter_subsectors)::text[], '{}'::text[]) ||
        COALESCE(sqlc.arg(filter_industry_groups)::text[], '{}'::text[]) ||
        COALESCE(sqlc.arg(filter_industries)::text[], '{}'::text[]) ||
        COALESCE(sqlc.arg(filter_subindustries)::text[], '{}'::text[]) ||
        COALESCE(sqlc.arg(filter_etf_issuers)::text[], '{}'::text[]) ||
        COALESCE(sqlc.arg(filter_asset_classes)::text[], '{}'::text[]) ||
        COALESCE(sqlc.arg(filter_etf_focuses)::text[], '{}'::text[]) ||
        COALESCE(sqlc.arg(filter_etf_niches)::text[], '{}'::text[])) = 0
    OR EXISTS (
      SELECT 1 FROM stock_metadata m
      WHERE upper(m.symbol) IN (
              upper(alerts.ticker),
              upper(split_part(alerts.ticker, '-', 1)),
              upper(split_part(alerts.ticker, '-', 1)) || '-US')
        AND (cardinality(COALESCE(sqlc.arg(filter_asset_types)::text[], '{}'::text[])) = 0 OR m.asset_type = ANY(COALESCE(sqlc.arg(filter_asset_types)::text[], '{}'::text[])))
        AND (cardinality(COALESCE(sqlc.arg(filter_economies)::text[], '{}'::text[])) = 0 OR m.rbics_economy = ANY(COALESCE(sqlc.arg(filter_economies)::text[], '{}'::text[])))
        AND (cardinality(COALESCE(sqlc.arg(filter_sectors)::text[], '{}'::text[])) = 0 OR m.rbics_sector = ANY(COALESCE(sqlc.arg(filter_sectors)::text[], '{}'::text[])))
        AND (cardinality(COALESCE(sqlc.arg(filter_subsectors)::text[], '{}'::text[])) = 0 OR m.rbics_subsector = ANY(COALESCE(sqlc.arg(filter_subsectors)::text[], '{}'::text[])))
        AND (cardinality(COALESCE(sqlc.arg(filter_industry_groups)::text[], '{}'::text[])) = 0 OR m.rbics_industry_group = ANY(COALESCE(sqlc.arg(filter_industry_groups)::text[], '{}'::text[])))
        AND (cardinality(COALESCE(sqlc.arg(filter_industries)::text[], '{}'::text[])) = 0 OR m.rbics_industry = ANY(COALESCE(sqlc.arg(filter_industries)::text[], '{}'::text[])))
        AND (cardinality(COALESCE(sqlc.arg(filter_subindustries)::text[], '{}'::text[])) = 0 OR m.rbics_subindustry = ANY(COALESCE(sqlc.arg(filter_subindustries)::text[], '{}'::text[])))
        AND (cardinality(COALESCE(sqlc.arg(filter_etf_issuers)::text[], '{}'::text[])) = 0 OR m.raw_payload->>'etf_issuer' = ANY(COALESCE(sqlc.arg(filter_etf_issuers)::text[], '{}'::text[])))
        AND (cardinality(COALESCE(sqlc.arg(filter_asset_classes)::text[], '{}'::text[])) = 0 OR m.raw_payload->>'asset_class' = ANY(COALESCE(sqlc.arg(filter_asset_classes)::text[], '{}'::text[])))
        AND (cardinality(COALESCE(sqlc.arg(filter_etf_focuses)::text[], '{}'::text[])) = 0 OR m.raw_payload->>'etf_focus' = ANY(COALESCE(sqlc.arg(filter_etf_focuses)::text[], '{}'::text[])))
        AND (cardinality(COALESCE(sqlc.arg(filter_etf_niches)::text[], '{}'::text[])) = 0 OR m.raw_payload->>'etf_niche' = ANY(COALESCE(sqlc.arg(filter_etf_niches)::text[], '{}'::text[])))
    ));

-- Scheduler queries: filter alerts by exchange(s) for a specific job run.

-- name: ListAlertsByExchange :many
SELECT
    alert_id, name, stock_name, ticker, ticker1, ticker2,
    conditions, combination_logic, last_triggered, action,
    timeframe, exchange, country, ratio, is_ratio,
    multi_timeframe_params,
    mixed_timeframe_params, raw_payload, created_at, updated_at,
    trigger_on_change, paused, repeat_within_day
FROM alerts
WHERE exchange = ANY(sqlc.arg(exchanges)::text[])
ORDER BY updated_at DESC, name ASC;

-- name: ListAlertsByExchangeAndTimeframe :many
SELECT
    alert_id, name, stock_name, ticker, ticker1, ticker2,
    conditions, combination_logic, last_triggered, action,
    timeframe, exchange, country, ratio, is_ratio,
    multi_timeframe_params,
    mixed_timeframe_params, raw_payload, created_at, updated_at,
    trigger_on_change, paused, repeat_within_day
FROM alerts
WHERE exchange = ANY(sqlc.arg(exchanges)::text[])
  AND timeframe = sqlc.arg(timeframe)
ORDER BY updated_at DESC, name ASC;

-- name: ListAlertsByExchangeAndTimeframes :many
SELECT
    alert_id, name, stock_name, ticker, ticker1, ticker2,
    conditions, combination_logic, last_triggered, action,
    timeframe, exchange, country, ratio, is_ratio,
    multi_timeframe_params,
    mixed_timeframe_params, raw_payload, created_at, updated_at,
    trigger_on_change, paused, repeat_within_day
FROM alerts
WHERE exchange = ANY(sqlc.arg(exchanges)::text[])
  AND timeframe = ANY(sqlc.arg(timeframes)::text[])
  -- What a run evaluates: a paused alert is never loaded (migration 034).
  AND NOT paused
ORDER BY updated_at DESC, name ASC;

-- Audit trail: single insert for deferred audit records.

-- name: InsertAlertAudit :exec
INSERT INTO alert_audits (
    timestamp, alert_id, ticker, stock_name, exchange, timeframe, action,
    evaluation_type, price_data_pulled, price_data_source, conditions_evaluated,
    alert_triggered, trigger_reason, execution_time_ms, cache_hit,
    error_message, additional_data, is_mixed_timeframe
) VALUES (
    $1, $2, $3, $4, $5, $6, $7,
    $8, $9, $10, $11,
    $12, $13, $14, $15,
    $16, $17, $18
);

-- Bulk audit insert via COPY protocol (pgx CopyFrom).

-- name: CopyAlertAudits :copyfrom
INSERT INTO alert_audits (
    timestamp, alert_id, ticker, stock_name, exchange, timeframe, action,
    evaluation_type, price_data_pulled, price_data_source, conditions_evaluated,
    alert_triggered, trigger_reason, execution_time_ms, cache_hit,
    error_message, additional_data, is_mixed_timeframe
) VALUES (
    $1, $2, $3, $4, $5, $6, $7,
    $8, $9, $10, $11,
    $12, $13, $14, $15,
    $16, $17, $18
);

-- Which signals fired (migration 023). Writing the same trigger again changes nothing.

-- name: InsertSignalFires :execrows
INSERT INTO signal_fires (fired_at, alert_id, ticker, ticker2, timeframe, condition, reading, held, source)
SELECT f.fired_at, f.alert_id, f.ticker, f.ticker2, f.timeframe, f.condition,
       NULLIF(f.reading, 'NaN'::float8), f.held, @source::text
FROM (
    SELECT unnest(@fired_ats::timestamptz[]) AS fired_at,
           unnest(@alert_ids::text[])        AS alert_id,
           unnest(@tickers::text[])          AS ticker,
           unnest(@ticker2s::text[])         AS ticker2,
           unnest(@timeframes::text[])       AS timeframe,
           unnest(@conditions::text[])       AS condition,
           unnest(@readings::float8[])       AS reading,
           unnest(@helds::boolean[])         AS held
) f
ON CONFLICT (alert_id, fired_at, condition) DO NOTHING;

-- name: ListSignalFires :many
SELECT fired_at, alert_id, ticker, ticker2, timeframe, condition, reading, held, source
FROM signal_fires
ORDER BY fired_at, id;

-- name: ListUnsignedTriggers :many
-- Triggers with no signal recorded, oldest first: the ones from before migration 023.
SELECT a.timestamp, a.alert_id, a.ticker, a.timeframe, a.evaluation_type
FROM alert_audits a
WHERE a.alert_triggered
  AND NOT EXISTS (SELECT 1 FROM signal_fires f WHERE f.alert_id = a.alert_id AND f.fired_at = a.timestamp)
ORDER BY a.timestamp, a.id;
