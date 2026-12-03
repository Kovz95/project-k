-- Data cleanup, 2026-12-03: periods stored as more than one weekly or monthly
-- bar.
--
-- Weekly: the Go writers stamp every week with its Friday (Monday-to-Sunday
-- weeks, calendar.WeekEndingFriday). A legacy builder stamped a week with the
-- last day it had: Thursday for a week whose Friday was a holiday (Good
-- Friday), and the run day for a week still in progress (Tuesday 2026-02-17,
-- Thursday 2026-02-05) or a week split at the year end (12-31). Where the Go
-- writers later rebuilt the week, both rows stayed: on prod about 8 to 22
-- weeks per ticker since 2021 hold two bars.
--
-- Monthly: a month is stamped with its last daily date, which moved while a
-- partial month was stored (before the final-bar fix of 2026-12-03, e.g. a
-- row dated 2026-08-04 next to 2026-08-31 for every ticker on prod).
--
-- The upserts now delete the period's other rows themselves; this migration
-- cleans up what was stored before. For every week holding a row not stamped
-- Friday, and every month holding more than one row:
--
--   * when the stored dailies cover the whole period (some bar before it) and
--     the period is over, the period becomes one bar rebuilt from them, as the
--     writers build it (open of the first day, high/low over the period, close
--     of the last day, summed volume; a week stamped Friday, a month stamped
--     with its last daily date);
--   * otherwise one stored row stays: the week's Friday row if there is one,
--     else its latest-stamped row moved to the Friday stamp; the month's
--     latest-stamped row, which covers the most days.
--
-- Safe to re-run: afterwards no week holds a non-Friday row and no month two
-- rows, so nothing matches. The runner applies the file in one transaction,
-- which the ON COMMIT DROP temp tables rely on.

-- Weekly.

CREATE TEMP TABLE week_fix ON COMMIT DROP AS
SELECT DISTINCT ticker,
       week_ending - (EXTRACT(ISODOW FROM week_ending)::int - 5) AS friday
FROM weekly_prices
WHERE EXTRACT(ISODOW FROM week_ending) <> 5;
ANALYZE week_fix;

-- LATERAL: one index range scan per week (a plain join hash-joins the whole
-- daily table, several times slower, and services wait on this at startup).
CREATE TEMP TABLE week_bar ON COMMIT DROP AS
SELECT f.ticker, f.friday, b.open, b.high, b.low, b.close, b.volume
FROM week_fix f
CROSS JOIN LATERAL (
    SELECT (array_agg(d.open  ORDER BY d.date))[1]      AS open,
           max(d.high)                                  AS high,
           min(d.low)                                   AS low,
           (array_agg(d.close ORDER BY d.date DESC))[1] AS close,
           sum(d.volume)::bigint                        AS volume,
           count(*)                                     AS days
    FROM daily_prices d
    WHERE d.ticker = f.ticker
      AND d.date BETWEEN f.friday - 4 AND f.friday + 2
) b
WHERE b.days > 0
  AND f.friday + 2 < CURRENT_DATE
  AND EXISTS (SELECT 1 FROM daily_prices e
              WHERE e.ticker = f.ticker AND e.date < f.friday - 4);
ANALYZE week_bar;

-- No rebuild and no Friday row: the latest-stamped row takes the Friday stamp.
UPDATE weekly_prices w
SET week_ending = l.friday, updated_at = NOW()
FROM (
    SELECT f.ticker, f.friday,
           (SELECT max(x.week_ending) FROM weekly_prices x
            WHERE x.ticker = f.ticker
              AND x.week_ending BETWEEN f.friday - 4 AND f.friday + 2) AS latest
    FROM week_fix f
    WHERE NOT EXISTS (SELECT 1 FROM week_bar b
                      WHERE b.ticker = f.ticker AND b.friday = f.friday)
      AND NOT EXISTS (SELECT 1 FROM weekly_prices x
                      WHERE x.ticker = f.ticker AND x.week_ending = f.friday)
) l
WHERE w.ticker = l.ticker AND w.week_ending = l.latest;

-- Every week in week_fix now has, or is about to get, its Friday row.
DELETE FROM weekly_prices w
USING week_fix f
WHERE w.ticker = f.ticker
  AND w.week_ending BETWEEN f.friday - 4 AND f.friday + 2
  AND w.week_ending <> f.friday;

INSERT INTO weekly_prices (ticker, week_ending, open, high, low, close, volume, updated_at)
SELECT ticker, friday, open, high, low, close, volume, NOW()
FROM week_bar
ON CONFLICT (ticker, week_ending) DO UPDATE SET
    open = EXCLUDED.open, high = EXCLUDED.high, low = EXCLUDED.low,
    close = EXCLUDED.close, volume = EXCLUDED.volume, updated_at = NOW()
WHERE (weekly_prices.open, weekly_prices.high, weekly_prices.low, weekly_prices.close, weekly_prices.volume)
      IS DISTINCT FROM (EXCLUDED.open, EXCLUDED.high, EXCLUDED.low, EXCLUDED.close, EXCLUDED.volume);

-- Monthly.

CREATE TEMP TABLE month_dup ON COMMIT DROP AS
SELECT ticker, date_trunc('month', month_ending)::date AS month_start,
       max(month_ending) AS latest
FROM monthly_prices
GROUP BY 1, 2
HAVING count(*) > 1;
ANALYZE month_dup;

CREATE TEMP TABLE month_dup_bar ON COMMIT DROP AS
SELECT f.ticker, f.month_start, b.month_ending, b.open, b.high, b.low, b.close, b.volume
FROM month_dup f
CROSS JOIN LATERAL (
    SELECT max(d.date)                                  AS month_ending,
           (array_agg(d.open  ORDER BY d.date))[1]      AS open,
           max(d.high)                                  AS high,
           min(d.low)                                   AS low,
           (array_agg(d.close ORDER BY d.date DESC))[1] AS close,
           sum(d.volume)::bigint                        AS volume,
           count(*)                                     AS days
    FROM daily_prices d
    WHERE d.ticker = f.ticker
      AND d.date >= f.month_start
      AND d.date < (f.month_start + INTERVAL '1 month')::date
) b
WHERE b.days > 0
  AND f.month_start < date_trunc('month', CURRENT_DATE)::date
  AND EXISTS (SELECT 1 FROM daily_prices e
              WHERE e.ticker = f.ticker AND e.date < f.month_start);
ANALYZE month_dup_bar;

DELETE FROM monthly_prices m
USING month_dup f
WHERE m.ticker = f.ticker
  AND m.month_ending >= f.month_start
  AND m.month_ending < (f.month_start + INTERVAL '1 month')::date
  AND (m.month_ending <> f.latest
       OR EXISTS (SELECT 1 FROM month_dup_bar b
                  WHERE b.ticker = f.ticker AND b.month_start = f.month_start));

INSERT INTO monthly_prices (ticker, month_ending, open, high, low, close, volume, updated_at)
SELECT ticker, month_ending, open, high, low, close, volume, NOW()
FROM month_dup_bar
ON CONFLICT (ticker, month_ending) DO UPDATE SET
    open = EXCLUDED.open, high = EXCLUDED.high, low = EXCLUDED.low,
    close = EXCLUDED.close, volume = EXCLUDED.volume, updated_at = NOW()
WHERE (monthly_prices.open, monthly_prices.high, monthly_prices.low, monthly_prices.close, monthly_prices.volume)
      IS DISTINCT FROM (EXCLUDED.open, EXCLUDED.high, EXCLUDED.low, EXCLUDED.close, EXCLUDED.volume);
