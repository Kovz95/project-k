package price

// The period rebuild (reit-viz/docs/one-price-source-plan.md, step 7). It runs
// once for each periodRebuildVersion. Every ticker with stored daily bars,
// listed or retired, a series of its own or a listing, has its weekly and
// monthly bars built again from its dailies by the one rule
// (calendar.WeeklyBars / MonthlyBars), wherever the stored ones aren't that:
//   - a field or the stamp differs;
//   - a finished period is missing;
//   - a stored one has no daily bar inside the span the dailies cover.
// Bars stored before the first daily are left alone.
//
// It reads and writes the database only, never FMP. It runs in the history
// check's loop, after the dividend refresh and before the check, and its
// progress is in app_documents (periodRebuildDoc). After it, the monthly check
// compares a listed ticker's periods the same way (rebuildPeriods).
//
// Version 1 (2026-12-19). viz's periods check (verify-prod.yml what=bars
// action=periods) found:
//   - 13,076 weeks and 368 months whose open, high, low or volume no longer
//     matched their dailies, nearly all in retired tickers;
//   - 1,232 retired tickers with no monthly bars;
//   - 3,778 months missing inside histories.
// The same day the rule began opening a period at its first open above 0.

import (
	"context"
	"math"
	"sort"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"stockalert/calendar"
	db "stockalert/database/generated"
)

const (
	periodRebuildDoc = "period_rebuild"
	// Raise it when every stored week and month must be built again (after a
	// change to calendar.WeeklyBars / MonthlyBars).
	periodRebuildVersion = 1
	// On a calendar the worker doesn't know (a series of its own, a listing
	// without metadata) every period counts as finished (calendar.DailyBarFinal),
	// so the newest week and month are left unless the ticker's newest daily bar
	// is older than this: they may still be forming.
	periodStoppedAfter = 14 * 24 * time.Hour
	// A pause after each ticker, so the pass never holds the database for long.
	periodRebuildPace = 10 * time.Millisecond
)

// allHistory is a since date before every stored bar.
var allHistory = pgtype.Date{Time: time.Date(1900, 1, 1, 0, 0, 0, 0, time.UTC), Valid: true}

// passTicker is one ticker a pass goes over.
type passTicker struct {
	symbol, exchange string
}

// passTickers lists a pass's tickers in Go's byte order: the listed ones with
// an exchange, or for the period rebuild every ticker with daily bars (with
// its exchange where its metadata has one).
func (h *HistoryCheck) passTickers(ctx context.Context, kind passKind) ([]passTicker, error) {
	var out []passTicker
	if kind == periodPass {
		rows, err := h.store.LastDailyPerTicker(ctx)
		if err != nil {
			return nil, err
		}
		for _, r := range rows {
			if r.Ticker != "" {
				out = append(out, passTicker{symbol: r.Ticker, exchange: r.Exchange.String})
			}
		}
	} else {
		meta, err := h.store.ListStockMetadataForAlerts(ctx)
		if err != nil {
			return nil, err
		}
		for _, m := range meta {
			if m.Exchange.Valid && m.Exchange.String != "" {
				out = append(out, passTicker{symbol: m.Symbol, exchange: m.Exchange.String})
			}
		}
	}
	// Go's byte order, not the database's collation: After must mean the same
	// thing on every run.
	sort.Slice(out, func(i, j int) bool { return out[i].symbol < out[j].symbol })
	return out, nil
}

// rebuildTicker is the period rebuild's work on one ticker.
func (h *HistoryCheck) rebuildTicker(ctx context.Context, t passTicker, p *historyPass) {
	rows, err := h.store.GetDailyPricesBatch(ctx, db.GetDailyPricesBatchParams{Tickers: []string{t.symbol}, SinceDate: allHistory})
	if err != nil {
		h.logger.Warn("period rebuild: loading daily bars failed", "ticker", t.symbol, "error", err)
		p.Failed++
		return
	}
	daily := storedDailyRows(rows)
	if len(daily) == 0 {
		return
	}
	p.Checked++
	h.rebuildPeriods(ctx, t.exchange, t.symbol, daily, p)
	h.wait(ctx, periodRebuildPace)
}

