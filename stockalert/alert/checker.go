package alert

import (
	"context"
	"errors"
	"fmt"
	"log"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	db "stockalert/database/generated"
	"stockalert/indicator"
)

// CheckResult holds the outcome of checking a single alert.
type CheckResult struct {
	AlertID    string
	Ticker     string
	Triggered  bool
	Skipped    bool
	SkipReason string
	Error      error
	ExecTimeMs int

	// Readings holds, for a triggered alert, each condition that was evaluated
	// with the values it had on the triggering bar (mixed-timeframe groups in
	// group order). Nil when the alert did not trigger.
	Readings []ConditionReading
}

// Why a check is skipped before any price is read (CheckResult.SkipReason). The audit row carries the same word
// in trigger_reason, so a skipped check is told from one whose prices failed: neither has price_data_pulled.
const (
	SkipDisabled         = "disabled"
	SkipAlreadyTriggered = "already_triggered_today"
	// An hourly alert that may fire again within the day (alerts.repeat_within_day)
	// is held to once a bar: it already fired on the newest bar.
	SkipAlreadyTriggeredBar = "already_triggered_this_bar"
	// Its contract didn't trade in the hour that just closed, so its newest candle is one an earlier run has
	// already checked (the worker's hourly futures runs, WithSkip).
	SkipNoNewBar = "no_new_bar"
)

// CheckStats aggregates results across all alerts in a run.
type CheckStats struct {
	Total     int `json:"total"`
	Triggered int `json:"triggered"`
	Errors    int `json:"errors"`
	Skipped   int `json:"skipped"`
	NoData    int `json:"no_data"`
	Success   int `json:"success"`
}

// DeferredAudit collects the data needed for a single audit row,
// written in bulk after all alerts finish.
type DeferredAudit struct {
	Timestamp           time.Time
	AlertID             string
	Ticker              string
	StockName           string
	Exchange            string
	Timeframe           string
	Action              string
	EvaluationType      string
	PriceDataPulled     bool
	PriceDataSource     string
	ConditionsEvaluated bool
	AlertTriggered      bool
	TriggerReason       string
	ExecutionTimeMs     int
	CacheHit            bool
	ErrorMessage        string
	IsMixedTimeframe    bool
}

// DeferredTrigger records an alert that was triggered and needs its
// last_triggered timestamp updated in the database.
type DeferredTrigger struct {
	AlertID   pgtype.UUID
	Timestamp time.Time
}

// PriceCache is a thread-safe in-memory cache of OHLCV data keyed by
// "TICKER_TIMEFRAME" (e.g. "AAPL_daily").
type PriceCache struct {
	mu   sync.RWMutex
	data map[string]*indicator.OHLCV
}

// NewPriceCache creates an empty price cache.
func NewPriceCache() *PriceCache {
	return &PriceCache{data: make(map[string]*indicator.OHLCV)}
}

// Get returns cached OHLCV data and true, or nil and false.
func (c *PriceCache) Get(ticker, timeframe string) (*indicator.OHLCV, bool) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	d, ok := c.data[cacheKey(ticker, timeframe)]
	return d, ok
}

// Set stores OHLCV data in the cache.
func (c *PriceCache) Set(ticker, timeframe string, data *indicator.OHLCV) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.data[cacheKey(ticker, timeframe)] = data
}

// Delete removes a cache entry. Used to evict stale data before a run re-warms:
// the cache is process-lived, so without eviction a ticker that stops returning
// rows (halted/delisted/late data) would keep a prior run's OHLCV and be
// evaluated against stale prices instead of reported as "no price data".
func (c *PriceCache) Delete(ticker, timeframe string) {
	c.mu.Lock()
	defer c.mu.Unlock()
	delete(c.data, cacheKey(ticker, timeframe))
}

// Len returns the number of entries in the cache.
func (c *PriceCache) Len() int {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return len(c.data)
}

func cacheKey(ticker, timeframe string) string {
	return ticker + "_" + timeframe
}

// Checker orchestrates checking alerts: load alerts from DB, pre-warm
// the price cache, evaluate each alert, and batch-flush audit records
// and last_triggered updates.
type Checker struct {
	queries   *db.Queries
	evaluator *Evaluator
	cache     *PriceCache

	// locFor maps an exchange to its local timezone, used to decide "already
	// triggered today" on the exchange's calendar day rather than the UTC day.
	// Injected via SetExchangeLocationFunc; nil falls back to UTC. The alert
	// package intentionally does not depend on calendar, so callers inject
	// calendar.LocationFor.
	locFor func(string) *time.Location

	// runMu serializes whole CheckAlerts runs. The deferred collections below are
	// per-run state stored on this shared Checker (one instance is reused across
	// the worker's concurrent Asynq handlers), and CheckAlerts truncates them at
	// the start of every run — so without this, two concurrent runs interleave
	// and corrupt each other's audit rows and last_triggered updates (duplicate
	// and missed alerts). Distinct from mu, which guards individual appends and
	// must stay separate to avoid self-deadlock while runMu is held.
	runMu sync.Mutex

	// precheck is the current run's WithPrecheck hook (nil when none). Per-run
	// state like the deferred collections, so it is only touched under runMu.
	precheck func(*db.Alert) error

	// skip is the current run's WithSkip hook, under runMu like precheck.
	skip func(*db.Alert) string

	// Deferred collections — flushed after all alerts complete.
	mu              sync.Mutex
	deferredAudits  []DeferredAudit
	deferredTrigger []DeferredTrigger
	deferredSignals []SignalFire
}

