-- 029, 2026-12-19: every weekend-dated daily bar that isn't a session.
--
-- Migration 013 deleted the weekend copies FMP's history holds next to a
-- weekday bar (ASX's Sunday copy of Monday, and others), for listings with an
-- exchange. Counted on prod on 2026-12-19, what it left:
--   - 422 Sunday copies in the histories of 134 retired tickers, which have no
--     stock_metadata row (old spellings, dropped listings, none still updated):
--     .AX 147, .HK 141, two symbols without a suffix 105, the rest in .KL, .T,
--     .L, .JK and .TW;
--   - one listed ASX bar, Sunday 2026-12-13: a suspended listing's frozen
--     price with no Monday bar beside it, which 013's rule (and the writers'
--     until now) kept.
-- The writers now drop every weekend bar on an exchange that trades Monday to
-- Friday (calendar.WeekendDuplicates). This deletes what is stored, listed or
-- not, except:
--   - crypto (BTCUSD, ETHUSD: calendar.ExchangeCrypto), which trades every day;
--   - India (NSE INDIA, BSE INDIA, or a .NS / .BO ticker without a listing),
--     whose weekend bars are real sessions: Muhurat on a weekend Diwali,
--     Budget-day and special Saturday sessions.
-- It keeps 5,424 weekend bars. Read-only dry run on prod, 2026-12-19: the
-- selection took 2.4 s through the date index; 423 weekly rows and 1 monthly
-- row are rebuilt.
-- Then each week and finished month that held a deleted bar is rebuilt from
-- its remaining dailies, as 013 did (a Sunday copy of Monday's bar sat in the
-- Monday-to-Sunday week before that Monday, so that week closed on the next
-- week's price). A week left with no daily bar loses its weekly bar.
--
-- The deletes are noted in price_ticker_changes (migration 025), so viz's copy
-- of the bars reads those tickers again. Safe to re-run: once the bars are gone
-- it deletes and rebuilds nothing. The runner applies the file in one
-- transaction, which the ON COMMIT DROP temp tables rely on.

-- Read through the date index: about 1,250 weekend days since 2003 (nothing older is kept).
CREATE TEMP TABLE weekend_bar ON COMMIT DROP AS
SELECT d.ticker, d.date
FROM daily_prices d
LEFT JOIN stock_metadata s ON s.symbol = d.ticker
WHERE d.date = ANY (ARRAY(SELECT g::date
                          FROM generate_series('2003-01-01'::date, CURRENT_DATE, INTERVAL '1 day') g
                          WHERE EXTRACT(ISODOW FROM g) IN (6, 7)))
  AND d.ticker NOT IN ('BTCUSD', 'ETHUSD')
  AND COALESCE(s.exchange, '') NOT IN ('NSE INDIA', 'BSE INDIA')
  AND d.ticker !~ '\.(NS|BO)$';

-- The weeks (stamped Friday: the Monday-to-Sunday week a Saturday or Sunday
-- ends) and months they sat in, gathered before the dailies go.
CREATE TEMP TABLE week_fix ON COMMIT DROP AS
SELECT DISTINCT ticker, date - (EXTRACT(ISODOW FROM date)::int - 5) AS week_ending
FROM weekend_bar;

CREATE TEMP TABLE month_fix ON COMMIT DROP AS
SELECT DISTINCT ticker, date_trunc('month', date)::date AS month_start
FROM weekend_bar;

DELETE FROM daily_prices d
USING weekend_bar w
WHERE d.ticker = w.ticker AND d.date = w.date;

-- Weeks: rebuild each stored bar from the week's remaining dailies; a week
-- with none left loses its bar.
WITH bars AS (
    SELECT k.ticker, k.week_ending,
           (array_agg(d.open  ORDER BY d.date))[1]      AS open,
           max(d.high)                                  AS high,
           min(d.low)                                   AS low,
           (array_agg(d.close ORDER BY d.date DESC))[1] AS close,
           sum(d.volume)::bigint                        AS volume
    FROM week_fix k
    JOIN daily_prices d
      ON d.ticker = k.ticker
     AND d.date BETWEEN k.week_ending - 4 AND k.week_ending + 2
    GROUP BY k.ticker, k.week_ending
)
UPDATE weekly_prices w
SET open = b.open, high = b.high, low = b.low, close = b.close,
    volume = b.volume, updated_at = NOW()
FROM bars b
WHERE w.ticker = b.ticker AND w.week_ending = b.week_ending;

DELETE FROM weekly_prices w
USING week_fix k
WHERE w.ticker = k.ticker
  AND w.week_ending = k.week_ending
  AND NOT EXISTS (SELECT 1 FROM daily_prices d
                  WHERE d.ticker = k.ticker
                    AND d.date BETWEEN k.week_ending - 4 AND k.week_ending + 2);

-- Months: each finished month with a stored bar, rebuilt from its dailies and
-- stamped on its last daily date, as the writers stamp it.
DELETE FROM month_fix f
WHERE f.month_start >= date_trunc('month', CURRENT_DATE)::date
   OR NOT EXISTS (SELECT 1 FROM monthly_prices m
                  WHERE m.ticker = f.ticker
                    AND m.month_ending >= f.month_start
                    AND m.month_ending < (f.month_start + INTERVAL '1 month')::date);

CREATE TEMP TABLE month_bar ON COMMIT DROP AS
SELECT f.ticker, f.month_start,
       max(d.date)                                  AS month_ending,
       (array_agg(d.open  ORDER BY d.date))[1]      AS open,
       max(d.high)                                  AS high,
       min(d.low)                                   AS low,
       (array_agg(d.close ORDER BY d.date DESC))[1] AS close,
       sum(d.volume)::bigint                        AS volume
FROM month_fix f
JOIN daily_prices d
  ON d.ticker = f.ticker
 AND d.date >= f.month_start
 AND d.date < (f.month_start + INTERVAL '1 month')::date
GROUP BY f.ticker, f.month_start;

DELETE FROM monthly_prices m
USING month_fix f
WHERE m.ticker = f.ticker
  AND m.month_ending >= f.month_start
  AND m.month_ending < (f.month_start + INTERVAL '1 month')::date;

INSERT INTO monthly_prices (ticker, month_ending, open, high, low, close, volume, updated_at)
SELECT ticker, month_ending, open, high, low, close, volume, NOW()
FROM month_bar;
