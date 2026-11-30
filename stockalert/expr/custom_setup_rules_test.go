package expr

// User-defined rows for the "Pullback in trend" preset
// (docs/CUSTOM_TREND_SETUP_PLAN.md P1) are built by
// apps/ui/web/app/alerts/add/_components/setupRules.ts. This test mirrors its
// operand catalog and checks that every operand, on both timeframes of both
// pairs, compared to a number, to another operand and to itself N bars ago,
// parses, evaluates and resolves to a number. Change the two together.

import (
	"fmt"
	"math"
	"testing"
	"time"

	"stockalert/indicator"
)

// setupOperand mirrors one OPERANDS entry in setupRules.ts at its default
// period: the indicator call and the default level of a new number row.
type setupOperand struct {
	kind  string
	call  string
	level string
}

var setupOperands = []setupOperand{
	{"close", "Close", "100"},
	{"high", "High", "100"},
	{"low", "Low", "100"},
	{"sma", "sma(50)", "100"},
	{"ema", "ema(20)", "100"},
	{"wma", "wma(20)", "100"},
	{"hma", "hma(20)", "100"},
	{"rsi", "rsi(14)", "50"},
	{"stoch_k", "stoch_k(14, 3, 3)", "20"},
	{"willr", "willr(14)", "-80"},
	{"cci", "cci(20)", "-100"},
	{"roc", "roc(10)", "0"},
	{"macd_line", "macd_line(12, 26, 9)", "0"},
	{"macd_hist", "macd_histogram(12, 26, 9)", "0"},
	{"adx", "adx(14)", "25"},
	{"plus_di", "plus_di(14)", "25"},
	{"minus_di", "minus_di(14)", "25"},
	{"supertrend", "supertrend(period=10, multiplier=3, use_hl2=True, use_builtin_atr=True)", "0"},
	{"from_high", "gap_pct(Close, highest(High, 20))", "-5"},
	{"from_low", "gap_pct(Close, lowest(Low, 20))", "5"},
}

// setupRef mirrors setupRules.ts operandRef: the higher timeframe adds a
// `_<tf>` suffix, the lower (alert) timeframe adds nothing.
func setupRef(call string, onHigher bool, higher string) string {
	if onHigher {
		return call + "_" + higher
	}
	return call
}

// setupRuleMatrix mirrors ruleExpression for every operand × timeframe × compare
// kind, in a fixed order: number (>), the 50 SMA on the other timeframe (<),
// and itself 2 bars ago (>=). On the higher timeframe "bars ago" is a change()
// computed on that timeframe's bars (see TestCustomSetupRuleBarsAgoReadsHigherBars).
func setupRuleMatrix(higher string) []string {
	var out []string
	for _, o := range setupOperands {
		for _, onHigher := range []bool{false, true} {
			ref := setupRef(o.call, onHigher, higher)
			other := setupRef("sma(50)", !onHigher, higher)
			ago := fmt.Sprintf("%s[-1] >= %s[-3]", ref, ref)
			if onHigher {
				ago = fmt.Sprintf("change(%s, 2)_%s[-1] >= 0", o.call, higher)
			}
			out = append(out,
				fmt.Sprintf("%s[-1] > %s", ref, o.level),
				fmt.Sprintf("%s[-1] < %s[-1]", ref, other),
				ago,
			)
		}
	}
	return out
}

func TestCustomSetupRuleExpressions(t *testing.T) {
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
		for _, cond := range setupRuleMatrix(p.higher) {
			if _, err := eval.EvalCondition(p.primary, cond, ctx); err != nil {
				t.Errorf("%s: %q: %v", p.name, cond, err)
				continue
			}
			comp, err := ParseCondition(cond)
			if err != nil {
				t.Errorf("%s: parse %q: %v", p.name, cond, err)
				continue
			}
			// A NaN operand makes a row silently never fire.
			for side, op := range []*Operand{comp.Left, comp.Right} {
				v, err := eval.resolveOperand(p.primary, op, ctx)
				if err != nil || math.IsNaN(v) {
					t.Errorf("%s: %q operand %d = %v (err %v), want a number", p.name, cond, side, v, err)
				}
			}
		}
	}
}

// "N bars ago" on the higher timeframe must count that timeframe's bars. A
// suffixed operand's index counts the alert's bars after alignment
// (Close_weekly[-3] on a daily alert is the weekly close as seen 2 days ago),
// so setupRules.ts writes change(x, N)_weekly instead, computed on the weekly
// bars. Checked on a Wednesday, when this week's bar isn't complete yet.
func TestCustomSetupRuleBarsAgoReadsHigherBars(t *testing.T) {
	eval := NewEvaluator(indicator.NewDefaultRegistry())
	days := weekdayStamps(900) // ends on a Friday
	weekly := swingSeries(fridays(days))
	daily := swingSeries(days[:len(days)-2]) // ends on the Wednesday before
	ctx := map[string]interface{}{CrossTimeframeDataKey: map[string]*indicator.OHLCV{"daily": daily, "weekly": weekly}}

	w := weekly.Close[:len(weekly.Close)-1] // the weeks a Wednesday can see
	for bars := 1; bars <= 3; bars++ {
		op, err := ParseOperand(fmt.Sprintf("change(Close, %d)_weekly[-1]", bars))
		if err != nil {
			t.Fatal(err)
		}
		got, err := eval.resolveOperand(daily, op, ctx)
		if err != nil {
			t.Fatal(err)
		}
		want := w[len(w)-1] - w[len(w)-1-bars]
		if math.Abs(got-want) > 1e-9 {
			t.Errorf("change(Close, %d)_weekly[-1] = %v, want %v (last visible week vs %d weeks before)", bars, got, want, bars)
		}
	}
}

