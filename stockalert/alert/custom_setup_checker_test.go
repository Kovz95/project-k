package alert

// User-defined pullback setups (docs/CUSTOM_TREND_SETUP_PLAN.md) through the
// real checker path (checkSingleAlert: cache → cross-timeframe data →
// evaluation → alert-once previous-bar view → readings), on both pairs:
// Weekly→Daily on a daily alert and Daily→Hourly on an hourly alert.
//
// The conditions are what setupRules.ts emits for a hand-built setup (weekly
// RSI under 50, price under the 50-day SMA, daily RSI under 30) plus a
// "higher-timeframe EMA falling" row (the change() form for "N bars ago"). It
// was the first starter template; the templates are now pullbacks, but the
// checker path is the same for any rows. The higher-timeframe bars are built from the lower ones
// the way production stores them: completed Friday-stamped weeks only, and
// completed days only (today's daily bar isn't written until after the close).

import (
	"context"
	"fmt"
	"math"
	"strings"
	"testing"
	"time"

	db "stockalert/database/generated"
	"stockalert/expr"
	"stockalert/indicator"

	"github.com/jackc/pgx/v5/pgtype"
)

const stampLayout = "2006-01-02 15:04:05"

// customSetupConditions mirrors setupRules.ts ruleExpression for the template
// rows plus `{ema(20) on the higher timeframe} < {its value 1 bar ago}`.
func customSetupConditions(higher string) []string {
	return []string{
		fmt.Sprintf("rsi(14)_%s[-1] < 50", higher),
		"Close[-1] < sma(50)[-1]",
		"rsi(14)[-1] < 30",
		fmt.Sprintf("change(ema(20), 1)_%s[-1] < 0", higher),
	}
}

// pathBars builds bars on the given stamps from a close path, with a small
// high/low range and open = previous close.
func pathBars(stamps []string, closeAt func(i int) float64) *indicator.OHLCV {
	n := len(stamps)
	o := &indicator.OHLCV{
		Open: make([]float64, n), High: make([]float64, n), Low: make([]float64, n),
		Close: make([]float64, n), Volume: make([]float64, n), Dates: stamps,
	}
	for i := range stamps {
		c := closeAt(i)
		o.Close[i] = c
		o.Open[i] = c
		if i > 0 {
			o.Open[i] = o.Close[i-1]
		}
		o.High[i] = math.Max(o.Open[i], c) * 1.003
		o.Low[i] = math.Min(o.Open[i], c) * 0.997
		o.Volume[i] = 1e6
	}
	return o
}

// downtrendWithSwings falls slowly with swings deep enough to push RSI(14)
// under 30 at the troughs while the higher timeframe stays weak.
func downtrendWithSwings(i int) float64 {
	x := float64(i)
	return 300 - 0.12*x + 9*math.Sin(x/5) + 2*math.Sin(x/1.7)
}

func weekdays(from time.Time, n int) []time.Time {
	out := make([]time.Time, 0, n)
	for d := from; len(out) < n; d = d.AddDate(0, 0, 1) {
		if d.Weekday() != time.Saturday && d.Weekday() != time.Sunday {
			out = append(out, d)
		}
	}
	return out
}

// groupBars aggregates consecutive bars sharing a key into one bar stamped
// with stamp(lastBarOfGroup); keep decides whether a finished group is stored.
func groupBars(src *indicator.OHLCV, key func(string) string, stamp func(string) string, keep func(lastStamp string) bool) *indicator.OHLCV {
	out := &indicator.OHLCV{}
	start := 0
	for i := range src.Dates {
		if i+1 < len(src.Dates) && key(src.Dates[i+1]) == key(src.Dates[i]) {
			continue
		}
		if keep(src.Dates[i]) {
			hi, lo, vol := math.Inf(-1), math.Inf(1), 0.0
			for j := start; j <= i; j++ {
				hi, lo, vol = math.Max(hi, src.High[j]), math.Min(lo, src.Low[j]), vol+src.Volume[j]
			}
			out.Dates = append(out.Dates, stamp(src.Dates[i]))
			out.Open = append(out.Open, src.Open[start])
			out.High = append(out.High, hi)
			out.Low = append(out.Low, lo)
			out.Close = append(out.Close, src.Close[i])
			out.Volume = append(out.Volume, vol)
		}
		start = i + 1
	}
	return out
}

