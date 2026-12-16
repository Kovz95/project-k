package price

// The price history check: every ticker's stored history against FMP's, once a
// month, slowly.
//
// A ticker's stored daily bars should be FMP's history as FMP serves it today.
// They stop being that when FMP adjusts the history (a split) and only part of it
// is written again: the jobs did that until 2026-12 (history.go), and the Price
// Database's manual update and a ticker's return after a gap still can. The part
// left behind is always the oldest, so the check compares a ticker's first
// stored bars with FMP's bars for the same days. When their level differs it
// downloads the whole history again and writes it over the stored one
// (rewriteHistory). Then, for every ticker, it compares the stored weekly and
// monthly closes with the ones its dailies give, and rebuilds them all when one
// differs.
//
// It runs in the worker with its own FMP client, one request a second, so the
// jobs keep their pace; a pass of ~9,000 tickers takes about three hours. Its
// progress is in app_documents (historyCheckDoc), so a restart resumes the pass.
// PRICE_HISTORY_CHECK=0 turns it off.

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"math"
	"sort"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"stockalert/calendar"
	db "stockalert/database/generated"
)

const (
	historyCheckDoc = "price_history_check"
	// A new pass starts this long after the last one started.
	historyCheckEvery = 30 * 24 * time.Hour
	// The first pass waits this long after the worker starts, so its first jobs go first.
	historyCheckStartDelay = 10 * time.Minute
	// FMP's bars for this many calendar days from a ticker's first stored day are
	// compared with the stored ones.
	historyCheckWindowDays = 30
	// Fewer days than this in common: the check can't tell (unclear).
	historyCheckMinCompared = 3
	// A different level: the median stored/FMP close ratio is further than this
	// from 1. The same tolerance decides when a weekly or monthly close no
	// longer matches its dailies.
	historyLevelTol = 0.005
	// At most this many whole-history downloads in one pass (each ~0.5 MB):
	// more names than that differing would mean something else is wrong.
	historyCheckMaxRewrites = 2000
	// The pass's progress is saved after every this many tickers.
	historyCheckSaveEvery = 100
	// FMP pace of the check's own client.
	HistoryCheckFMPInterval = time.Second
)

// historyStore is what the check reads and writes (*db.Queries).
type historyStore interface {
	priceStore
	ListStockMetadataForAlerts(ctx context.Context) ([]db.ListStockMetadataForAlertsRow, error)
	GetAppDocument(ctx context.Context, documentKey string) (db.AppDocument, error)
	UpsertAppDocument(ctx context.Context, arg db.UpsertAppDocumentParams) error
}

// historyPass counts one pass over every ticker.
type historyPass struct {
	Started  time.Time  `json:"started"`
	Finished *time.Time `json:"finished,omitempty"`
	// The last ticker checked: a resumed pass starts after it.
	After string `json:"after,omitempty"`

	Checked   int `json:"checked"`   // tickers with stored daily bars
	Agreed    int `json:"agreed"`    // first stored bars at FMP's level
	Rewritten int `json:"rewritten"` // not: whole history downloaded and written again
	Unclear   int `json:"unclear"`   // FMP has too few bars on those days to compare
	Capped    int `json:"capped"`    // not, but the pass had already rewritten historyCheckMaxRewrites
	Failed    int `json:"failed"`    // a read, a download or a write failed

	DaysDeleted int `json:"days_deleted"` // stored days a rewritten history no longer has
	DaysKept    int `json:"days_kept"`    // the same, kept (orphanDays)

	WeeksRebuilt  int `json:"weeks_rebuilt"`  // tickers whose weekly closes didn't match their dailies
	MonthsRebuilt int `json:"months_rebuilt"` // the same for monthly closes
}

// historyCheckState is the app_documents payload.
type historyCheckState struct {
	Current *historyPass `json:"current,omitempty"` // the pass under way
	Last    *historyPass `json:"last,omitempty"`    // the last finished pass
}