// The same on Daily→Hourly: on an hourly alert mid-session, change(x, N)_daily
// counts days back from yesterday's bar. Today's daily bar is stored here too
// (as a mid-session manual run would), and stays invisible until 21:00 UTC.
func TestCustomSetupRuleBarsAgoReadsDailyBarsOnHourly(t *testing.T) {
	eval := NewEvaluator(indicator.NewDefaultRegistry())
	days := weekdayStamps(60)
	daily := swingSeries(days)                                 // includes today's (last) bar
	hourly := swingSeries(usHours(days[len(days)-3:])[:7*2+3]) // ends today 16:30 UTC
	ctx := map[string]interface{}{CrossTimeframeDataKey: map[string]*indicator.OHLCV{"hourly": hourly, "daily": daily}}

	d := daily.Close[:len(daily.Close)-1] // yesterday and before: what 16:30 UTC can see
	for bars := 1; bars <= 3; bars++ {
		op, err := ParseOperand(fmt.Sprintf("change(Close, %d)_daily[-1]", bars))
		if err != nil {
			t.Fatal(err)
		}
		got, err := eval.resolveOperand(hourly, op, ctx)
		if err != nil {
			t.Fatal(err)
		}
		want := d[len(d)-1] - d[len(d)-1-bars]
		if math.Abs(got-want) > 1e-9 {
			t.Errorf("change(Close, %d)_daily[-1] = %v, want %v (yesterday vs %d days before)", bars, got, want, bars)
		}
	}
}

// resampleWeekly builds completed Friday-stamped weeks from weekday daily bars,
// like the price updater's resampleDailyToWeekly.
func resampleWeekly(d *indicator.OHLCV) *indicator.OHLCV {
	w := &indicator.OHLCV{}
	start := 0
	for i, s := range d.Dates {
		t, _ := time.Parse("2006-01-02 15:04:05", s)
		if t.Weekday() != time.Friday {
			continue
		}
		hi, lo, vol := math.Inf(-1), math.Inf(1), 0.0
		for j := start; j <= i; j++ {
			hi, lo, vol = math.Max(hi, d.High[j]), math.Min(lo, d.Low[j]), vol+d.Volume[j]
		}
		w.Dates = append(w.Dates, s)
		w.Open = append(w.Open, d.Open[start])
		w.High = append(w.High, hi)
		w.Low = append(w.Low, lo)
		w.Close = append(w.Close, d.Close[i])
		w.Volume = append(w.Volume, vol)
		start = i + 1
	}
	return w
}

// The plan's target example (setupRules.ts SETUP_TEMPLATES "weak_oversold"):
// weekly RSI under 50, price under the 50-day SMA, daily RSI oversold. On a
// downtrend that ends in a sharp drop all three hold, and none of the long
// mirror ("strong_overbought") does.
func TestCustomSetupWeakOversoldTemplate(t *testing.T) {
	days := weekdayStamps(600)
	n := len(days)
	d := &indicator.OHLCV{
		Open: make([]float64, n), High: make([]float64, n), Low: make([]float64, n),
		Close: make([]float64, n), Volume: make([]float64, n), Dates: days,
	}
	c := 200.0
	for i := range days {
		switch {
		case i >= n-8: // capitulation: eight straight 2% down days
			c *= 0.98
		default: // grinding downtrend with swings
			c = 200 - 0.12*float64(i) + 4*math.Sin(float64(i)/9)
		}
		d.Open[i], d.Close[i] = c*1.002, c
		d.High[i], d.Low[i] = c*1.01, c*0.99
		d.Volume[i] = 1e6
	}
	weekly := resampleWeekly(d)
	ctx := map[string]interface{}{CrossTimeframeDataKey: map[string]*indicator.OHLCV{"daily": d, "weekly": weekly}}
	eval := NewEvaluator(indicator.NewDefaultRegistry())

	short := []string{ // ruleExpression output for the template on Weekly→Daily
		"rsi(14)_weekly[-1] < 50",
		"Close[-1] < sma(50)[-1]",
		"rsi(14)[-1] < 30",
	}
	long := []string{ // its mirror ("Strong weekly, overbought daily")
		"rsi(14)_weekly[-1] > 50",
		"Close[-1] > sma(50)[-1]",
		"rsi(14)[-1] > 70",
	}
	for _, cond := range short {
		ok, err := eval.EvalCondition(d, cond, ctx)
		if err != nil || !ok {
			t.Errorf("short %q = %v (err %v), want true", cond, ok, err)
		}
	}
	for _, cond := range long {
		ok, err := eval.EvalCondition(d, cond, ctx)
		if err != nil || ok {
			t.Errorf("long %q = %v (err %v), want false", cond, ok, err)
		}
	}
}
