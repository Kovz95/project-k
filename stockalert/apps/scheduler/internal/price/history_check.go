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
// (rewriteHistory). When FMP has bars before the first stored one, the history
// is short: it is counted, and with PRICE_BACKFILL=1 deepened the same way. Then, for every ticker, it compares the stored weekly and
// monthly closes with the ones its dailies give, and rebuilds them all when one
// differs.
//
// It runs in the worker with its own FMP client, one request a second, so the
// jobs keep their pace; a pass of ~9,000 tickers takes about three hours. Its
// progress is in app_documents (historyCheckDoc), so a restart resumes the pass.
// PRICE_HISTORY_CHECK=0 turns it off. When FMP refuses a request (ErrFMPRefused:
// its bandwidth limit, which the daily jobs share, or a refused key), the loop
// stops its passes there and leaves FMP alone for a day (pauseIfRefused).
//
// The same loop runs two other things:
//   - The backfill (PRICE_BACKFILL=1): once, before any check, every listed
//     ticker's whole FMP history and dividend history written over the stored
//     ones, which deepens the database from 2021-03-01 to 2003, or each ticker's
//     first FMP bar if later (calendar.HistoryStartDay;
//     reit-viz/docs/one-price-source-plan.md, step 2). Its progress is in
//     backfillDoc; when it has finished it never runs again.
//   - The dividend calendar: once a day, every dividend FMP lists with an
//     ex-dividend date in the last dividendCalendarBack days or the next
//     dividendCalendarAhead, for the listed tickers, in one request.
//   - The dividend refresh: once for each dividendRefreshVersion, after the
//     backfill and before any check, every listed ticker's dividend history
//     read again and written over the stored one (replaceDividends). Version 1
//     (2026-12-18) stores the sum of two dividends that go ex on the same day,
//     where the backfill had kept one of them. Its progress is in
//     dividendRefreshDoc; raising the version reads them all again.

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
	historyCheckDoc     = "price_history_check"
	backfillDoc         = "price_backfill"
	dividendCalendarDoc = "dividend_calendar"
	dividendRefreshDoc  = "dividend_refresh"
	// Raise it when the stored dividends must all be read again (see the top
	// of this file).
	dividendRefreshVersion = 1
	// The dividend calendar is read again this long after its last read, around
	// these days.
	dividendCalendarEvery = 20 * time.Hour
	dividendCalendarBack  = 21
	dividendCalendarAhead = 60
	// A new pass starts this long after the last one started.
	historyCheckEvery = 30 * 24 * time.Hour
	// The first pass waits this long after the worker starts, so its first jobs go first.
	historyCheckStartDelay = 10 * time.Minute
	// FMP's bars for this many calendar days from a ticker's first stored day are
	// compared with the stored ones.
	historyCheckWindowDays = 30
	// And from this many calendar days before it: FMP bars there mean the
	// history is stored short.
	historyCheckBeforeDays = 14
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
	dividendStore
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

	WeeksRemoved  int `json:"weeks_removed,omitempty"`  // stored weekly rows a rebuilt history doesn't have
	MonthsRemoved int `json:"months_removed,omitempty"` // the same for monthly rows

	// Short: the check found FMP bars before the first stored one (counted in
	// Agreed until the backfill is switched on, then Deepened).
	Short int `json:"short,omitempty"`
	// The backfill, and Deepened the check too.
	Deepened  int `json:"deepened,omitempty"`   // tickers whose whole history was written (the check: stored short)
	DaysAdded int `json:"days_added,omitempty"` // daily bars stored that weren't before
	Empty     int `json:"empty,omitempty"`      // FMP has no bars for the ticker
	Dividends int `json:"dividends,omitempty"`  // dividends stored
	// Summed: ex-dividend days FMP lists more than one dividend on, stored as
	// their sum (dividendArgs).
	Summed int `json:"summed,omitempty"`
	// Version: the dividend refresh's version this pass read them for.
	Version int `json:"version,omitempty"`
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
	// backfill: run the one-time whole-history backfill before any check.
	backfill bool
	// pausedUntil: no FMP request before then, after FMP refused one
	// (pauseIfRefused); refused: the ticker under way was refused.
	pausedUntil time.Time
	refused     bool
}

// fmpRefusedPause is how long the check, the backfill and the dividend
// calendar leave FMP alone after it refuses a request.
const fmpRefusedPause = 24 * time.Hour

// pauseIfRefused stops this loop's FMP requests for fmpRefusedPause when err is
// a refusal of the account (ErrFMPRefused): the daily jobs share its allowance
// and come first, so a pass of thousands of tickers mustn't keep asking. The
// pass stops at the refused ticker and resumes there.
func (h *HistoryCheck) pauseIfRefused(err error) {
	if !errors.Is(err, ErrFMPRefused) {
		return
	}
	h.refused = true
	h.pausedUntil = h.now().Add(fmpRefusedPause)
}

