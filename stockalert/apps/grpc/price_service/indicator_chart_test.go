package main

import (
	"math"
	"strconv"
	"strings"
	"testing"
	"time"

	"stockalert/expr"
	"stockalert/indicator"
)

// walkLeg is a deterministic price path with real highs and lows (HARSI reads them).
func walkLeg(seed int64, n int) *indicator.OHLCV {
	o := &indicator.OHLCV{}
	p := 100.0
	x := seed
	rnd := func() float64 {
		x = (x*1103515245 + 12345) & 0x7fffffff
		return float64(x) / float64(0x7fffffff)
	}
	day := time.Date(2025, 1, 1, 0, 0, 0, 0, time.UTC)
	for i := 0; i < n; i++ {
		open := p
		p *= 1 + (rnd()-0.5)*0.04
		hi := math.Max(open, p) * (1 + rnd()*0.01)
		lo := math.Min(open, p) * (1 - rnd()*0.01)
		o.Open = append(o.Open, open)
		o.High = append(o.High, hi)
		o.Low = append(o.Low, lo)
		o.Close = append(o.Close, p)
		o.Volume = append(o.Volume, 1000)
		o.Dates = append(o.Dates, day.AddDate(0, 0, i).Format("2006-01-02"))
	}
	return o
}

// The Scanner → Charts view (reit-viz/docs/scan-to-charts-plan.md) draws these
// lines and answers. On every bar they must be what the scan read on that bar.
func TestIndicatorChartIsWhatTheScanReads(t *testing.T) {
	const n, start = 280, 30
	data := indicator.RatioOHLCV(walkLeg(7, n), walkLeg(11, n))
	if data.Len() != n {
		t.Fatalf("ratio has %d bars, want %d", data.Len(), n)
	}
	conds := []string{
		"harsi_charts_rsi(timeperiod=14, candle_smoothing=1)[-1] < 0",
		"rsi(14)[-1] < 50",
		"Close[-1] > sma(20)[-1]",
	}
	eval := expr.NewEvaluator(indicator.NewDefaultRegistry())
	ctxMap := map[string]interface{}{"ticker": "A"}

	series, traces := indicatorChart(eval, data, conds, ctxMap, start, nil)
	if len(series) == 0 {
		t.Fatal("no series")
	}
	if len(traces) != len(conds) {
		t.Fatalf("%d traces, want %d", len(traces), len(conds))
	}
	byLabel := map[string][]float64{}
	for _, s := range series {
		if len(s.Values) != n-start {
			t.Fatalf("%s has %d values, want %d", s.Label, len(s.Values), n-start)
		}
		byLabel[s.Label] = s.Values
	}
	for _, tr := range traces {
		if len(tr.Passes) != n-start {
			t.Fatalf("%q has %d answers, want %d", tr.Condition, len(tr.Passes), n-start)
		}
		if len(tr.Operands) == 0 {
			t.Fatalf("%q names no operands", tr.Condition)
		}
		for _, l := range tr.Operands {
			if _, ok := byLabel[l]; !ok {
				t.Fatalf("%q reads %q, which has no series", tr.Condition, l)
			}
		}
	}

	ops, _ := expr.ExtractIndicatorOperands(conds)
	anyPass, compared := false, 0
	for i := start; i < n; i++ {
		view := data.Slice(i + 1)
		// The scan's combined answer on this bar is the AND of the answers shown.
		want, err := eval.EvalConditionList(view, conds, "AND", ctxMap)
		got := true
		for _, tr := range traces {
			got = got && tr.Passes[i-start]
		}
		if (err == nil && want) != got {
			t.Fatalf("bar %d: the scan says %v, the chart's answers say %v", i, want, got)
		}
		anyPass = anyPass || got
		// Each line, on this bar, is the reading the scan reports for it (formatOperandValues).
		if i%25 == 0 || i == n-1 {
			for _, part := range strings.Split(formatOperandValues(eval, view, ops, ctxMap), ", ") {
				eq := strings.LastIndex(part, "=")
				if eq <= 0 {
					continue
				}
				label, reading := part[:eq], part[eq+1:]
				vals, ok := byLabel[label]
				if !ok {
					t.Fatalf("bar %d: the scan reads %q, the chart has no line for it", i, label)
				}
				compared++
				if line := formatScanValue(vals[i-start]); line != reading {
					r, _ := strconv.ParseFloat(reading, 64)
					t.Fatalf("bar %d: %s on the chart is %s (%v), the scan read %s (%v)", i, label, line, vals[i-start], reading, r)
				}
				// The trace's own reading (the strip's number) is the scan's too.
				for _, tr := range traces {
					for _, rd := range tr.Readings {
						if rd.Operand == label {
							if got := formatScanValue(rd.Values[i-start]); got != reading {
								t.Fatalf("bar %d: %q reads %s as %s, the scan read %s", i, tr.Condition, label, got, reading)
							}
						}
					}
				}
			}
		}
	}
	if compared < 3*len(conds) {
		t.Fatalf("only %d readings were compared", compared)
	}
	t.Logf("%d readings compared; the scan passed on some bar: %v", compared, anyPass)
}

