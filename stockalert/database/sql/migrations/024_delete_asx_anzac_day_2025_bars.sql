-- Data cleanup, 2026-12-16: FMP's bar for Anzac Day 2025 on the ASX.
--
-- The ASX was closed on Friday 2025-04-25, Anzac Day, but FMP's daily history
-- holds a bar dated that day for nearly every Australian ticker. viz's Price
-- sources report found it on 269 of the 281 Australian names it compares
-- (reit-viz/docs/indicator-gaps-plan.md, step 2), the only closed day it found
-- there in any number. The generated holiday list starts in 2026, so nothing
-- dropped it. The price writers now drop it from every fetch
-- (calendar.ClosedDayBar), so a backfill can't store it again; this migration
-- removes what was stored.
--
-- 1. Delete the daily bar dated 2025-04-25 of each ticker whose stock_metadata
--    exchange is ASX.
-- 2. Rebuild that week's bar from the dailies left: Monday 2025-04-21 to
--    Sunday 2025-04-27, stamped Friday 2025-04-25 as the writers stamp it
--    (calendar.WeekEndingFriday). Only existing rows are rewritten, and only
--    where the stored dailies reach back before that week. A week whose only
--    daily bar was the closed day has nothing left to show, and its row goes.
-- 3. Rebuild April 2025's monthly bar the same way, where the stored dailies
--    cover the whole month (some bar before it) and a monthly bar exists. Its
--    stamp is the month's last daily date, as the writers set it.
--
-- Safe to re-run: once the bars are gone, step 1 finds none, and steps 2 and 3
-- only touch the tickers step 1 found. The runner applies the file in one
-- transaction, which the ON COMMIT DROP temp tables rely on.

CREATE TEMP TABLE anzac_2025 ON COMMIT DROP AS
SELECT d.ticker
FROM daily_prices d
JOIN stock_metadata s ON s.symbol = d.ticker
WHERE s.exchange = 'ASX'
  AND d.date = DATE '2025-04-25';

-- Step 1.
DELETE FROM daily_prices d
USING anzac_2025 a
WHERE d.ticker = a.ticker
  AND d.date = DATE '2025-04-25';

-- Step 2.
CREATE TEMP TABLE anzac_week ON COMMIT DROP AS
SELECT a.ticker
FROM anzac_2025 a
WHERE EXISTS (SELECT 1 FROM daily_prices p
              WHERE p.ticker = a.ticker AND p.date < DATE '2025-04-21');

WITH bars AS (
    SELECT k.ticker,
           (array_agg(d.open  ORDER BY d.date))[1]      AS open,
           max(d.high)                                  AS high,
           min(d.low)                                   AS low,
           (array_agg(d.close ORDER BY d.date DESC))[1] AS close,
           sum(d.volume)::bigint                        AS volume
    FROM anzac_week k
    JOIN daily_prices d
      ON d.ticker = k.ticker
     AND d.date BETWEEN DATE '2025-04-21' AND DATE '2025-04-27'
    GROUP BY k.ticker
)
UPDATE weekly_prices w
SET open = b.open, high = b.high, low = b.low, close = b.close,
    volume = b.volume, updated_at = NOW()
FROM bars b
WHERE w.ticker = b.ticker
  AND w.week_ending = DATE '2025-04-25';

DELETE FROM weekly_prices w
USING anzac_week k
WHERE w.ticker = k.ticker
  AND w.week_ending = DATE '2025-04-25'
  AND NOT EXISTS (SELECT 1 FROM daily_prices d
                  WHERE d.ticker = k.ticker
                    AND d.date BETWEEN DATE '2025-04-21' AND DATE '2025-04-27');

-- Step 3.
CREATE TEMP TABLE anzac_month ON COMMIT DROP AS
SELECT a.ticker,
       max(d.date)                                  AS month_ending,
       (array_agg(d.open  ORDER BY d.date))[1]      AS open,
       max(d.high)                                  AS high,
       min(d.low)                                   AS low,
       (array_agg(d.close ORDER BY d.date DESC))[1] AS close,
       sum(d.volume)::bigint                        AS volume
FROM anzac_2025 a
JOIN daily_prices d
  ON d.ticker = a.ticker
 AND d.date >= DATE '2025-04-01'
 AND d.date < DATE '2025-05-01'
WHERE EXISTS (SELECT 1 FROM daily_prices p
              WHERE p.ticker = a.ticker AND p.date < DATE '2025-04-01')
  AND EXISTS (SELECT 1 FROM monthly_prices m
              WHERE m.ticker = a.ticker
                AND m.month_ending >= DATE '2025-04-01'
                AND m.month_ending < DATE '2025-05-01')
GROUP BY a.ticker;

DELETE FROM monthly_prices m
USING anzac_month b
WHERE m.ticker = b.ticker
  AND m.month_ending >= DATE '2025-04-01'
  AND m.month_ending < DATE '2025-05-01';

INSERT INTO monthly_prices (ticker, month_ending, open, high, low, close, volume, updated_at)
SELECT ticker, month_ending, open, high, low, close, volume, NOW()
FROM anzac_month;