// due reports whether a pass should run: one is under way, none has run, or
// the last started historyCheckEvery ago.
func (s *historyCheckState) due(now time.Time) bool {
	return s.Current != nil || s.Last == nil || now.Sub(s.Last.Started) >= historyCheckEvery
}

// HistoryCheck runs the price history check (see the top of this file).
type HistoryCheck struct {
	store  historyStore
	fmp    FMPFetcher
	logger *slog.Logger
	now    func() time.Time
	// wait sleeps for d, or returns false when ctx ends first.
	wait func(ctx context.Context, d time.Duration) bool
}

// NewHistoryCheck builds the check. fmp should be its own, slow client
// (NewFMPClientEvery(key, HistoryCheckFMPInterval)).
func NewHistoryCheck(store historyStore, fmp FMPFetcher, logger *slog.Logger) *HistoryCheck {
	return &HistoryCheck{
		store:  store,
		fmp:    fmp,
		logger: logger,
		now:    time.Now,
		wait: func(ctx context.Context, d time.Duration) bool {
			t := time.NewTimer(d)
			defer t.Stop()
			select {
			case <-ctx.Done():
				return false
			case <-t.C:
				return true
			}
		},
	}
}

// Run checks once an hour whether a pass is due and runs it, until ctx ends.
func (h *HistoryCheck) Run(ctx context.Context) {
	if !h.wait(ctx, historyCheckStartDelay) {
		return
	}
	for {
		st, err := h.load(ctx)
		if err != nil {
			h.logger.Warn("price history check: reading its progress failed", "error", err)
		} else if st.due(h.now()) {
			h.runPass(ctx, st)
		}
		if !h.wait(ctx, time.Hour) {
			return
		}
	}
}

