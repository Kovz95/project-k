package price

// Periods after a revised day (2026-12-21). The daily job stores each ticker's last dailyTailLimit bars again every
// run, so FMP's later revisions of a finished day (most often its volume, sometimes its close, high or low) land in
// daily_prices. The weekly and monthly jobs build a period once, after it ends, from the five weeks or three months
// before, so a day revised after that left its week (or month) built from the day as first fetched until the next
// weekly job, and a weekly alert read it. viz's periods check (verify-prod.yml what=bars action=periods) found 1,948
// such weeks on 2026-12-21, one in each of 1,948 of 12,031 tickers, nearly all the newest finished week of a market
// whose Monday run had read Friday's bar again (volume in 1,856 of them, the close in 175).
//
// So the daily job builds the finished weeks and months its tails reach again by the one rule, from the stored
// dailies, and writes those whose bar differs from the stored one or isn't stored. An unchanged period isn't written.

import (
	"context"
	"fmt"
	"time"

	"stockalert/calendar"
	db "stockalert/database/generated"
)

// mondayOf is the Monday of t's week (weeks run Monday to Sunday, the rule's).
func mondayOf(t time.Time) time.Time {
	d := time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, time.UTC)
	wd := int(d.Weekday())
	if wd == 0 {
		wd = 7
	}
	return d.AddDate(0, 0, -(wd - 1))
}