// NewChecker creates a Checker with the given DB queries and indicator registry.
func NewChecker(queries *db.Queries, registry *indicator.Registry) *Checker {
	return &Checker{
		queries:   queries,
		evaluator: NewEvaluator(registry),
		cache:     NewPriceCache(),
	}
}

// SetExchangeLocationFunc injects a resolver mapping an exchange to its local
// timezone. It makes the "already triggered today" guard use the exchange's
// calendar day instead of the UTC day (which otherwise mis-skips or re-fires
// alerts around UTC midnight for non-UTC exchanges, and caps hourly alerts to
// one trigger per UTC day). If never set, the guard falls back to UTC. Callers
// inject calendar.LocationFor.
func (ch *Checker) SetExchangeLocationFunc(f func(string) *time.Location) {
	ch.locFor = f
}

// CheckOption adjusts one CheckAlerts run.
type CheckOption func(*checkOptions)

type checkOptions struct {
	precheck func(*db.Alert) error
	skip     func(*db.Alert) string
}

// WithSkip runs f on each alert that is neither disabled nor already triggered,
// before any price is read. A non-empty answer is the reason the check isn't
// made: the alert counts as skipped, not as failed.
func WithSkip(f func(*db.Alert) string) CheckOption {
	return func(o *checkOptions) { o.skip = f }
}

// WithPrecheck runs f on each alert that is neither disabled nor already
// triggered today, before it is evaluated. A non-nil error becomes the alert's
// result and audit error instead of an evaluation; one that mentions "no price
// data" counts as NoData, like a missing series. The worker uses it to hold
// back alerts whose tickers lack the session's daily bar, so a stale [-1]
// (yesterday's bar) is never evaluated as if it were today's.
func WithPrecheck(f func(*db.Alert) error) CheckOption {
	return func(o *checkOptions) { o.precheck = f }
}

// CheckAlerts evaluates a slice of alerts and returns aggregate stats.
// It pre-warms the price cache, then checks each alert sequentially
// (or concurrently if maxWorkers > 1), then flushes deferred DB writes.
//
// The onTriggered callback is invoked for each triggered alert so the
// caller can route it to Discord. It receives the alert and the formatted
// trigger info. If nil, triggered alerts are only recorded in the audit.
func (ch *Checker) CheckAlerts(
	ctx context.Context,
	alerts []db.Alert,
	timeframe string,
	onTriggered func(alert db.Alert, result CheckResult),
	opts ...CheckOption,
) (CheckStats, error) {
	if len(alerts) == 0 {
		return CheckStats{}, nil
	}

	// Serialize whole runs: the deferred collections are per-run state on a
	// Checker shared across concurrent worker handlers (see runMu).
	ch.runMu.Lock()
	defer ch.runMu.Unlock()

	var o checkOptions
	for _, opt := range opts {
		opt(&o)
	}
	ch.precheck, ch.skip = o.precheck, o.skip
	defer func() { ch.precheck, ch.skip = nil, nil }()

	// Reset deferred collections
	ch.mu.Lock()
	ch.deferredAudits = ch.deferredAudits[:0]
	ch.deferredTrigger = ch.deferredTrigger[:0]
	ch.deferredSignals = ch.deferredSignals[:0]
	ch.mu.Unlock()

	normalizedTF := NormalizeTimeframe(timeframe)

	var stats CheckStats
	stats.Total = len(alerts)

	for i := range alerts {
		result := ch.checkSingleAlert(ctx, &alerts[i], normalizedTF)
		ch.aggregateResult(&stats, result)
		if result.Triggered && onTriggered != nil {
			onTriggered(alerts[i], result)
		}
	}

	// Flush deferred writes
	if err := ch.flushAudits(ctx); err != nil {
		log.Printf("alert/checker: failed to flush audits: %v", err)
	}
	if err := ch.flushSignals(ctx); err != nil {
		log.Printf("alert/checker: failed to record signals: %v", err)
	}
	if err := ch.flushTriggers(ctx); err != nil {
		log.Printf("alert/checker: failed to flush triggers: %v", err)
	}

	return stats, nil
}

