package alert

import (
	"time"

	db "stockalert/database/generated"
	"stockalert/expr"
)

// The same start (reit-viz/docs/one-price-source-plan.md §3.3): what an alert reads is the value computed from its
// name's first stored bar, the number Charts draws. Loaders ask expr.RequiredBars how many bars that takes, per
// timeframe, and load at least that many (never fewer than their usual look-back).

// ConditionsNeed is how many bars before the last each timeframe a set of conditions reads must hold, when they are
// read on the last span+1 bars of the primary timeframe: plain conditions on primary, and each mixed-timeframe
// group on its own timeframe over the bars those primary bars span. expr.AllBars = every stored bar.
func ConditionsNeed(conditions []string, mixed *MixedTimeframeParams, primary string, span int) map[string]int {
	primary = NormalizeTimeframe(primary)
	need := expr.RequiredBars(conditions, primary, span)
	if mixed != nil {
		for _, g := range mixed.TimeframeGroups {
			tf := NormalizeTimeframe(g.Timeframe)
			mergeNeed(need, expr.RequiredBars(g.Conditions, tf, expr.ReadOn(tf, primary, span)))
		}
	}
	return need
}

// AlertNeed is ConditionsNeed for one alert checked on its timeframe: the bar it fires on, and the one before, which
// alert-once mode reads too. An alert whose conditions can't be read needs only its primary's usual bars: it
// can't be evaluated either.
func AlertNeed(a db.Alert, primary string) map[string]int {
	conds, err := ExtractConditions(a.Conditions)
	if err != nil {
		conds = nil
	}
	var mixed *MixedTimeframeParams
	if HasMixedTimeframeGroups(a.MixedTimeframeParams) {
		if p, err := ParseMixedTimeframeParams(a.MixedTimeframeParams); err == nil {
			mixed = p
		}
	}
	return ConditionsNeed(conds, mixed, primary, 1)
}

func mergeNeed(into, from map[string]int) {
	for tf, b := range from {
		if b > into[tf] {
			into[tf] = b
		}
	}
}

// HistoryFloor is a start date before any stored bar (the database keeps none before 2003): a load from it holds
// every bar.
var HistoryFloor = time.Date(1900, 1, 1, 0, 0, 0, 0, time.UTC)

// SinceForBars is the start date of a query that returns at least `bars` bars before the latest of timeframe tf,
// with room for holidays and days a thin name didn't trade: 1.74 calendar days a daily bar (210 bars a year; the
// fewest any exchange has is about 240), 7.5 days a weekly one, 32 a monthly one, and an hourly bar a third of a
// trading day (Shanghai's session is four candles). expr.AllBars is HistoryFloor. A load from an earlier date only
// holds more bars, which give the same values.
func SinceForBars(now time.Time, tf string, bars int) time.Time {
	if bars >= expr.AllBars {
		return HistoryFloor
	}
	if bars <= 0 {
		return now
	}
	var days int
	switch NormalizeTimeframe(tf) {
	case "hourly":
		days = (bars/3+1)*366/210 + 10
	case "weekly":
		days = bars*15/2 + 30
	case "monthly":
		days = bars*32 + 62
	default:
		days = bars*366/210 + 30
	}
	return now.AddDate(0, 0, -days)
}

// EarliestSince returns whichever of the two dates is earlier. Loaders use it to widen a timeframe's usual look-back
// when conditions need more bars.
func EarliestSince(a, b time.Time) time.Time {
	if b.Before(a) {
		return b
	}
	return a
}