// revisedPeriods writes, for each ticker the daily job refreshed from a tail, the finished weeks and months from the
// ones its tail begins in on, where the rule's bar differs from the stored one or none is stored. A ticker whose
// whole history was downloaded is left out: rewriteHistory rebuilt its periods. It returns how many weeks and months
// it wrote.
func revisedPeriods(ctx context.Context, store priceStore, exchange string, fetched []dailyFetch, now time.Time) (weeks, months int, err error) {
	// Each ticker's first period: the Monday of its tail's first day, or that day's month's first, the earlier. Every
	// day of a period that begins on or after it is loaded. Never before the previous month's first (floor): a stopped
	// or thinly traded ticker's tail can begin years back, and the batch reads every ticker from the earliest start.
	floor := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, time.UTC).AddDate(0, -1, 0)
	from := make(map[string]time.Time, len(fetched))
	var tickers []string
	var since time.Time
	for _, f := range fetched {
		if f.full || f.whole || len(f.rows) == 0 {
			continue
		}
		// The tail's first day: its earliest, whatever the order (FMP sends the newest first; until 2026-12-24 this
		// read rows[0], the newest, so a finished week begun in the month before, and that month, were never built
		// again: three weeks ending 2026-12-04 kept a revised day's old volume).
		first := f.rows[0].Date
		for _, r := range f.rows {
			if r.Date < first {
				first = r.Date
			}
		}
		d0, perr := time.Parse("2006-01-02", first)
		if perr != nil {
			continue
		}
		start := mondayOf(d0)
		if m := time.Date(d0.Year(), d0.Month(), 1, 0, 0, 0, 0, time.UTC); m.Before(start) {
			start = m
		}
		if start.Before(floor) {
			start = floor
		}
		if _, dup := from[f.ticker]; !dup {
			tickers = append(tickers, f.ticker)
		}
		from[f.ticker] = start
		if since.IsZero() || start.Before(since) {
			since = start
		}
	}
	if len(tickers) == 0 {
		return 0, 0, nil
	}
	sinceArg := pgDate(since)
	dailyRows, err := store.GetDailyPricesBatch(ctx, db.GetDailyPricesBatchParams{Tickers: tickers, SinceDate: sinceArg})
	if err != nil {
		return 0, 0, fmt.Errorf("loading daily bars: %w", err)
	}
	storedWeeks, err := store.GetWeeklyPricesBatch(ctx, db.GetWeeklyPricesBatchParams{Tickers: tickers, SinceDate: sinceArg})
	if err != nil {
		return 0, 0, fmt.Errorf("loading weekly bars: %w", err)
	}
	storedMonths, err := store.GetMonthlyPricesBatch(ctx, db.GetMonthlyPricesBatchParams{Tickers: tickers, SinceDate: sinceArg})
	if err != nil {
		return 0, 0, fmt.Errorf("loading monthly bars: %w", err)
	}

	daily := make(map[string][]db.GetDailyPricesBatchRow, len(tickers))
	for _, r := range dailyRows {
		daily[r.Ticker] = append(daily[r.Ticker], r)
	}
	haveWeeks := make(map[string]map[string]storedPeriod, len(tickers))
	for _, s := range storedWeeks {
		if !s.WeekEnding.Valid {
			continue
		}
		if haveWeeks[s.Ticker] == nil {
			haveWeeks[s.Ticker] = map[string]storedPeriod{}
		}
		haveWeeks[s.Ticker][calendar.WeekEndingFriday(s.WeekEnding.Time).Format("2006-01-02")] = storedPeriod{
			stamp: s.WeekEnding.Time.Format("2006-01-02"), open: s.Open, high: s.High, low: s.Low, close: s.Close, volume: s.Volume}
	}
	haveMonths := make(map[string]map[string]storedPeriod, len(tickers))
	for _, s := range storedMonths {
		if !s.MonthEnding.Valid {
			continue
		}
		if haveMonths[s.Ticker] == nil {
			haveMonths[s.Ticker] = map[string]storedPeriod{}
		}
		haveMonths[s.Ticker][s.MonthEnding.Time.Format("2006-01")] = storedPeriod{
			stamp: s.MonthEnding.Time.Format("2006-01-02"), open: s.Open, high: s.High, low: s.Low, close: s.Close, volume: s.Volume}
	}

	var errs []error
	for _, t := range tickers {
		rows := storedDailyRows(daily[t])
		if len(rows) == 0 {
			continue
		}
		start := from[t]
		// On a calendar the worker doesn't know every period counts as finished: the newest is left while it may
		// still be forming (as the period rebuild leaves it).
		newest, _ := time.Parse("2006-01-02", rows[len(rows)-1].Date)
		_, known := calendar.DailyBarFinalAt(exchange, newest)
		leaveNewest := !known && now.Sub(newest) < periodStoppedAfter

		ws := resampleDailyToWeekly(rows)
		if leaveNewest && len(ws) > 0 {
			ws = ws[:len(ws)-1]
		}
		var writeW []weeklyBar
		for _, w := range ws {
			if mondayOf(w.WeekEnding).Before(start) || !calendar.WeekClosed(exchange, w.WeekEnding, now) {
				continue
			}
			key := w.WeekEnding.Format("2006-01-02")
			s, ok := haveWeeks[t][key]
			if !ok || !samePeriod(rulePeriod{key: key, stamp: key, open: w.Open, high: w.High, low: w.Low, close: w.Close, volume: w.Volume}, s) {
				writeW = append(writeW, w)
			}
		}
		if len(writeW) > 0 {
			n, werr := writeWeeks(ctx, store, exchange, t, writeW, now)
			weeks += n
			if werr != nil {
				errs = append(errs, fmt.Errorf("%s: %w", t, werr))
			}
		}

		ms := resampleDailyToMonthly(rows)
		if leaveNewest && len(ms) > 0 {
			ms = ms[:len(ms)-1]
		}
		var writeM []monthlyBar
		for _, mo := range ms {
			first := time.Date(mo.MonthEnding.Year(), mo.MonthEnding.Month(), 1, 0, 0, 0, 0, time.UTC)
			if first.Before(start) || !calendar.BarPeriodClosed(exchange, calendar.MonthEnd(mo.MonthEnding), now) {
				continue
			}
			key := mo.MonthEnding.Format("2006-01")
			s, ok := haveMonths[t][key]
			if !ok || !samePeriod(rulePeriod{key: key, stamp: mo.MonthEnding.Format("2006-01-02"), open: mo.Open, high: mo.High, low: mo.Low, close: mo.Close, volume: mo.Volume}, s) {
				writeM = append(writeM, mo)
			}
		}
		if len(writeM) > 0 {
			n, merr := writeMonths(ctx, store, exchange, t, writeM, now)
			months += n
			if merr != nil {
				errs = append(errs, fmt.Errorf("%s: %w", t, merr))
			}
		}
	}
	if len(errs) > 0 {
		return weeks, months, fmt.Errorf("%d tickers' periods not written, the first: %w", len(errs), errs[0])
	}
	return weeks, months, nil
}