func (h *HistoryCheck) load(ctx context.Context) (*historyCheckState, error) {
	st := &historyCheckState{}
	doc, err := h.store.GetAppDocument(ctx, historyCheckDoc)
	if errors.Is(err, pgx.ErrNoRows) {
		return st, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(doc.Payload, st); err != nil {
		return nil, err
	}
	return st, nil
}

func (h *HistoryCheck) save(st *historyCheckState) {
	payload, err := json.Marshal(st)
	if err != nil {
		return
	}
	// Saved even when the worker is stopping, so the pass resumes where it was.
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := h.store.UpsertAppDocument(ctx, db.UpsertAppDocumentParams{DocumentKey: historyCheckDoc, Payload: payload}); err != nil {
		h.logger.Warn("price history check: saving its progress failed", "error", err)
	}
}

// runPass checks every listed ticker after st.Current.After, in symbol order.
func (h *HistoryCheck) runPass(ctx context.Context, st *historyCheckState) {
	if st.Current == nil {
		st.Current = &historyPass{Started: h.now().UTC()}
		h.logger.Info("price history check: pass started")
	} else {
		h.logger.Info("price history check: pass resumed", "after", st.Current.After, "checked", st.Current.Checked)
	}
	p := st.Current
	meta, err := h.store.ListStockMetadataForAlerts(ctx)
	if err != nil {
		h.logger.Warn("price history check: listing tickers failed", "error", err)
		return
	}
	// Go's byte order, not the database's collation: After must mean the same
	// thing on every run.
	sort.Slice(meta, func(i, j int) bool { return meta[i].Symbol < meta[j].Symbol })
	n := 0
	for _, m := range meta {
		if m.Symbol <= p.After || !m.Exchange.Valid || m.Exchange.String == "" {
			continue
		}
		if ctx.Err() != nil {
			h.save(st)
			return
		}
		h.checkTicker(ctx, m.Exchange.String, m.Symbol, p)
		p.After = m.Symbol
		if n++; n%historyCheckSaveEvery == 0 {
			h.save(st)
		}
	}
	if ctx.Err() != nil {
		h.save(st)
		return
	}
	done := h.now().UTC()
	p.Finished = &done
	st.Last, st.Current = p, nil
	h.save(st)
	h.logger.Info("price history check: pass finished", "checked", p.Checked, "agreed", p.Agreed,
		"rewritten", p.Rewritten, "unclear", p.Unclear, "capped", p.Capped, "failed", p.Failed,
		"days_deleted", p.DaysDeleted, "days_kept", p.DaysKept,
		"weeks_rebuilt", p.WeeksRebuilt, "months_rebuilt", p.MonthsRebuilt)
}

// startVerdict is what the first stored bars say about a ticker's history.
type startVerdict int

const (
	startAgrees startVerdict = iota
	startDiffers
	startUnclear
)

// compareStart compares the stored closes (oldest first) with FMP's on the days
// both have, from the first stored day for historyCheckWindowDays: the median of
// stored ÷ FMP away from 1 by more than historyLevelTol is a different level.
func compareStart(stored, fmp []DailyRow) startVerdict {
	if len(stored) == 0 {
		return startUnclear
	}
	first, err := time.Parse("2006-01-02", stored[0].Date)
	if err != nil {
		return startUnclear
	}
	end := first.AddDate(0, 0, historyCheckWindowDays).Format("2006-01-02")
	theirs := make(map[string]float64, len(fmp))
	for _, r := range fmp {
		theirs[r.Date] = r.Close
	}
	var ratios []float64
	for _, r := range stored {
		if r.Date > end {
			break
		}
		if c, ok := theirs[r.Date]; ok && c > 0 && r.Close > 0 {
			ratios = append(ratios, r.Close/c)
		}
	}
	if len(ratios) < historyCheckMinCompared {
		return startUnclear
	}
	if math.Abs(median(ratios)-1) > historyLevelTol {
		return startDiffers
	}
	return startAgrees
}

func median(xs []float64) float64 {
	s := append([]float64(nil), xs...)
	sort.Float64s(s)
	m := len(s) / 2
	if len(s)%2 == 1 {
		return s[m]
	}
	return (s[m-1] + s[m]) / 2
}

// checkTicker checks one ticker's history, and then its weekly and monthly bars.
func (h *HistoryCheck) checkTicker(ctx context.Context, exchange, ticker string, p *historyPass) {
	rows, err := h.store.GetDailyPricesBatch(ctx, db.GetDailyPricesBatchParams{
		Tickers:   []string{ticker},
		SinceDate: pgtype.Date{Time: time.Date(1990, 1, 1, 0, 0, 0, 0, time.UTC), Valid: true},
	})
	if err != nil {
		h.logger.Warn("price history check: loading daily bars failed", "ticker", ticker, "error", err)
		p.Failed++
		return
	}
	daily := storedDailyRows(rows)
	if len(daily) == 0 {
		return
	}
	p.Checked++
	first := daily[0].Date
	end, _ := time.Parse("2006-01-02", first)
	theirs, err := h.fmp.FetchDailyRange(ctx, ticker, first, end.AddDate(0, 0, historyCheckWindowDays).Format("2006-01-02"))
	verdict := startUnclear
	if err != nil {
		h.logger.Warn("price history check: FMP download failed", "ticker", ticker, "error", err)
		p.Failed++
	} else {
		verdict = compareStart(daily, theirs)
	}
	switch verdict {
	case startAgrees:
		p.Agreed++
	case startUnclear:
		if err == nil {
			p.Unclear++
		}
	case startDiffers:
		if p.Rewritten >= historyCheckMaxRewrites {
			p.Capped++
			break
		}
		if h.rewrite(ctx, exchange, ticker, first, p) {
			p.Rewritten++
			return // every week and month was rebuilt from the new history
		}
		p.Failed++
	}
	h.checkPeriods(ctx, exchange, ticker, daily, p)
}

// rewrite downloads the ticker's whole history and writes it over the stored one.
func (h *HistoryCheck) rewrite(ctx context.Context, exchange, ticker, first string, p *historyPass) bool {
	from := historyStart
	if first < from {
		from = first
	}
	rows, err := h.fmp.FetchDailyRange(ctx, ticker, from, "")
	if err == nil && len(rows) == 0 {
		err = errors.New("FMP returned no bars")
	}
	if err != nil {
		h.logger.Warn("price history check: whole-history download failed", "ticker", ticker, "error", err)
		return false
	}
	now := h.now()
	rows = storableDailyRows(exchange, rows, now)
	if err := writeDailyRows(ctx, h.store, ticker, rows); err != nil {
		h.logger.Warn("price history check: writing the history failed", "ticker", ticker, "error", err)
		return false
	}
	res, err := rewriteHistory(ctx, h.store, exchange, ticker, rows, now)
	if err != nil {
		h.logger.Warn("price history check: rebuilding after the rewrite failed", "ticker", ticker, "error", err)
		return false
	}
	p.DaysDeleted += res.DaysDeleted
	p.DaysKept += res.DaysKept
	return true
}

// checkPeriods rebuilds every weekly (and every monthly) bar of a ticker from
// its stored dailies when one stored close differs from the one they give.
func (h *HistoryCheck) checkPeriods(ctx context.Context, exchange, ticker string, daily []DailyRow, p *historyPass) {
	now := h.now()
	since, _ := time.Parse("2006-01-02", daily[0].Date)
	sinceArg := pgtype.Date{Time: since, Valid: true}

	weeks := resampleDailyToWeekly(daily)
	if stored, err := h.store.GetWeeklyPricesBatch(ctx, db.GetWeeklyPricesBatchParams{Tickers: []string{ticker}, SinceDate: sinceArg}); err != nil {
		h.logger.Warn("price history check: loading weekly bars failed", "ticker", ticker, "error", err)
		p.Failed++
	} else {
		want := make(map[string]float64, len(weeks))
		for _, w := range weeks {
			if calendar.BarPeriodClosed(exchange, w.WeekEnding, now) {
				want[w.WeekEnding.Format("2006-01-02")] = w.Close
			}
		}
		have := make(map[string]float64, len(stored))
		for _, s := range stored {
			if s.WeekEnding.Valid {
				have[calendar.WeekEndingFriday(s.WeekEnding.Time).Format("2006-01-02")] = s.Close
			}
		}
		if closesDiffer(want, have) {
			if _, err := writeWeeks(ctx, h.store, exchange, ticker, weeks, now); err != nil {
				h.logger.Warn("price history check: rebuilding weekly bars failed", "ticker", ticker, "error", err)
				p.Failed++
			} else {
				p.WeeksRebuilt++
			}
		}
	}

	months := resampleDailyToMonthly(daily)
	if stored, err := h.store.GetMonthlyPricesBatch(ctx, db.GetMonthlyPricesBatchParams{Tickers: []string{ticker}, SinceDate: sinceArg}); err != nil {
		h.logger.Warn("price history check: loading monthly bars failed", "ticker", ticker, "error", err)
		p.Failed++
	} else {
		want := make(map[string]float64, len(months))
		for _, mo := range months {
			if calendar.BarPeriodClosed(exchange, calendar.MonthEnd(mo.MonthEnding), now) {
				want[mo.MonthEnding.Format("2006-01")] = mo.Close
			}
		}
		have := make(map[string]float64, len(stored))
		for _, s := range stored {
			if s.MonthEnding.Valid {
				have[s.MonthEnding.Time.Format("2006-01")] = s.Close
			}
		}
		if closesDiffer(want, have) {
			if _, err := writeMonths(ctx, h.store, exchange, ticker, months, now); err != nil {
				h.logger.Warn("price history check: rebuilding monthly bars failed", "ticker", ticker, "error", err)
				p.Failed++
			} else {
				p.MonthsRebuilt++
			}
		}
	}
}

// closesDiffer reports whether a stored period close differs from the one the
// dailies give by more than historyLevelTol. A period only one side has is no
// difference: the stored bars may start later, or a period may not have ended.
func closesDiffer(want, have map[string]float64) bool {
	for k, w := range want {
		s, ok := have[k]
		if !ok || w <= 0 {
			continue
		}
		if math.Abs(s/w-1) > historyLevelTol {
			return true
		}
	}
	return false
}
