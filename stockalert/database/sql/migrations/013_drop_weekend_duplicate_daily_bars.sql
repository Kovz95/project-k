-- Data cleanup, 2026-12-03: weekend-dated duplicate daily bars.
--
-- FMP's daily history for exchanges that never trade at weekends holds
-- weekend-dated bars anyway, each next to the real weekday bar of the same
-- session: a Sunday row next to Monday's (ASX around daylight-saving changes,
-- nearly every ticker), a Saturday row next to Friday's. It is an identical
-- copy, an early snapshot or the same bar under another price adjustment.
-- Stored, it was a second copy of one session ([-2] equal to [-1] on that
-- Monday), and the weekly resampler turned each into a one-day weekly bar
-- stamped a week later on the weekend. The price writers now drop them
-- (calendar.WeekendDuplicates) and put any real weekend session in the
-- Monday-to-Sunday week it ends (calendar.WeekEndingFriday); this migration
-- cleans up what was stored before.
--
-- Same rule as the writers: tickers whose stock_metadata exchange is set
-- (on 2026-12-03 every one is a calendar exchange), except NSE INDIA and
-- BSE INDIA, which hold real weekend sessions (Muhurat, special Saturday and
-- Budget-day sessions). Tickers without metadata aren't updated by anything
-- and are left alone.
--
-- 1. Delete each weekend-dated daily bar whose weekday neighbour is stored
--    (Sunday → Monday, Saturday → Friday).
-- 2. Delete each weekend-stamped weekly bar whose week has a Friday row: it
--    is the old bucketing's one-day bar, or an older builder's
--    Monday-to-Saturday week duplicating that Friday row. Then rebuild the
--    Friday bar of each week that still holds a weekend session (India, or a
--    weekend bar with no weekday neighbour) from its Monday-to-Sunday
--    dailies. Only existing rows are rewritten.
-- 3. Rebuild the monthly bar of each finished month that held a deleted
--    duplicate or is stamped on a weekend, from its dailies, where the stored
--    dailies cover the whole month (some bar before it) and a monthly bar
--    exists. The stamp is the month's last daily date, as the writers set it.
--
-- Safe to re-run: once the duplicates are gone, step 1 finds none, step 2
-- rewrites the same values and step 3 rebuilds only real weekend sessions'
-- months to the same values. The runner applies the file in one transaction,
-- which the ON COMMIT DROP temp tables rely on.

CREATE TEMP TABLE weekend_dup ON COMMIT DROP AS
SELECT d.ticker, d.date
FROM daily_prices d
JOIN stock_metadata s ON s.symbol = d.ticker
WHERE s.exchange IS NOT NULL
  AND s.exchange NOT IN ('NSE INDIA', 'BSE INDIA')
  AND EXTRACT(ISODOW FROM d.date) IN (6, 7)
  AND EXISTS (
      SELECT 1 FROM daily_prices n
      WHERE n.ticker = d.ticker
        AND n.date = d.date + CASE WHEN EXTRACT(ISODOW FROM d.date) = 7 THEN 1 ELSE -1 END
  );

-- Months to rebuild in step 3, gathered before the dailies go.
CREATE TEMP TABLE month_fix ON COMMIT DROP AS
SELECT DISTINCT ticker, date_trunc('month', date)::date AS month_start
FROM weekend_dup
UNION
SELECT m.ticker, date_trunc('month', m.month_ending)::date
FROM monthly_prices m
JOIN stock_metadata s ON s.symbol = m.ticker
WHERE s.exchange IS NOT NULL
  AND EXTRACT(ISODOW FROM m.month_ending) IN (6, 7);

-- Step 1.
DELETE FROM daily_prices d
USING weekend_dup w
WHERE d.ticker = w.ticker AND d.date = w.date;

-- Step 2. (A weekend-stamped bar whose week has no Friday row may be the only
-- record of that week, and stays.)
DELETE FROM weekly_prices w
USING stock_metadata s
WHERE s.symbol = w.ticker
  AND s.exchange IS NOT NULL
  AND EXTRACT(ISODOW FROM w.week_ending) IN (6, 7)
  AND EXISTS (
      SELECT 1 FROM weekly_prices f
      WHERE f.ticker = w.ticker
        AND f.week_ending = w.week_ending - (EXTRACT(ISODOW FROM w.week_ending)::int - 5)
  );

WITH weeks AS (
    SELECT DISTINCT d.ticker,
           d.date - (EXTRACT(ISODOW FROM d.date)::int - 5) AS week_ending
    FROM daily_prices d
    JOIN stock_metadata s ON s.symbol = d.ticker
    WHERE s.exchange IS NOT NULL
      AND EXTRACT(ISODOW FROM d.date) IN (6, 7)
), bars AS (
    SELECT k.ticker, k.week_ending,
           (array_agg(d.open  ORDER BY d.date))[1]      AS open,
           max(d.high)                                  AS high,
           min(d.low)                                   AS low,
           (array_agg(d.close ORDER BY d.date DESC))[1] AS close,
           sum(d.volume)::bigint                        AS volume
    FROM weeks k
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

-- Step 3.
DELETE FROM month_fix f
WHERE f.month_start >= date_trunc('month', CURRENT_DATE)::date
   OR NOT EXISTS (SELECT 1 FROM daily_prices d
                  WHERE d.ticker = f.ticker AND d.date < f.month_start)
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
USING month_bar b
WHERE m.ticker = b.ticker
  AND m.month_ending >= b.month_start
  AND m.month_ending < (b.month_start + INTERVAL '1 month')::date;

INSERT INTO monthly_prices (ticker, month_ending, open, high, low, close, volume, updated_at)
SELECT ticker, month_ending, open, high, low, close, volume, NOW()
FROM month_bar;