// PreWarmCache loads price data from the database into the in-memory cache
// for all unique tickers in the given alerts: one batch query per timeframe
// and start date, rather than N individual queries.
//
// Each ticker is loaded from sinceDate (the caller's usual look-back), or from
// earlier when one of its alerts needs more bars for the value it reads to be
// the one computed from the ticker's first stored bar (AlertNeed, the same
// start): an EMA(200) about 3,000 daily bars, OBV or a Supertrend every bar.
func (ch *Checker) PreWarmCache(ctx context.Context, alerts []db.Alert, timeframe string, sinceDate time.Time) error {
	normalizedTF := NormalizeTimeframe(timeframe)
	now := time.Now().UTC()

	needs := make([]map[string]int, len(alerts))
	for i := range alerts {
		needs[i] = AlertNeed(alerts[i], normalizedTF)
	}

	// Each unique ticker and the earliest start any of its alerts needs.
	since := make(map[string]time.Time)
	var tickers []string
	for i, a := range alerts {
		from := EarliestSince(sinceDate, SinceForBars(now, normalizedTF, needs[i][normalizedTF]))
		for _, t := range alertTickers(a) {
			if t == "" {
				continue
			}
			if cur, ok := since[t]; ok {
				since[t] = EarliestSince(cur, from)
				continue
			}
			since[t] = from
			tickers = append(tickers, t)
		}
	}

	if len(tickers) == 0 {
		return nil
	}

	// Evict any prior-run entries for these tickers at this timeframe before
	// reloading. A ticker that returns no rows this run must fall through to
	// "no price data" rather than evaluate against a stale cached bar. Keyed by
	// (ticker, timeframe), so this is disjoint across the worker's concurrent
	// runs (each handles a distinct exchange+timeframe → distinct keys).
	for _, t := range tickers {
		ch.cache.Delete(t, normalizedTF)
	}

	for _, g := range groupBySince(tickers, since) {
		if err := ch.loadBatch(ctx, normalizedTF, g.tickers, g.since); err != nil {
			return err
		}
	}

	log.Printf("alert/checker: pre-warmed cache with %d entries for %s", ch.cache.Len(), normalizedTF)

	// Second pass: pre-warm secondary timeframes for mixed-timeframe alerts.
	// Build a map of secondary-TF → ticker → the earliest start it needs.
	secondaryByTF := make(map[string]map[string]time.Time)
	addSecondary := func(i int, tf string) {
		if secondaryByTF[tf] == nil {
			secondaryByTF[tf] = make(map[string]time.Time)
		}
		from := EarliestSince(secondaryLookback(tf), SinceForBars(now, tf, needs[i][tf]))
		for _, t := range alertTickers(alerts[i]) {
			if t == "" {
				continue
			}
			if cur, ok := secondaryByTF[tf][t]; ok {
				from = EarliestSince(cur, from)
			}
			secondaryByTF[tf][t] = from
		}
	}
	for i, a := range alerts {
		// Cross-timeframe (Feature A): pre-warm timeframes referenced via a
		// `_<tf>` operand suffix in the conditions.
		for _, tf := range ReferencedTimeframes(a.Conditions, normalizedTF) {
			addSecondary(i, tf)
		}
		if !HasMixedTimeframeGroups(a.MixedTimeframeParams) {
			continue
		}
		params, perr := ParseMixedTimeframeParams(a.MixedTimeframeParams)
		if perr != nil {
			log.Printf("alert/checker: skipping secondary-TF prewarm for alert %s: parse error: %v", uuidStr(a.AlertID), perr)
			continue
		}
		for _, g := range params.TimeframeGroups {
			tfKey := NormalizeTimeframe(g.Timeframe)
			// The group's own timeframe, plus any timeframe referenced by a
			// cross-timeframe operand inside the group's conditions, must be warm.
			groupTFs := append([]string{tfKey}, ReferencedTimeframesFromStrings(g.Conditions, tfKey)...)
			for _, gtf := range groupTFs {
				if gtf == normalizedTF {
					continue // already loaded by primary pass
				}
				addSecondary(i, gtf)
			}
		}
	}

	var secondarySummary []string
	for tf, sinceByTicker := range secondaryByTF {
		var secTickers []string
		for t := range sinceByTicker {
			secTickers = append(secTickers, t)
		}
		sort.Strings(secTickers)
		if len(secTickers) == 0 {
			continue
		}
		for _, t := range secTickers {
			ch.cache.Delete(t, tf)
		}
		var queryErr error
		for _, g := range groupBySince(secTickers, sinceByTicker) {
			if err := ch.loadBatch(ctx, tf, g.tickers, g.since); err != nil {
				queryErr = err
			}
		}
		if queryErr != nil {
			log.Printf("alert/checker: failed secondary prewarm for %s: %v", tf, queryErr)
			continue
		}
		secondarySummary = append(secondarySummary, fmt.Sprintf("%s:%d", tf, len(secTickers)))
	}
	sort.Strings(secondarySummary)

	if len(secondarySummary) > 0 {
		log.Printf("alert/checker: secondary-TF prewarm complete: %s", strings.Join(secondarySummary, ", "))
	}
	ch.attachValuations(ctx, alerts, normalizedTF, secondaryByTF)
	return nil
}

