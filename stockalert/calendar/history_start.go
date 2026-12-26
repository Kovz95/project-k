package calendar

import "time"

// HistoryStartDay is the first day the price database keeps
// (reit-viz/docs/one-price-source-plan.md). FMP has bars back to the 1960s for
// some names, but nothing dated before it is stored (decided 2026-12-17): a
// whole-history download asks FMP from this day, and every daily writer drops
// older bars (BeforeHistoryStart), so weekly and monthly bars, which are built
// from the dailies, start there too.
const HistoryStartDay = "2003-01-01"

// HistoryStart is HistoryStartDay as a time (UTC midnight).
var HistoryStart = time.Date(2003, 1, 1, 0, 0, 0, 0, time.UTC)

// BeforeHistoryStart reports whether a bar or dividend dated date (its
// calendar day) is older than the database keeps.
func BeforeHistoryStart(date time.Time) bool {
	return date.Before(HistoryStart)
}