func truncate(o *indicator.OHLCV, n int) *indicator.OHLCV {
	return &indicator.OHLCV{
		Open: o.Open[:n], High: o.High[:n], Low: o.Low[:n], Close: o.Close[:n],
		Volume: o.Volume[:n], Dates: o.Dates[:n],
	}
}

// pairCase is one timeframe pair: the alert's own bars and how the checker's
// cache would hold the higher timeframe once the first n bars exist.
type pairCase struct {
	name      string
	alertTF   string // as stored on the alert
	runTF     string // the job's normalized timeframe
	higher    string // the `_<tf>` suffix
	primary   *indicator.OHLCV
	higherFor func(n int) *indicator.OHLCV
	warmup    int
}

func weeklyToDaily() pairCase {
	days := weekdays(time.Date(2022, 1, 3, 0, 0, 0, 0, time.UTC), 700)
	stamps := make([]string, len(days))
	for i, d := range days {
		stamps[i] = d.Format(stampLayout)
	}
	daily := pathBars(stamps, downtrendWithSwings)
	weekOf := func(s string) string {
		t, _ := time.Parse(stampLayout, s)
		y, w := t.ISOWeek()
		return fmt.Sprintf("%d-%02d", y, w)
	}
	return pairCase{
		name: "weekly→daily", alertTF: "1d", runTF: "daily", higher: "weekly",
		primary: daily,
		// Weeks are written by the Friday job: only weeks whose Friday is on or
		// before the newest daily bar exist.
		higherFor: func(n int) *indicator.OHLCV {
			return groupBars(truncate(daily, n), weekOf, func(s string) string { return s },
				func(last string) bool { t, _ := time.Parse(stampLayout, last); return t.Weekday() == time.Friday })
		},
		warmup: 250,
	}
}

func dailyToHourly() pairCase {
	days := weekdays(time.Date(2024, 1, 2, 0, 0, 0, 0, time.UTC), 120)
	var stamps []string
	for _, d := range days {
		for _, hm := range []string{"14:30", "15:30", "16:30", "17:30", "18:30", "19:30", "20:30"} {
			stamps = append(stamps, d.Format("2006-01-02")+" "+hm+":00")
		}
	}
	// Slower swings per bar than the daily case: 7 hourly bars make a day, and
	// the daily RSI must stay under 50 while hourly RSI dips under 30.
	hourly := pathBars(stamps, func(i int) float64 {
		x := float64(i)
		return 300 - 0.05*x + 5*math.Sin(x/6) + 1.5*math.Sin(x/1.9)
	})
	dayOf := func(s string) string { return s[:10] }
	return pairCase{
		name: "daily→hourly", alertTF: "1h", runTF: "hourly", higher: "daily",
		primary: hourly,
		// A day's bar is written after its close, so while the newest hourly bar
		// is on day D only the days before D exist.
		higherFor: func(n int) *indicator.OHLCV {
			today := hourly.Dates[n-1][:10]
			return groupBars(truncate(hourly, n), dayOf,
				func(s string) string { return s[:10] + " 00:00:00" },
				func(last string) bool { return last[:10] < today })
		},
		warmup: 7 * 60,
	}
}

func (p pairCase) cacheAt(n int) map[string]*indicator.OHLCV {
	return map[string]*indicator.OHLCV{p.runTF: truncate(p.primary, n), p.higher: p.higherFor(n)}
}