func TestIndicatorChartSkipsBlankConditionsAndKeepsOrder(t *testing.T) {
	data := walkLeg(3, 120)
	eval := expr.NewEvaluator(indicator.NewDefaultRegistry())
	_, traces := indicatorChart(eval, data, []string{"rsi(14)[-1] > 50", " ", "Close[-1] > 0"}, map[string]interface{}{"ticker": "A"}, 0, nil)
	if len(traces) != 2 || traces[0].Condition != "rsi(14)[-1] > 50" || traces[1].Condition != "Close[-1] > 0" {
		t.Fatalf("traces = %+v", traces)
	}
	for i, p := range traces[1].Passes {
		if !p {
			t.Fatalf("Close > 0 should hold on every bar; bar %d says no", i)
		}
	}
}

// With full_history (reit-viz/docs/scan-view-full-charts-plan.md) the view draws
// every bar the database holds, but a bar inside the scan's window must still be
// judged, and read, exactly as the scan judged it, and a bar before it on its
// own trailing window of the same length.
func TestIndicatorChartFullHistoryKeepsTheScansReadings(t *testing.T) {
	const n, scanStart, days = 700, 420, 280
	data := indicator.RatioOHLCV(walkLeg(5, n), walkLeg(9, n))
	conds := []string{
		"harsi_charts_rsi(timeperiod=14, candle_smoothing=1)[-1] < 0",
		"rsi(14)[-1] < 50",
		"Close[-1] > ema(200)[-1]", // a long average: more history moves it
	}
	eval := expr.NewEvaluator(indicator.NewDefaultRegistry())
	ctxMap := map[string]interface{}{"ticker": "A"}
	windows := scanWindows(data.Dates, scanStart, days)
	for i := scanStart; i < n; i++ {
		if windows[i] != scanStart {
			t.Fatalf("bar %d inside the scan's window starts at %d, want %d", i, windows[i], scanStart)
		}
	}
	if w := windows[scanStart-1]; w != scanStart-1-days {
		t.Fatalf("the bar before the scan's window starts at %d, want %d (its own %d days)", w, scanStart-1-days, days)
	}

	full, fullTraces := indicatorChart(eval, data, conds, ctxMap, 0, windows)
	_, scanTraces := indicatorChart(eval, barsBetween(data, scanStart, n), conds, ctxMap, 0, nil)
	for c := range conds {
		ft, st := fullTraces[c], scanTraces[c]
		for i := scanStart; i < n; i++ {
			if ft.Passes[i] != st.Passes[i-scanStart] {
				t.Fatalf("%q bar %d: full history says %v, the scan's window %v", conds[c], i, ft.Passes[i], st.Passes[i-scanStart])
			}
			for k := range ft.Readings {
				a, b := ft.Readings[k].Values[i], st.Readings[k].Values[i-scanStart]
				if a != b && !(math.IsNaN(a) && math.IsNaN(b)) {
					t.Fatalf("%q bar %d: %s reads %v on full history, %v on the scan's window", conds[c], i, ft.Readings[k].Operand, a, b)
				}
			}
		}
		for i := days + 30; i < scanStart; i++ {
			want, err := eval.EvalConditionList(barsBetween(data, windows[i], i+1), []string{conds[c]}, "AND", ctxMap)
			if (err == nil && want) != ft.Passes[i] {
				t.Fatalf("%q bar %d before the scan's window: %v, its trailing window says %v", conds[c], i, ft.Passes[i], want)
			}
		}
	}
	// Why the readings are sent: the EMA(200) line drawn over all 700 bars is not
	// what the scan read on its 280.
	var ema []float64
	for _, s := range full {
		if s.Label == "ema(200)" {
			ema = s.Values
		}
	}
	var read float64
	for _, rd := range fullTraces[2].Readings {
		if rd.Operand == "ema(200)" {
			read = rd.Values[n-1]
		}
	}
	if ema == nil || read == 0 {
		t.Fatalf("no ema(200) line (%v) or reading (%v)", ema != nil, read)
	}
	t.Logf("last bar: ema(200) over all history %.6f, the scan's reading %.6f", ema[n-1], read)
	if ema[n-1] == read {
		t.Fatal("expected the full-history EMA(200) to differ from the scan's reading")
	}
}

func TestFirstBarFrom(t *testing.T) {
	days := []string{"2026-01-02", "2026-01-05", "2026-01-06"}
	since := time.Date(2026, 1, 3, 15, 0, 0, 0, time.UTC)
	if got := firstBarFrom(days, since, "daily"); got != 1 {
		t.Fatalf("daily: %d, want 1", got)
	}
	if got := firstBarFrom(days, time.Date(2026, 1, 6, 23, 0, 0, 0, time.UTC), "daily"); got != 2 {
		t.Fatalf("daily, same day: %d, want 2 (the loader queries by date)", got)
	}
	hours := []string{"2026-01-05T14:30:00Z", "2026-01-05T15:30:00Z", "2026-01-05T16:30:00Z"}
	if got := firstBarFrom(hours, time.Date(2026, 1, 5, 15, 0, 0, 0, time.UTC), "hourly"); got != 1 {
		t.Fatalf("hourly: %d, want 1", got)
	}
	if got := firstBarFrom(days, time.Date(2027, 1, 1, 0, 0, 0, 0, time.UTC), "daily"); got != len(days) {
		t.Fatalf("after every bar: %d, want %d", got, len(days))
	}
}