// attachValuations gives the bars this run loaded for each name whose alerts read a valuation the name's inputs
// (valuation.go), from one query for all of them. Names whose alerts read none are left as they are.
func (ch *Checker) attachValuations(ctx context.Context, alerts []db.Alert, primary string, secondaryByTF map[string]map[string]time.Time) {
	keySet := map[string]bool{}
	var tickers []string
	seen := map[string]bool{}
	for _, a := range alerts {
		keys := AlertValuationKeys(a)
		if len(keys) == 0 {
			continue
		}
		for _, k := range keys {
			keySet[k] = true
		}
		// A ratio alert reads each leg's (plan step V4).
		for _, t := range alertTickers(a) {
			if t != "" && !seen[t] {
				seen[t] = true
				tickers = append(tickers, t)
			}
		}
	}
	if len(tickers) == 0 {
		return
	}
	keys := make([]string, 0, len(keySet))
	for k := range keySet {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var sent map[string]*indicator.ValuationSent
	err := errors.New("no price database")
	if ch.queries != nil {
		sent, err = LoadValuations(ctx, ch.queries, tickers, keys)
	}
	if err != nil {
		log.Printf("alert/checker: %v", err)
	}
	attached := 0
	for _, t := range tickers {
		tfs := []string{primary}
		for tf, byTicker := range secondaryByTF {
			if _, ok := byTicker[t]; ok && tf != primary {
				tfs = append(tfs, tf)
			}
		}
		for _, tf := range tfs {
			if d, ok := ch.cache.Get(t, tf); ok && d != nil {
				ch.cache.Set(t, tf, WithValuations(d, sent[t], tf, keys, err))
				attached++
			}
		}
	}
	log.Printf("alert/checker: valuation inputs for %d of %d names (%d bar series)", len(sent), len(tickers), attached)
}

// sinceGroup is tickers loaded from one start date.
type sinceGroup struct {
	since   time.Time
	tickers []string
}

// groupBySince puts tickers with the same start day in one group, earliest first.
func groupBySince(tickers []string, since map[string]time.Time) []sinceGroup {
	byDay := map[string]*sinceGroup{}
	var days []string
	for _, t := range tickers {
		s := since[t]
		day := s.Format("2006-01-02T15")
		g := byDay[day]
		if g == nil {
			g = &sinceGroup{since: s}
			byDay[day] = g
			days = append(days, day)
		}
		if s.Before(g.since) {
			g.since = s
		}
		g.tickers = append(g.tickers, t)
	}
	sort.Strings(days)
	out := make([]sinceGroup, 0, len(days))
	for _, d := range days {
		out = append(out, *byDay[d])
	}
	return out
}

// loadBatch loads the tickers' bars of one timeframe from since into the cache.
func (ch *Checker) loadBatch(ctx context.Context, tf string, tickers []string, since time.Time) error {
	switch tf {
	case "daily":
		rows, err := ch.queries.GetDailyPricesBatch(ctx, db.GetDailyPricesBatchParams{
			Tickers:   tickers,
			SinceDate: pgtype.Date{Time: since, Valid: true},
		})
		if err != nil {
			return fmt.Errorf("batch load daily prices: %w", err)
		}
		ch.cacheDailyRows(rows, tf)
	case "hourly":
		rows, err := ch.queries.GetHourlyPricesBatch(ctx, db.GetHourlyPricesBatchParams{
			Tickers: tickers,
			SinceTs: pgtype.Timestamptz{Time: since, Valid: true},
		})
		if err != nil {
			return fmt.Errorf("batch load hourly prices: %w", err)
		}
		ch.cacheHourlyRows(rows, tf)
	case "weekly":
		rows, err := ch.queries.GetWeeklyPricesBatch(ctx, db.GetWeeklyPricesBatchParams{
			Tickers:   tickers,
			SinceDate: pgtype.Date{Time: since, Valid: true},
		})
		if err != nil {
			return fmt.Errorf("batch load weekly prices: %w", err)
		}
		ch.cacheWeeklyRows(rows, tf)
	case "monthly":
		rows, err := ch.queries.GetMonthlyPricesBatch(ctx, db.GetMonthlyPricesBatchParams{
			Tickers:   tickers,
			SinceDate: pgtype.Date{Time: since, Valid: true},
		})
		if err != nil {
			return fmt.Errorf("batch load monthly prices: %w", err)
		}
		ch.cacheMonthlyRows(rows, tf)
	}
	return nil
}

// Cache returns the underlying PriceCache for external population (e.g., FMP fallback).
func (ch *Checker) Cache() *PriceCache {
	return ch.cache
}

// secondaryLookback returns an appropriate sinceDate for secondary-timeframe pre-warming.
// The caller's sinceDate is sized for the primary timeframe only; weekly needs years of
// history, hourly needs weeks. This keeps the policy in one place.
func secondaryLookback(tf string) time.Time {
	now := time.Now().UTC()
	switch tf {
	case "weekly":
		return now.AddDate(-5, 0, 0) // ~5 years for sma(200) on weekly
	case "monthly":
		return now.AddDate(-30, 0, 0) // ~30 years; whatever monthly history exists
	case "hourly":
		return now.AddDate(0, 0, -90) // ~390 bars; matches the hourly alert + scanner lookback
	default: // "daily"
		return now.AddDate(0, 0, -750) // matches FMP max
	}
}

// checkSingleAlert evaluates one alert against cached price data.
func (ch *Checker) checkSingleAlert(ctx context.Context, alert *db.Alert, normalizedTF string) CheckResult {
	start := time.Now()

	ticker := alertPrimaryTicker(alert)
	result := CheckResult{
		AlertID: uuidStr(alert.AlertID),
		Ticker:  ticker,
	}

	audit := DeferredAudit{
		Timestamp:      time.Now().UTC(),
		AlertID:        result.AlertID,
		Ticker:         ticker,
		StockName:      textStr(alert.StockName),
		Exchange:       textStr(alert.Exchange),
		Timeframe:      textStr(alert.Timeframe),
		Action:         textStr(alert.Action),
		EvaluationType: normalizedTF,
	}

	defer func() {
		audit.ExecutionTimeMs = int(time.Since(start).Milliseconds())
		result.ExecTimeMs = audit.ExecutionTimeMs
		ch.mu.Lock()
		ch.deferredAudits = append(ch.deferredAudits, audit)
		ch.mu.Unlock()
	}()

	// Check if disabled
	if textStr(alert.Action) == "off" {
		result.Skipped = true
		result.SkipReason = SkipDisabled
		audit.TriggerReason = SkipDisabled
		return result
	}

	// An alert fires at most once a day (on the exchange's local calendar day).
	// An hourly alert that asked to fire again within the day (repeat_within_day)
	// is held to once a bar instead; the setting is read on hourly runs only,
	// since a daily, weekly or monthly run has one bar a day at most.
	if alert.RepeatWithinDay && normalizedTF == "hourly" {
		if clock, ok := ch.seriesForAlert(alert, normalizedTF); ok && firedOnNewestBar(alert.LastTriggered, clock) {
			result.Skipped = true
			result.SkipReason = SkipAlreadyTriggeredBar
			audit.TriggerReason = SkipAlreadyTriggeredBar
			return result
		}
	} else if ch.shouldSkipAlreadyTriggered(alert.LastTriggered, textStr(alert.Exchange)) {
		result.Skipped = true
		result.SkipReason = SkipAlreadyTriggered
		audit.TriggerReason = SkipAlreadyTriggered
		return result
	}

	if ch.skip != nil {
		if reason := ch.skip(alert); reason != "" {
			result.Skipped = true
			result.SkipReason = reason
			audit.TriggerReason = reason
			return result
		}
	}

	if ch.precheck != nil {
		if err := ch.precheck(alert); err != nil {
			audit.ErrorMessage = err.Error()
			result.Error = err
			return result
		}
	}

	var (
		triggered bool
		diags     []string
		err       error

		// view holds every series this alert is evaluated against (normalized
		// timeframe → OHLCV) and evalView evaluates the alert on such a view.
		// Each path below sets both, so alert-once mode can re-run the exact
		// same evaluation as of the previous bar (see previousBarView).
		// readView reads the same conditions' values on a view for the embed.
		view     map[string]*indicator.OHLCV
		evalView func(map[string]*indicator.OHLCV) (bool, []string, error)
		readView func(map[string]*indicator.OHLCV) []ConditionReading
	)

	if HasMixedTimeframeGroups(alert.MixedTimeframeParams) {
		audit.IsMixedTimeframe = true

		params, perr := ParseMixedTimeframeParams(alert.MixedTimeframeParams)
		if perr != nil {
			audit.ErrorMessage = fmt.Sprintf("parse mixed_timeframe_params: %v", perr)
			result.Error = perr
			return result
		}

		// seriesForAlert synthesizes the ratio series per timeframe for ratio
		// alerts (both legs' timeframes are pre-warmed via alertTickers), or the
		// primary ticker's bars otherwise. Ratio alerts used to be rejected here;
		// they now evaluate the actual ratio like the single-timeframe path.
		dataMap := make(map[string]*indicator.OHLCV, len(params.TimeframeGroups))
		for _, g := range params.TimeframeGroups {
			tfKey := NormalizeTimeframe(g.Timeframe)
			if _, already := dataMap[tfKey]; !already {
				d, ok := ch.seriesForAlert(alert, tfKey)
				if !ok {
					audit.ErrorMessage = fmt.Sprintf("no price data for %s (%s)", ticker, tfKey)
					result.Error = fmt.Errorf("no price data for %s (%s)", ticker, tfKey)
					return result
				}
				dataMap[tfKey] = d
			}
			// Include timeframes referenced by cross-timeframe operands inside this
			// group so they resolve during mixed evaluation. Missing referenced data
			// is non-fatal (the operand evaluates to NaN → false).
			for _, rtf := range ReferencedTimeframesFromStrings(g.Conditions, tfKey) {
				if _, already := dataMap[rtf]; already {
					continue
				}
				if d, ok := ch.seriesForAlert(alert, rtf); ok {
					dataMap[rtf] = d
				}
			}
		}

		audit.PriceDataPulled = true
		audit.PriceDataSource = "cache"
		audit.CacheHit = true

		view = dataMap
		evalView = func(v map[string]*indicator.OHLCV) (bool, []string, error) {
			return ch.evaluator.EvaluateAlertMixedDiag(v, params, ticker)
		}
		readView = func(v map[string]*indicator.OHLCV) []ConditionReading {
			var out []ConditionReading
			for _, g := range params.TimeframeGroups {
				out = append(out, ch.evaluator.ReadConditions(
					v[NormalizeTimeframe(g.Timeframe)], g.Conditions, g.Timeframe, ticker, v)...)
			}
			return out
		}
	} else {
		// For a ratio alert this synthesizes the ticker1/ticker2 ratio series;
		// otherwise it's the primary ticker's cached bars.
		data, ok := ch.seriesForAlert(alert, normalizedTF)
		if !ok {
			audit.ErrorMessage = "no price data available"
			result.Error = fmt.Errorf("no price data for %s (%s)", ticker, normalizedTF)
			return result
		}

		audit.PriceDataPulled = true
		audit.PriceDataSource = "cache"
		audit.CacheHit = true

		combinationLogic := textStr(alert.CombinationLogic)
		view = map[string]*indicator.OHLCV{normalizedTF: data}
		// Cross-timeframe conditions (e.g. `Close[-1] > sma(50)_weekly[-1]`) need
		// the referenced timeframes' data too. Only alerts that use a `_<tf>`
		// suffix take this path; everything else evaluates exactly as before.
		refTFs := ReferencedTimeframes(alert.Conditions, normalizedTF)
		if len(refTFs) > 0 {
			for _, tf := range refTFs {
				if d, ok := ch.seriesForAlert(alert, tf); ok {
					view[tf] = d
				}
			}
			evalView = func(v map[string]*indicator.OHLCV) (bool, []string, error) {
				return ch.evaluator.EvaluateAlertDiagCrossTF(
					v[normalizedTF], alert.Conditions, combinationLogic, ticker, v)
			}
		} else {
			evalView = func(v map[string]*indicator.OHLCV) (bool, []string, error) {
				return ch.evaluator.EvaluateAlertDiag(
					v[normalizedTF], alert.Conditions, combinationLogic, ticker)
			}
		}
		readView = func(v map[string]*indicator.OHLCV) []ConditionReading {
			conds, cerr := ExtractConditions(alert.Conditions)
			if cerr != nil {
				return nil
			}
			return ch.evaluator.ReadConditions(v[normalizedTF], conds, "", ticker, v)
		}
	}

	triggered, diags, err = evalView(view)

	audit.ConditionsEvaluated = true

	if err != nil {
		audit.ErrorMessage = err.Error()
		result.Error = err
		return result
	}

	// A valuation it can't read on the newest bar (not a workbook name, a key viz doesn't send, not sent lately):
	// no data, not a false. One that fired anyway (another condition under OR) fires, the reason in its audit.
	if !triggered {
		if reason := ValuationNoData(diags); reason != "" {
			name := ticker
			if alert.IsRatio.Bool && alert.IsRatio.Valid {
				name = textStr(alert.Ticker1) + "/" + textStr(alert.Ticker2)
			}
			audit.ErrorMessage = fmt.Sprintf("%v for %s: %s", ErrNoValuationData, name, reason)
			result.Error = fmt.Errorf("%w for %s: %s", ErrNoValuationData, name, reason)
			return result
		}
	}

	// Record any per-condition evaluation problems (typo'd indicator, parse
	// error, recovered panic) for diagnostics. These do NOT change whether the
	// alert fired (a failed condition already evaluated to false and combined
	// normally) or count as a hard error — they just make otherwise-silent
	// broken conditions visible in the audit trail.
	if len(diags) > 0 {
		audit.ErrorMessage = strings.Join(diags, "; ")
	}

	// Alert-once mode: a setup that already held on the previous bar of the
	// run timeframe was announced then (or deliberately skipped), so only the
	// bar where it first becomes true fires. If the previous-bar view can't be
	// formed or errors, fall through and fire: a suppression bug must never
	// swallow an alert.
	if triggered && alert.TriggerOnChange {
		if prev, ok := previousBarView(view, normalizedTF); ok {
			if wasTrue, _, perr := evalView(prev); perr == nil && wasTrue {
				triggered = false
				audit.TriggerReason = "conditions_still_met"
			}
		}
	}

	audit.AlertTriggered = triggered
	result.Triggered = triggered

	if triggered {
		audit.TriggerReason = "conditions_met"
		// Only triggered alerts pay for this second pass: the values are just
		// for the Discord embed.
		result.Readings = readView(view)
		ch.recordSignals(alert, view, normalizedTF, audit.Timestamp)
		now := time.Now().UTC()
		ch.mu.Lock()
		ch.deferredTrigger = append(ch.deferredTrigger, DeferredTrigger{
			AlertID:   alert.AlertID,
			Timestamp: now,
		})
		ch.mu.Unlock()
	}

	return result
}

// aggregateResult updates stats from a single check result.
func (ch *Checker) aggregateResult(stats *CheckStats, r CheckResult) {
	if r.Skipped {
		stats.Skipped++
		return
	}
	if r.Error != nil {
		if strings.Contains(r.Error.Error(), "no price data") || errors.Is(r.Error, ErrNoValuationData) {
			stats.NoData++
		} else {
			stats.Errors++
		}
		return
	}
	if r.Triggered {
		stats.Triggered++
	}
	stats.Success++
}

// flushAudits bulk-inserts all deferred audit records using the COPY protocol.
func (ch *Checker) flushAudits(ctx context.Context) error {
	ch.mu.Lock()
	audits := make([]DeferredAudit, len(ch.deferredAudits))
	copy(audits, ch.deferredAudits)
	ch.mu.Unlock()

	if len(audits) == 0 {
		return nil
	}

	params := make([]db.CopyAlertAuditsParams, 0, len(audits))
	for _, a := range audits {
		params = append(params, db.CopyAlertAuditsParams{
			Timestamp:           pgtype.Timestamptz{Time: a.Timestamp, Valid: true},
			AlertID:             a.AlertID,
			Ticker:              a.Ticker,
			StockName:           pgtype.Text{String: a.StockName, Valid: a.StockName != ""},
			Exchange:            pgtype.Text{String: a.Exchange, Valid: a.Exchange != ""},
			Timeframe:           pgtype.Text{String: a.Timeframe, Valid: a.Timeframe != ""},
			Action:              pgtype.Text{String: a.Action, Valid: a.Action != ""},
			EvaluationType:      a.EvaluationType,
			PriceDataPulled:     pgtype.Bool{Bool: a.PriceDataPulled, Valid: true},
			PriceDataSource:     pgtype.Text{String: a.PriceDataSource, Valid: a.PriceDataSource != ""},
			ConditionsEvaluated: pgtype.Bool{Bool: a.ConditionsEvaluated, Valid: true},
			AlertTriggered:      pgtype.Bool{Bool: a.AlertTriggered, Valid: true},
			TriggerReason:       pgtype.Text{String: a.TriggerReason, Valid: a.TriggerReason != ""},
			ExecutionTimeMs:     pgtype.Int4{Int32: int32(a.ExecutionTimeMs), Valid: true},
			CacheHit:            pgtype.Bool{Bool: a.CacheHit, Valid: true},
			ErrorMessage:        pgtype.Text{String: a.ErrorMessage, Valid: a.ErrorMessage != ""},
			IsMixedTimeframe:    a.IsMixedTimeframe,
		})
	}

	n, err := ch.queries.CopyAlertAudits(ctx, params)
	if err != nil {
		return fmt.Errorf("copy alert audits (%d rows): %w", len(params), err)
	}
	log.Printf("alert/checker: flushed %d audit records", n)
	return nil
}

// flushTriggers updates last_triggered for all triggered alerts.
func (ch *Checker) flushTriggers(ctx context.Context) error {
	ch.mu.Lock()
	triggers := make([]DeferredTrigger, len(ch.deferredTrigger))
	copy(triggers, ch.deferredTrigger)
	ch.mu.Unlock()

	if len(triggers) == 0 {
		return nil
	}

	for _, t := range triggers {
		err := ch.queries.BulkUpdateLastTriggered(ctx, db.BulkUpdateLastTriggeredParams{
			AlertID:       t.AlertID,
			LastTriggered: pgtype.Timestamptz{Time: t.Timestamp, Valid: true},
		})
		if err != nil {
			log.Printf("alert/checker: failed to update last_triggered for %s: %v", uuidStr(t.AlertID), err)
		}
	}

	log.Printf("alert/checker: updated last_triggered for %d alerts", len(triggers))
	return nil
}

// --- Cache population helpers ---

// formatBarDate renders a bar's timestamp in a uniform, lexicographically
// chronological form so cross-timeframe alignment can compare dates across
// timeframes (see expr.alignSeries).
func formatBarDate(t time.Time, valid bool) string {
	if !valid {
		return ""
	}
	return t.UTC().Format("2006-01-02 15:04:05")
}

func (ch *Checker) cacheDailyRows(rows []db.GetDailyPricesBatchRow, tf string) {
	grouped := make(map[string][]db.GetDailyPricesBatchRow)
	for _, r := range rows {
		grouped[r.Ticker] = append(grouped[r.Ticker], r)
	}
	for ticker, rowGroup := range grouped {
		ohlcv := &indicator.OHLCV{
			Open:   make([]float64, len(rowGroup)),
			High:   make([]float64, len(rowGroup)),
			Low:    make([]float64, len(rowGroup)),
			Close:  make([]float64, len(rowGroup)),
			Volume: make([]float64, len(rowGroup)),
			Dates:  make([]string, len(rowGroup)),
		}
		for i, r := range rowGroup {
			ohlcv.Open[i] = r.Open.Float64
			ohlcv.High[i] = r.High.Float64
			ohlcv.Low[i] = r.Low.Float64
			ohlcv.Close[i] = r.Close
			ohlcv.Volume[i] = float64(r.Volume.Int64)
			ohlcv.Dates[i] = formatBarDate(r.Date.Time, r.Date.Valid)
		}
		ch.cache.Set(ticker, tf, ohlcv)
	}
}

func (ch *Checker) cacheHourlyRows(rows []db.GetHourlyPricesBatchRow, tf string) {
	grouped := make(map[string][]db.GetHourlyPricesBatchRow)
	for _, r := range rows {
		grouped[r.Ticker] = append(grouped[r.Ticker], r)
	}
	for ticker, rowGroup := range grouped {
		ohlcv := &indicator.OHLCV{
			Open:   make([]float64, len(rowGroup)),
			High:   make([]float64, len(rowGroup)),
			Low:    make([]float64, len(rowGroup)),
			Close:  make([]float64, len(rowGroup)),
			Volume: make([]float64, len(rowGroup)),
			Dates:  make([]string, len(rowGroup)),
		}
		for i, r := range rowGroup {
			ohlcv.Open[i] = r.Open.Float64
			ohlcv.High[i] = r.High.Float64
			ohlcv.Low[i] = r.Low.Float64
			ohlcv.Close[i] = r.Close
			ohlcv.Volume[i] = float64(r.Volume.Int64)
			ohlcv.Dates[i] = formatBarDate(r.Datetime.Time, r.Datetime.Valid)
		}
		ch.cache.Set(ticker, tf, ohlcv)
	}
}

func (ch *Checker) cacheWeeklyRows(rows []db.GetWeeklyPricesBatchRow, tf string) {
	grouped := make(map[string][]db.GetWeeklyPricesBatchRow)
	for _, r := range rows {
		grouped[r.Ticker] = append(grouped[r.Ticker], r)
	}
	for ticker, rowGroup := range grouped {
		ohlcv := &indicator.OHLCV{
			Open:   make([]float64, len(rowGroup)),
			High:   make([]float64, len(rowGroup)),
			Low:    make([]float64, len(rowGroup)),
			Close:  make([]float64, len(rowGroup)),
			Volume: make([]float64, len(rowGroup)),
			Dates:  make([]string, len(rowGroup)),
		}
		for i, r := range rowGroup {
			ohlcv.Open[i] = r.Open.Float64
			ohlcv.High[i] = r.High.Float64
			ohlcv.Low[i] = r.Low.Float64
			ohlcv.Close[i] = r.Close
			ohlcv.Volume[i] = float64(r.Volume.Int64)
			ohlcv.Dates[i] = formatBarDate(r.WeekEnding.Time, r.WeekEnding.Valid)
		}
		ch.cache.Set(ticker, tf, ohlcv)
	}
}

func (ch *Checker) cacheMonthlyRows(rows []db.GetMonthlyPricesBatchRow, tf string) {
	grouped := make(map[string][]db.GetMonthlyPricesBatchRow)
	for _, r := range rows {
		grouped[r.Ticker] = append(grouped[r.Ticker], r)
	}
	for ticker, rowGroup := range grouped {
		ohlcv := &indicator.OHLCV{
			Open:   make([]float64, len(rowGroup)),
			High:   make([]float64, len(rowGroup)),
			Low:    make([]float64, len(rowGroup)),
			Close:  make([]float64, len(rowGroup)),
			Volume: make([]float64, len(rowGroup)),
			Dates:  make([]string, len(rowGroup)),
		}
		for i, r := range rowGroup {
			ohlcv.Open[i] = r.Open.Float64
			ohlcv.High[i] = r.High.Float64
			ohlcv.Low[i] = r.Low.Float64
			ohlcv.Close[i] = r.Close
			ohlcv.Volume[i] = float64(r.Volume.Int64)
			ohlcv.Dates[i] = formatBarDate(r.MonthEnding.Time, r.MonthEnding.Valid)
		}
		ch.cache.Set(ticker, tf, ohlcv)
	}
}

// --- Alert field helpers ---

// alertPrimaryTicker returns the main ticker for an alert.
// For ratio alerts it returns ticker1.
func alertPrimaryTicker(a *db.Alert) string {
	if a.IsRatio.Bool && a.IsRatio.Valid {
		return textStr(a.Ticker1)
	}
	return textStr(a.Ticker)
}

// alertTickers returns all tickers referenced by an alert.
func alertTickers(a db.Alert) []string {
	return ReadTickers(a.IsRatio.Bool && a.IsRatio.Valid, textStr(a.Ticker), textStr(a.Ticker1), textStr(a.Ticker2))
}

// seriesForAlert returns the OHLCV series to evaluate an alert against at the
// given timeframe. For a plain alert that is the primary ticker's cached bars.
// For a ratio alert it synthesizes ticker1/ticker2 into a ratio series via
// indicator.RatioOHLCV (both legs are pre-warmed into the cache by alertTickers),
// so ratio alerts evaluate against the actual ratio rather than ticker1 alone.
// Returns false when the needed data is missing (or, for ratios, the two legs
// share no common dates).
func (ch *Checker) seriesForAlert(a *db.Alert, tf string) (*indicator.OHLCV, bool) {
	if a.IsRatio.Bool && a.IsRatio.Valid {
		t1, t2 := textStr(a.Ticker1), textStr(a.Ticker2)
		d1, ok1 := ch.cache.Get(t1, tf)
		d2, ok2 := ch.cache.Get(t2, tf)
		if !ok1 || !ok2 || d1 == nil || d2 == nil || d1.Len() == 0 || d2.Len() == 0 {
			return nil, false
		}
		ratio := indicator.RatioOHLCV(d1, d2)
		if ratio.Len() == 0 {
			return nil, false
		}
		return ratio, true
	}
	d, ok := ch.cache.Get(alertPrimaryTicker(a), tf)
	if !ok || d == nil || d.Len() == 0 {
		return nil, false
	}
	return d, true
}

// shouldSkipAlreadyTriggered returns true if the alert was already triggered
// today, comparing calendar days in the exchange's local timezone (falling back
// to UTC when no location resolver is injected). Truncating to a 24h boundary in
// UTC would compare absolute-time windows, not local calendar days, so this uses
// year+year-day in the resolved location.
func (ch *Checker) shouldSkipAlreadyTriggered(lastTriggered pgtype.Timestamptz, exchange string) bool {
	if !lastTriggered.Valid {
		return false
	}
	loc := time.UTC
	if ch.locFor != nil {
		if l := ch.locFor(exchange); l != nil {
			loc = l
		}
	}
	now := time.Now().In(loc)
	last := lastTriggered.Time.In(loc)
	return now.Year() == last.Year() && now.YearDay() == last.YearDay()
}

// barDateLayout is how the cache dates a bar (formatBarDate): its open, in UTC.
const barDateLayout = "2006-01-02 15:04:05"

// firedOnNewestBar reports whether the alert last fired at or after the close
// of the newest bar of clock, that is, on this bar. It is the once-a-bar rule
// of an alert that may fire again within the day: without the once-a-day cap
// nothing else stops a second run on the same candle (a manual run, a late
// run) from sending the same alert twice.
//
// A fire on the bar before lands about ten minutes after that bar closed,
// which is ten minutes into the newest bar and well before its close, so it
// never reads as a fire on the newest one. The close is the bar's open plus
// the bar length (barLength). A session's last candle can be shorter than
// that (NYSE's 15:30 candle is 30 minutes), which puts its close later than
// it was: a second run on that candle is then not caught, and a real fire is
// still never skipped. Undated or unparseable bars are never skipped either.
func firedOnNewestBar(lastTriggered pgtype.Timestamptz, clock *indicator.OHLCV) bool {
	if !lastTriggered.Valid || clock == nil {
		return false
	}
	n := clock.Len()
	if n == 0 || len(clock.Dates) != n {
		return false
	}
	open, err := time.Parse(barDateLayout, clock.Dates[n-1])
	if err != nil {
		return false
	}
	return !lastTriggered.Time.Before(open.Add(barLength(clock.Dates)))
}

// barLength is the bar length the newest bars' opens show: the smallest gap of
// at least 15 minutes between consecutive opens among the newest six, as
// calendar.CandleDuration measures it (lunch and overnight gaps are longer
// than a candle, so they never win). One hour when no gap qualifies.
func barLength(dates []string) time.Duration {
	const lookback, minGap = 6, 15 * time.Minute
	from := len(dates) - lookback
	if from < 0 {
		from = 0
	}
	length := time.Duration(0)
	var prev time.Time
	for i, d := range dates[from:] {
		t, err := time.Parse(barDateLayout, d)
		if err != nil {
			return time.Hour
		}
		if i > 0 {
			if gap := t.Sub(prev); gap >= minGap && (length == 0 || gap < length) {
				length = gap
			}
		}
		prev = t
	}
	if length == 0 {
		return time.Hour
	}
	return length
}

// textStr extracts the string from a pgtype.Text, returning "" if not valid.
func textStr(t pgtype.Text) string {
	if t.Valid {
		return t.String
	}
	return ""
}

// uuidStr formats a pgtype.UUID as a hex string.
func uuidStr(u pgtype.UUID) string {
	if !u.Valid {
		return ""
	}
	b := u.Bytes
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}