// WithBackfill turns the one-time backfill on (PRICE_BACKFILL).
func (h *HistoryCheck) WithBackfill(on bool) *HistoryCheck {
	h.backfill = on
	return h
}

// passKind tells the check's, the backfill's and the dividend refresh's
// passes apart.
type passKind struct {
	doc     string
	name    string // in log messages
	version int    // a new pass's Version
}

var (
	checkPass    = passKind{doc: historyCheckDoc, name: "price history check"}
	backfillPass = passKind{doc: backfillDoc, name: "price backfill"}
	dividendPass = passKind{doc: dividendRefreshDoc, name: "dividend refresh", version: dividendRefreshVersion}
)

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
		if h.now().Before(h.pausedUntil) {
			if !h.wait(ctx, time.Hour) {
				return
			}
			continue
		}
		h.dividendCalendar(ctx)
		if h.backfill && !h.backfillDone(ctx) {
			// No check until the backfill has finished: both rewrite histories.
			if !h.wait(ctx, time.Hour) {
				return
			}
			continue
		}
		if !h.dividendsRefreshed(ctx) {
			// One pass over FMP at a time: the check waits for it.
			if !h.wait(ctx, time.Hour) {
				return
			}
			continue
		}
		st, err := h.load(ctx, historyCheckDoc)
		if err != nil {
			h.logger.Warn("price history check: reading its progress failed", "error", err)
		} else if st.due(h.now()) {
			h.runPass(ctx, st, checkPass)
		}
		if !h.wait(ctx, time.Hour) {
			return
		}
	}
}

// backfillDone runs the backfill's pass, or what is left of it, and reports
// whether it has finished (now or before).
func (h *HistoryCheck) backfillDone(ctx context.Context) bool {
	st, err := h.load(ctx, backfillDoc)
	if err != nil {
		h.logger.Warn("price backfill: reading its progress failed", "error", err)
		return false
	}
	if st.Current == nil && st.Last != nil {
		return true
	}
	h.runPass(ctx, st, backfillPass)
	return st.Current == nil && st.Last != nil
}

// dividendsRefreshed runs the dividend refresh's pass, or what is left of it,
// and reports whether every ticker's dividends have been read again for
// dividendRefreshVersion (now or before).
func (h *HistoryCheck) dividendsRefreshed(ctx context.Context) bool {
	st, err := h.load(ctx, dividendRefreshDoc)
	if err != nil {
		h.logger.Warn("dividend refresh: reading its progress failed", "error", err)
		return false
	}
	done := func() bool { return st.Current == nil && st.Last != nil && st.Last.Version >= dividendPass.version }
	if done() {
		return true
	}
	if st.Current != nil && st.Current.Version < dividendPass.version {
		st.Current = nil // the version was raised during a pass: start again
	}
	h.runPass(ctx, st, dividendPass)
	return done()
}

func (h *HistoryCheck) load(ctx context.Context, key string) (*historyCheckState, error) {
	st := &historyCheckState{}
	doc, err := h.store.GetAppDocument(ctx, key)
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

// save writes v to app_documents under key, even when the worker is stopping,
// so a pass resumes where it was.
func (h *HistoryCheck) save(key string, v any) {
	payload, err := json.Marshal(v)
	if err != nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := h.store.UpsertAppDocument(ctx, db.UpsertAppDocumentParams{DocumentKey: key, Payload: payload}); err != nil {
		h.logger.Warn("price history check: saving its progress failed", "document", key, "error", err)
	}
}

// runPass checks (or, for the backfill, deepens) every listed ticker after
// st.Current.After, in symbol order.
func (h *HistoryCheck) runPass(ctx context.Context, st *historyCheckState, kind passKind) {
	if st.Current == nil {
		st.Current = &historyPass{Started: h.now().UTC(), Version: kind.version}
		h.logger.Info(kind.name + ": pass started")
	} else {
		h.logger.Info(kind.name+": pass resumed", "after", st.Current.After, "checked", st.Current.Checked)
	}
	p := st.Current
	meta, err := h.store.ListStockMetadataForAlerts(ctx)
	if err != nil {
		h.logger.Warn(kind.name+": listing tickers failed", "error", err)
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
			h.save(kind.doc, st)
			return
		}
		before := *p
		h.refused = false
		switch kind {
		case backfillPass:
			h.deepenTicker(ctx, m.Exchange.String, m.Symbol, p)
		case dividendPass:
			p.Checked++
			h.refreshDividends(ctx, m.Symbol, p)
		default:
			h.checkTicker(ctx, m.Exchange.String, m.Symbol, p)
		}
		if h.refused {
			// The ticker counts for nothing and is done again on resuming.
			*p = before
			h.save(kind.doc, st)
			h.logger.Warn(kind.name+": FMP refused a request; pausing", "until", h.pausedUntil, "after", p.After)
			return
		}
		p.After = m.Symbol
		if n++; n%historyCheckSaveEvery == 0 {
			h.save(kind.doc, st)
		}
	}
	if ctx.Err() != nil {
		h.save(kind.doc, st)
		return
	}
	done := h.now().UTC()
	p.Finished = &done
	st.Last, st.Current = p, nil
	h.save(kind.doc, st)
	h.logger.Info(kind.name+": pass finished", "checked", p.Checked, "agreed", p.Agreed,
		"rewritten", p.Rewritten, "unclear", p.Unclear, "capped", p.Capped, "failed", p.Failed,
		"days_deleted", p.DaysDeleted, "days_kept", p.DaysKept,
		"weeks_rebuilt", p.WeeksRebuilt, "months_rebuilt", p.MonthsRebuilt,
		"weeks_removed", p.WeeksRemoved, "months_removed", p.MonthsRemoved,
		"short", p.Short, "deepened", p.Deepened, "days_added", p.DaysAdded, "empty", p.Empty, "dividends", p.Dividends, "summed", p.Summed)
}

