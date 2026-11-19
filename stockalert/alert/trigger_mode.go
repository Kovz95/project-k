package alert

import (
	"stockalert/expr"
	"stockalert/indicator"
)

// Alert-once trigger mode (alerts.trigger_on_change; docs/MTF_PULLBACK_PLAN.md
// P1). The checker evaluates such an alert twice: on the series as loaded, and
// on previousBarView of them. It fires only when the first is true and the
// second is false, i.e. on the bar the setup first appears. The check is
// stateless: nothing is written per run, and it yields the same answer for the
// same data. The trade-off is that a setup appearing during a missed run is
// never announced, because the next run sees it already true on the previous
// bar.

// clockPreference orders timeframes finest-first. The finest timeframe in a
// view ticks most often, so it defines "the previous bar" when the run
// timeframe itself isn't among the loaded series (a mixed-timeframe alert
// whose groups don't include it).
var clockPreference = []string{"hourly", "daily", "weekly", "monthly"}

// previousBarView returns the alert's series as they stood one bar of the run
// timeframe ago. Every series is truncated to the bars that were complete as of
// the clock series' second-to-last bar, by the same rule cross-timeframe
// operands align by (expr.VisibleCounts):
//   - the run-timeframe series loses exactly its newest bar;
//   - a higher-timeframe series loses any bar that wasn't complete yet. A
//     weekly bar that completed between the two run bars therefore counts as a
//     change, which is correct, since the setup really was false before it
//     existed;
//   - an hourly series read by a daily alert keeps the previous day's whole
//     session, since that daily bar saw it.
//
// ok is false when no previous bar exists (fewer than two bars on the clock);
// the caller then treats the setup as new.
func previousBarView(view map[string]*indicator.OHLCV, runTF string) (map[string]*indicator.OHLCV, bool) {
	clockTF := runTF
	clock := view[clockTF]
	if clock == nil || clock.Len() == 0 {
		clock = nil
		for _, tf := range clockPreference {
			if d := view[tf]; d != nil && d.Len() > 0 {
				clockTF, clock = tf, d
				break
			}
		}
	}
	if clock == nil || clock.Len() < 2 {
		return nil, false
	}

	n := clock.Len()
	out := make(map[string]*indicator.OHLCV, len(view))
	if len(clock.Dates) != n {
		// Undated clock (cache-loaded series are always dated; this guards
		// hand-built data): drop its newest bar and leave the rest unchanged.
		for tf, d := range view {
			out[tf] = d
		}
		out[clockTF] = clock.Slice(n - 1)
		return out, true
	}

	for tf, d := range view {
		out[tf] = truncateVisible(d, clock.Dates, n-2)
	}
	return out, true
}

// truncateVisible returns the leading bars of d that were complete as of
// clockDates[i]. The result shares d's backing arrays. Undated series are
// returned unchanged because there is no way to place them in time.
func truncateVisible(d *indicator.OHLCV, clockDates []string, i int) *indicator.OHLCV {
	if d == nil || len(d.Dates) != d.Len() {
		return d
	}
	k := expr.VisibleCounts(d.Dates, clockDates)[i]
	if k == d.Len() {
		return d
	}
	return d.Slice(k)
}
