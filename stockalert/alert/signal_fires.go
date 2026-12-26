package alert

import (
	"context"
	"log"
	"math"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	db "stockalert/database/generated"
	"stockalert/expr"
	"stockalert/indicator"
)

// SignalFire is one signal of one trigger: a row of signal_fires.
type SignalFire struct {
	FiredAt   time.Time
	AlertID   string
	Ticker    string
	Ticker2   string // a pair's second leg
	Timeframe string
	Condition string
	Reading   float64 // NaN when the condition doesn't measure one number
	Held      bool    // already true on the bar before
}

// SignalTickers is what an alert's signals are about: a stock, or a pair's two legs.
func SignalTickers(a *db.Alert) (ticker, ticker2 string) {
	if a.IsRatio.Bool && a.IsRatio.Valid {
		return textStr(a.Ticker1), textStr(a.Ticker2)
	}
	return alertPrimaryTicker(a), ""
}

// AlertID is the alert's id as alert_audits and signal_fires write it.
func AlertID(a *db.Alert) string { return uuidStr(a.AlertID) }

// FiredSignals says which of a triggered alert's signals were true on view, and
// whether each already was on the bar before. view holds every timeframe the
// alert reads, as of the bar that fired it.
//
// A trigger always comes back with at least one signal, so signals add up to
// triggers: when none of its sides can be told apart (a price that crossed a
// line and closed unchanged), it is the alert's condition as written.
func (e *Evaluator) FiredSignals(a *db.Alert, view map[string]*indicator.OHLCV, runTF string) []SignalFire {
	signals, err := AlertSignals(a)
	if err != nil || len(signals) == 0 {
		return nil
	}
	prev, hasPrev := previousBarView(view, runTF)
	base := SignalFire{AlertID: AlertID(a), Reading: math.NaN()}
	base.Ticker, base.Ticker2 = SignalTickers(a)

	if signals[0].Mixed {
		f := base
		f.Timeframe, f.Condition = signals[0].Timeframe, signals[0].Condition
		if params, err := ParseMixedTimeframeParams(a.MixedTimeframeParams); err == nil && params != nil && hasPrev {
			f.Held, _, _ = e.EvaluateAlertMixedDiag(prev, params, base.Ticker)
		}
		return []SignalFire{f}
	}

	holdsOn := func(v map[string]*indicator.OHLCV, condition string) (bool, float64) {
		data := v[runTF]
		if data == nil || data.Len() == 0 {
			return false, math.NaN()
		}
		ctx := map[string]interface{}{"ticker": base.Ticker, expr.CrossTimeframeDataKey: v}
		met, values, err := e.exprEval.ExplainCondition(data, condition, ctx)
		if err != nil {
			return false, math.NaN()
		}
		return met, reading(condition, values)
	}
	var out []SignalFire
	add := func(condition string, value float64) {
		f := base
		f.Timeframe, f.Condition, f.Reading = runTF, condition, value
		if hasPrev {
			f.Held, _ = holdsOn(prev, condition)
		}
		out = append(out, f)
	}
	for _, s := range signals {
		if met, value := holdsOn(view, s.Condition); met {
			add(s.Condition, value)
		}
	}
	if len(out) == 0 {
		conds, err := ExtractConditions(a.Conditions)
		if err != nil || len(conds) == 0 {
			return nil
		}
		for i := range conds {
			conds[i] = tidyCondition(conds[i])
		}
		add(joinConditions(conds, textStr(a.CombinationLogic)), math.NaN())
		if len(conds) == 1 {
			out[0].Condition = conds[0]
		}
	}
	return out
}

// reading is the number a condition measured, when it measured just one: the
// 28.2 of "rsi(14)[-1] < 30". A code (harsi_flip's 2) isn't a measurement.
func reading(condition string, values []expr.ComparisonValues) float64 {
	if len(values) != 1 || !values[0].RightLiteral || values[0].LeftLiteral {
		return math.NaN()
	}
	if comp, err := expr.ParseCondition(condition); err == nil {
		if _, coded := sideRules[comp.Left.Indicator]; coded || eventReads[comp.Left.Indicator] != "" {
			return math.NaN()
		}
	}
	return values[0].Left
}

// recordSignals queues what a trigger was made of for flushSignals. A bug here
// must never cost an alert, so it recovers from anything.
func (ch *Checker) recordSignals(a *db.Alert, view map[string]*indicator.OHLCV, runTF string, firedAt time.Time) {
	defer func() {
		if r := recover(); r != nil {
			log.Printf("alert/checker: recording signals for alert %s: %v", uuidStr(a.AlertID), r)
		}
	}()
	fires := ch.evaluator.FiredSignals(a, view, runTF)
	if len(fires) == 0 {
		log.Printf("alert/checker: no signal to record for alert %s", uuidStr(a.AlertID))
		return
	}
	for i := range fires {
		fires[i].FiredAt = firedAt
	}
	ch.mu.Lock()
	ch.deferredSignals = append(ch.deferredSignals, fires...)
	ch.mu.Unlock()
}

// flushSignals writes the queued signals.
func (ch *Checker) flushSignals(ctx context.Context) error {
	ch.mu.Lock()
	fires := append([]SignalFire(nil), ch.deferredSignals...)
	ch.mu.Unlock()
	_, err := InsertSignalFires(ctx, ch.queries, fires, "live")
	return err
}

// InsertSignalFires writes fires, a thousand at a time, and says how many were new.
func InsertSignalFires(ctx context.Context, q *db.Queries, fires []SignalFire, source string) (int64, error) {
	const batch = 1000
	var written int64
	for len(fires) > 0 {
		n := min(batch, len(fires))
		p := db.InsertSignalFiresParams{Source: source}
		for _, f := range fires[:n] {
			p.FiredAts = append(p.FiredAts, pgtype.Timestamptz{Time: f.FiredAt, Valid: true})
			p.AlertIds = append(p.AlertIds, f.AlertID)
			p.Tickers = append(p.Tickers, f.Ticker)
			p.Ticker2s = append(p.Ticker2s, f.Ticker2)
			p.Timeframes = append(p.Timeframes, f.Timeframe)
			p.Conditions = append(p.Conditions, f.Condition)
			p.Readings = append(p.Readings, f.Reading)
			p.Helds = append(p.Helds, f.Held)
		}
		rows, err := q.InsertSignalFires(ctx, p)
		if err != nil {
			return written, err
		}
		written += rows
		fires = fires[n:]
	}
	return written, nil
}