// deepenTicker writes a ticker's whole FMP history and dividend history over
// the stored ones (the backfill).
func (h *HistoryCheck) deepenTicker(ctx context.Context, exchange, ticker string, p *historyPass) {
	p.Checked++
	stored, err := h.store.GetDailyPricesBatch(ctx, db.GetDailyPricesBatchParams{
		Tickers:   []string{ticker},
		SinceDate: pgDate(time.Date(1900, 1, 1, 0, 0, 0, 0, time.UTC)),
	})
	if err != nil {
		h.logger.Warn("price backfill: loading daily bars failed", "ticker", ticker, "error", err)
		p.Failed++
		return
	}
	had := make(map[string]bool, len(stored))
	for _, s := range stored {
		if s.Date.Valid {
			had[s.Date.Time.Format("2006-01-02")] = true
		}
	}
	rows, err := h.fmp.FetchDailyRange(ctx, ticker, historyFrom, "")
	if err != nil {
		h.pauseIfRefused(err)
		h.logger.Warn("price backfill: FMP download failed", "ticker", ticker, "error", err)
		p.Failed++
		return
	}
	now := h.now()
	rows = storableDailyRows(exchange, rows, now)
	if len(rows) == 0 {
		p.Empty++
		return
	}
	if err := writeDailyRows(ctx, h.store, ticker, rows); err != nil {
		h.logger.Warn("price backfill: writing the history failed", "ticker", ticker, "error", err)
		p.Failed++
		return
	}
	res, err := rewriteHistory(ctx, h.store, exchange, ticker, rows, now)
	if err != nil {
		h.logger.Warn("price backfill: rebuilding after the rewrite failed", "ticker", ticker, "error", err)
		p.Failed++
		return
	}
	for _, r := range rows {
		if !had[r.Date] {
			p.DaysAdded++
		}
	}
	p.Deepened++
	p.addRewrite(res)
	h.refreshDividends(ctx, ticker, p)
}

// refreshDividends writes a ticker's whole dividend history over the stored one.
func (h *HistoryCheck) refreshDividends(ctx context.Context, ticker string, p *historyPass) {
	divs, err := h.fmp.FetchDividends(ctx, ticker)
	h.pauseIfRefused(err)
	if err == nil {
		var n, summed int
		if n, summed, err = replaceDividends(ctx, h.store, ticker, divs); err == nil {
			p.Dividends += n
			p.Summed += summed
			return
		}
	}
	h.logger.Warn("price history check: dividends failed", "ticker", ticker, "error", err)
	p.Failed++
}

// addRewrite counts what rewriteHistory did.
func (p *historyPass) addRewrite(res historyRewrite) {
	p.DaysDeleted += res.DaysDeleted
	p.DaysKept += res.DaysKept
	p.WeeksRemoved += res.WeeksRemoved
	p.MonthsRemoved += res.MonthsRemoved
}

// dividendCalendarState is the dividend calendar's app_documents payload.
type dividendCalendarState struct {
	Last   time.Time `json:"last"`
	Rows   int       `json:"rows"`   // dividends FMP listed
	Stored int       `json:"stored"` // of them, listed tickers' (written)
}