// rebuildPeriods builds a ticker's finished weeks and months from its stored
// dailies (ascending) and, where the stored ones aren't those (diffPeriods),
// writes every week (or month) of the span over them (replaceWeeks /
// replaceMonths).
func (h *HistoryCheck) rebuildPeriods(ctx context.Context, exchange, ticker string, daily []DailyRow, p *historyPass) {
	now := h.now()
	since, _ := time.Parse("2006-01-02", daily[0].Date)
	newest, _ := time.Parse("2006-01-02", daily[len(daily)-1].Date)
	_, known := calendar.DailyBarFinalAt(exchange, newest)
	leaveNewest := !known && now.Sub(newest) < periodStoppedAfter
	sinceArg := pgtype.Date{Time: since, Valid: true}

	weeks := resampleDailyToWeekly(daily)
	if leaveNewest && len(weeks) > 0 {
		weeks = weeks[:len(weeks)-1]
	}
	if stored, err := h.store.GetWeeklyPricesBatch(ctx, db.GetWeeklyPricesBatchParams{Tickers: []string{ticker}, SinceDate: sinceArg}); err != nil {
		h.logger.Warn("period rebuild: loading weekly bars failed", "ticker", ticker, "error", err)
		p.Failed++
	} else {
		var want []rulePeriod
		for _, w := range weeks {
			if calendar.WeekClosed(exchange, w.WeekEnding, now) {
				d := w.WeekEnding.Format("2006-01-02")
				want = append(want, rulePeriod{key: d, stamp: d, open: w.Open, high: w.High, low: w.Low, close: w.Close, volume: w.Volume})
			}
		}
		have := make([]storedPeriod, 0, len(stored))
		for _, s := range stored {
			if s.WeekEnding.Valid {
				have = append(have, storedPeriod{key: calendar.WeekEndingFriday(s.WeekEnding.Time).Format("2006-01-02"),
					stamp: s.WeekEnding.Time.Format("2006-01-02"), open: s.Open, high: s.High, low: s.Low, close: s.Close, volume: s.Volume})
			}
		}
		d := diffPeriods(want, have)
		p.WeeksDiffer += d.differ
		p.WeeksMissing += d.missing
		if d.stale() {
			if _, removed, err := replaceWeeks(ctx, h.store, exchange, ticker, weeks, now); err != nil {
				h.logger.Warn("period rebuild: writing weekly bars failed", "ticker", ticker, "error", err)
				p.Failed++
			} else {
				p.WeeksRebuilt++
				p.WeeksRemoved += removed
			}
		}
	}

	months := resampleDailyToMonthly(daily)
	if leaveNewest && len(months) > 0 {
		months = months[:len(months)-1]
	}
	if stored, err := h.store.GetMonthlyPricesBatch(ctx, db.GetMonthlyPricesBatchParams{Tickers: []string{ticker}, SinceDate: sinceArg}); err != nil {
		h.logger.Warn("period rebuild: loading monthly bars failed", "ticker", ticker, "error", err)
		p.Failed++
	} else {
		var want []rulePeriod
		for _, mo := range months {
			if calendar.BarPeriodClosed(exchange, calendar.MonthEnd(mo.MonthEnding), now) {
				want = append(want, rulePeriod{key: mo.MonthEnding.Format("2006-01"), stamp: mo.MonthEnding.Format("2006-01-02"),
					open: mo.Open, high: mo.High, low: mo.Low, close: mo.Close, volume: mo.Volume})
			}
		}
		have := make([]storedPeriod, 0, len(stored))
		for _, s := range stored {
			if s.MonthEnding.Valid {
				have = append(have, storedPeriod{key: s.MonthEnding.Time.Format("2006-01"), stamp: s.MonthEnding.Time.Format("2006-01-02"),
					open: s.Open, high: s.High, low: s.Low, close: s.Close, volume: s.Volume})
			}
		}
		d := diffPeriods(want, have)
		p.MonthsDiffer += d.differ
		p.MonthsMissing += d.missing
		if d.stale() {
			if _, removed, err := replaceMonths(ctx, h.store, exchange, ticker, months, now); err != nil {
				h.logger.Warn("period rebuild: writing monthly bars failed", "ticker", ticker, "error", err)
				p.Failed++
			} else {
				p.MonthsRebuilt++
				p.MonthsRemoved += removed
			}
		}
	}
}

// rulePeriod is a finished week or month as the rule gives it; key names the
// period (a week's Friday, a month's "2006-01"), stamp is the date it is
// stored under.
type rulePeriod struct {
	key, stamp             string
	open, high, low, close float64
	volume                 int64
}

// storedPeriod is a stored weekly or monthly row, keyed as rulePeriod.
type storedPeriod struct {
	key, stamp      string
	open, high, low pgtype.Float8
	close           float64
	volume          pgtype.Int8
}

// periodDiff counts how a ticker's stored periods differ from the rule's.
type periodDiff struct {
	differ  int // a field or the stamp differs
	missing int // a finished period the store lacks
	extra   int // a stored row inside the span the rule has no period for, or a second row of a period
}

func (d periodDiff) stale() bool { return d.differ+d.missing+d.extra > 0 }

// diffPeriods compares the rule's finished periods (ascending) with the stored
// rows. A NULL reads as 0, as every reader of the tables reads it.
func diffPeriods(want []rulePeriod, have []storedPeriod) periodDiff {
	var d periodDiff
	if len(want) == 0 {
		return d
	}
	byKey := make(map[string]storedPeriod, len(have))
	for _, s := range have {
		if _, dup := byKey[s.key]; dup {
			d.extra++
		}
		byKey[s.key] = s
	}
	inRule := make(map[string]bool, len(want))
	for _, w := range want {
		inRule[w.key] = true
		s, ok := byKey[w.key]
		if !ok {
			d.missing++
			continue
		}
		if !samePeriod(w, s) {
			d.differ++
		}
	}
	first, last := want[0].key, want[len(want)-1].key
	for k := range byKey {
		if !inRule[k] && k >= first && k <= last {
			d.extra++
		}
	}
	return d
}

// samePeriod: the stored row is the rule's period, stamp and fields. A NULL reads as 0.
func samePeriod(w rulePeriod, s storedPeriod) bool {
	return s.stamp == w.stamp && samePeriodValue(s.open.Float64, w.open) && samePeriodValue(s.high.Float64, w.high) &&
		samePeriodValue(s.low.Float64, w.low) && samePeriodValue(s.close, w.close) && s.volume.Int64 == w.volume
}

// samePeriodValue: the rule copies prices from its days, so a stored price
// equals its rule's but for the last bits a round trip may change.
func samePeriodValue(a, b float64) bool {
	return a == b || math.Abs(a-b) <= 1e-9*math.Max(math.Abs(a), math.Abs(b))
}