// runChecker returns the result and the audit's trigger_reason.
func runChecker(t *testing.T, p pairCase, n int, conds []string, once bool) (CheckResult, string) {
	t.Helper()
	ch := NewChecker(nil, indicator.NewDefaultRegistry())
	for tf, d := range p.cacheAt(n) {
		ch.cache.Set("TST", tf, d)
	}
	quoted := make([]string, len(conds))
	for i, c := range conds {
		quoted[i] = fmt.Sprintf("%q", c)
	}
	a := db.Alert{
		Ticker:          pgtype.Text{String: "TST", Valid: true},
		Timeframe:       pgtype.Text{String: p.alertTF, Valid: true},
		Conditions:      []byte("[" + strings.Join(quoted, ",") + "]"),
		TriggerOnChange: once,
	}
	res := ch.checkSingleAlert(context.Background(), &a, p.runTF)
	if res.Error != nil {
		t.Fatalf("%s bar %d: checker error %v", p.name, n-1, res.Error)
	}
	reason := ""
	if len(ch.deferredAudits) > 0 {
		reason = ch.deferredAudits[len(ch.deferredAudits)-1].TriggerReason
	}
	return res, reason
}

func TestCustomSetupThroughChecker(t *testing.T) {
	eval := expr.NewEvaluator(indicator.NewDefaultRegistry())
	for _, p := range []pairCase{weeklyToDaily(), dailyToHourly()} {
		conds := customSetupConditions(p.higher)

		// Reference: is the setup on when the first n bars exist? Evaluated with
		// the same data the checker would hold at that point.
		on := func(n int) bool {
			ctx := map[string]interface{}{expr.CrossTimeframeDataKey: p.cacheAt(n)}
			ok, err := eval.EvalConditionList(truncate(p.primary, n), conds, "AND", ctx)
			if err != nil {
				t.Fatalf("%s: reference eval at bar %d: %v", p.name, n-1, err)
			}
			return ok
		}
		total := p.primary.Len()
		state := make([]bool, total+1)
		onCount := 0
		for n := p.warmup; n <= total; n++ {
			state[n] = on(n)
			if state[n] {
				onCount++
			}
		}
		newAt, contAt := 0, 0 // bar counts where a setup starts / continues
		for n := p.warmup + 1; n <= total; n++ {
			if state[n] && !state[n-1] && newAt == 0 {
				newAt = n
			}
			if state[n] && state[n-1] && contAt == 0 {
				contAt = n
			}
		}
		t.Logf("%s: setup on for %d of %d bars; first new setup at bar %d, first continuing at bar %d",
			p.name, onCount, total-p.warmup+1, newAt-1, contAt-1)
		if newAt == 0 || contAt == 0 || onCount == total-p.warmup+1 {
			t.Fatalf("%s: the price path must start and continue a setup without it holding throughout (new=%d continuing=%d on=%d)",
				p.name, newAt, contAt, onCount)
		}

		// A new setup fires, with a finite live value for every condition.
		res, reason := runChecker(t, p, newAt, conds, true)
		if !res.Triggered {
			t.Errorf("%s: new setup at bar %d did not fire (reason %q)", p.name, newAt-1, reason)
		}
		if len(res.Readings) != len(conds) {
			t.Errorf("%s: %d readings, want %d", p.name, len(res.Readings), len(conds))
		}
		for i, r := range res.Readings {
			if i < len(conds) && r.Condition != conds[i] {
				t.Errorf("%s: reading %d is %q, want %q", p.name, i, r.Condition, conds[i])
			}
			if !r.Met || len(r.Values) == 0 {
				t.Errorf("%s: reading %q met=%v values=%v", p.name, r.Condition, r.Met, r.Values)
			}
			for _, v := range r.Values {
				if math.IsNaN(v.Left) || math.IsNaN(v.Right) {
					t.Errorf("%s: reading %q has a NaN side: %+v", p.name, r.Condition, v)
				}
			}
		}

		// A setup that was already on at the previous bar stays quiet with
		// alert-once, and fires every run without it.
		res, reason = runChecker(t, p, contAt, conds, true)
		if res.Triggered || reason != "conditions_still_met" {
			t.Errorf("%s: continuing setup at bar %d: triggered=%v reason=%q, want suppressed (conditions_still_met)",
				p.name, contAt-1, res.Triggered, reason)
		}
		if res, _ = runChecker(t, p, contAt, conds, false); !res.Triggered {
			t.Errorf("%s: continuing setup with alert-once off did not fire", p.name)
		}
	}
}