// dividendCalendar reads FMP's dividend calendar around today, once every
// dividendCalendarEvery, and stores the listed tickers' dividends.
func (h *HistoryCheck) dividendCalendar(ctx context.Context) {
	var st dividendCalendarState
	if doc, err := h.store.GetAppDocument(ctx, dividendCalendarDoc); err == nil {
		_ = json.Unmarshal(doc.Payload, &st)
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return
	}
	now := h.now().UTC()
	if now.Sub(st.Last) < dividendCalendarEvery {
		return
	}
	meta, err := h.store.ListStockMetadataForAlerts(ctx)
	if err != nil {
		h.logger.Warn("dividend calendar: listing tickers failed", "error", err)
		return
	}
	listed := make(map[string]bool, len(meta))
	for _, m := range meta {
		listed[m.Symbol] = true
	}
	from := now.AddDate(0, 0, -dividendCalendarBack).Format("2006-01-02")
	to := now.AddDate(0, 0, dividendCalendarAhead).Format("2006-01-02")
	rows, err := h.fmp.FetchDividendCalendar(ctx, from, to)
	if err != nil {
		h.pauseIfRefused(err)
		h.logger.Warn("dividend calendar: FMP download failed", "error", err)
		return
	}
	n, err := writeDividendCalendar(ctx, h.store, listed, rows)
	if err != nil {
		h.logger.Warn("dividend calendar: writing failed", "error", err)
		return
	}
	st = dividendCalendarState{Last: now, Rows: len(rows), Stored: n}
	h.save(dividendCalendarDoc, st)
	h.logger.Info("dividend calendar", "rows", len(rows), "stored", n)
}

// startVerdict is what the first stored bars say about a ticker's history.
type startVerdict int

const (
	startAgrees startVerdict = iota
	startDiffers
	startUnclear
	startShort // agrees, but FMP has bars before the first stored one
)

// hasBarsBefore reports whether rows hold a day before first ("2006-01-02").
func hasBarsBefore(rows []DailyRow, first string) bool {
	for _, r := range rows {
		if r.Date < first {
			return true
		}
	}
	return false
}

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
		SinceDate: pgtype.Date{Time: time.Date(1900, 1, 1, 0, 0, 0, 0, time.UTC), Valid: true},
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
	// From a little before the first stored day: FMP bars there mean the history
	// is stored short (the Price Database's manual update writes 750 bars).
	theirs, err := h.fmp.FetchDailyRange(ctx, ticker, end.AddDate(0, 0, -historyCheckBeforeDays).Format("2006-01-02"),
		end.AddDate(0, 0, historyCheckWindowDays).Format("2006-01-02"))
	verdict := startUnclear
	if err != nil {
		h.pauseIfRefused(err)
		h.logger.Warn("price history check: FMP download failed", "ticker", ticker, "error", err)
		p.Failed++
	} else {
		verdict = compareStart(daily, theirs)
		if verdict == startAgrees && hasBarsBefore(storableDailyRows(exchange, theirs, h.now()), first) {
			verdict = startShort
		}
	}
	switch verdict {
	case startAgrees:
		p.Agreed++
	case startShort:
		p.Short++
		if !h.backfill {
			// Deepening is the backfill's job (step 2 of the plan): before it is
			// switched on, a short history is only counted.
			p.Agreed++
			break
		}
		if h.rewrite(ctx, exchange, ticker, p) {
			p.Deepened++
			return
		}
		p.Failed++
	case startUnclear:
		if err == nil {
			p.Unclear++
		}
	case startDiffers:
		if p.Rewritten >= historyCheckMaxRewrites {
			p.Capped++
			break
		}
		if h.rewrite(ctx, exchange, ticker, p) {
			p.Rewritten++
			return // every week and month was rebuilt from the new history
		}
		p.Failed++
	}
	h.checkPeriods(ctx, exchange, ticker, daily, p)
}

// rewrite downloads the ticker's whole history and writes it over the stored
// one, and its dividends (a split changes their amounts too).
func (h *HistoryCheck) rewrite(ctx context.Context, exchange, ticker string, p *historyPass) bool {
	rows, err := h.fmp.FetchDailyRange(ctx, ticker, historyFrom, "")
	if err == nil && len(rows) == 0 {
		err = errors.New("FMP returned no bars")
	}
	if err != nil {
		h.pauseIfRefused(err)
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
	p.addRewrite(res)
	h.refreshDividends(ctx, ticker, p)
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
			if _, removed, err := replaceWeeks(ctx, h.store, exchange, ticker, weeks, now); err != nil {
				h.logger.Warn("price history check: rebuilding weekly bars failed", "ticker", ticker, "error", err)
				p.Failed++
			} else {
				p.WeeksRebuilt++
				p.WeeksRemoved += removed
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
			if _, removed, err := replaceMonths(ctx, h.store, exchange, ticker, months, now); err != nil {
				h.logger.Warn("price history check: rebuilding monthly bars failed", "ticker", ticker, "error", err)
				p.Failed++
			} else {
				p.MonthsRebuilt++
				p.MonthsRemoved += removed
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
