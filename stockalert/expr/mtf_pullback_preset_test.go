package expr

// The "Pullback in trend" preset (docs/MTF_PULLBACK_PLAN.md P3) emits these
// exact strings from reit-viz/client/src/stock-alerts/app/alerts/add/_components/pullbackPreset.ts.
// Keep the two in sync: this test is the TS serializer → Go evaluator round
// trip for every trend rule × pullback rule × direction.

import (
	"fmt"
	"math"
	"testing"
	"time"

	"stockalert/indicator"
)

// pullbackPresetExprs mirrors pullbackPreset.ts for one higher timeframe.
func pullbackPresetExprs(higher string) (trend, pullback map[string][2]string) {
	st := "supertrend(period=10, multiplier=3, use_hl2=True, use_builtin_atr=True)_" + higher
	trend = map[string][2]string{ // rule leg → {long, short}
		"price_ema":  {fmt.Sprintf("Close[-1] > ema(20)_%s[-1]", higher), fmt.Sprintf("Close[-1] < ema(20)_%s[-1]", higher)},
		"ema_10_20":  {fmt.Sprintf("ema(10)_%s[-1] > ema(20)_%s[-1]", higher, higher), fmt.Sprintf("ema(10)_%s[-1] < ema(20)_%s[-1]", higher, higher)},
		"ema_20_50":  {fmt.Sprintf("ema(20)_%s[-1] > ema(50)_%s[-1]", higher, higher), fmt.Sprintf("ema(20)_%s[-1] < ema(50)_%s[-1]", higher, higher)},
		"supertrend": {st + "[-1] == 1", st + "[-1] == -1"},
	}
	pullback = map[string][2]string{
		"rsi":         {"rsi(14)[-1] < 40", "rsi(14)[-1] > 60"},
		"ema_touch":   {"Low[-1] <= ema(20)[-1]", "High[-1] >= ema(20)[-1]"},
		"stoch":       {"stoch_k(14, 3, 3)[-1] < 20", "stoch_k(14, 3, 3)[-1] > 80"},
		"off_extreme": {"gap_pct(Close, highest(High, 20))[-1] <= -5", "gap_pct(Close, lowest(Low, 20))[-1] >= 5"},
	}
	return trend, pullback
}

// swingSeries is an uptrend with swings, so RSI/stoch/supertrend move.
func swingSeries(stamps []string) *indicator.OHLCV {
	n := len(stamps)
	o := &indicator.OHLCV{
		Open: make([]float64, n), High: make([]float64, n), Low: make([]float64, n),
		Close: make([]float64, n), Volume: make([]float64, n), Dates: stamps,
	}
	for i := range stamps {
		c := 100 + 0.2*float64(i) + 8*math.Sin(float64(i)/6)
		o.Open[i], o.Close[i] = c-0.5, c
		o.High[i], o.Low[i] = c+1.5, c-1.5
		o.Volume[i] = 1e6
	}
	return o
}

// weekdayStamps returns n weekday dates from 2022-01-03 in the checker's format.
func weekdayStamps(n int) []string {
	out := make([]string, 0, n)
	for d := time.Date(2022, 1, 3, 0, 0, 0, 0, time.UTC); len(out) < n; d = d.AddDate(0, 0, 1) {
		if d.Weekday() != time.Saturday && d.Weekday() != time.Sunday {
			out = append(out, d.Format("2006-01-02 15:04:05"))
		}
	}
	return out
}

// fridays keeps the Friday stamps (weekly bars are stamped on the week ending).
func fridays(days []string) []string {
	var out []string
	for _, s := range days {
		if t, _ := time.Parse("2006-01-02 15:04:05", s); t.Weekday() == time.Friday {
			out = append(out, s)
		}
	}
	return out
}

// usHours returns 7 regular-session hourly stamps (UTC) for each date in days.
func usHours(days []string) []string {
	var out []string
	for _, s := range days {
		for _, hm := range []string{"14:30", "15:30", "16:30", "17:30", "18:30", "19:30", "20:30"} {
			out = append(out, s[:10]+" "+hm+":00")
		}
	}
	return out
}

func TestPullbackPresetExpressions(t *testing.T) {
	eval := NewEvaluator(indicator.NewDefaultRegistry())
	days := weekdayStamps(900)
	daily := swingSeries(days)
	weekly := swingSeries(fridays(days))
	hourly := swingSeries(usHours(days[len(days)-80:]))

	pairs := []struct {
		name    string
		higher  string
		primary *indicator.OHLCV
		tfData  map[string]*indicator.OHLCV
	}{
		{"weekly→daily", "weekly", daily, map[string]*indicator.OHLCV{"daily": daily, "weekly": weekly}},
		{"daily→hourly", "daily", hourly, map[string]*indicator.OHLCV{"hourly": hourly, "daily": daily}},
	}
	for _, p := range pairs {
		ctx := map[string]interface{}{CrossTimeframeDataKey: p.tfData}
		trend, pullback := pullbackPresetExprs(p.higher)
		var all []string
		for _, legs := range []map[string][2]string{trend, pullback} {
			for _, pair := range legs {
				all = append(all, pair[0], pair[1])
			}
		}
		for _, cond := range all {
			if _, err := eval.EvalCondition(p.primary, cond, ctx); err != nil {
				t.Errorf("%s: %q: %v", p.name, cond, err)
				continue
			}
			// Every operand must resolve to a number on the latest bar: a NaN
			// would make the leg silently never fire (e.g. a suffix that didn't
			// parse, or too little higher-timeframe history).
			comp, err := ParseCondition(cond)
			if err != nil {
				t.Errorf("%s: parse %q: %v", p.name, cond, err)
				continue
			}
			for side, op := range []*Operand{comp.Left, comp.Right} {
				v, err := eval.resolveOperand(p.primary, op, ctx)
				if err != nil || math.IsNaN(v) {
					t.Errorf("%s: %q operand %d = %v (err %v), want a number", p.name, cond, side, v, err)
				}
			}
		}

		// Trend legs: long and short can't both hold on the same bar.
		for rule, pair := range trend {
			l, _ := eval.EvalCondition(p.primary, pair[0], ctx)
			s, _ := eval.EvalCondition(p.primary, pair[1], ctx)
			if l && s {
				t.Errorf("%s: trend %s long and short both true", p.name, rule)
			}
		}
	}
}

// The supertrend leg reads the higher timeframe's direction (+1/-1), which
// relies on the `_<tf>` suffix parsing after keyword arguments.
func TestPullbackPresetSupertrendSuffix(t *testing.T) {
	op, err := ParseOperand("supertrend(period=10, multiplier=3, use_hl2=True, use_builtin_atr=True)_weekly[-1]")
	if err != nil {
		t.Fatal(err)
	}
	if op.Indicator != "supertrend" || op.Timeframe != "weekly" {
		t.Fatalf("indicator=%q timeframe=%q, want supertrend/weekly", op.Indicator, op.Timeframe)
	}
}
