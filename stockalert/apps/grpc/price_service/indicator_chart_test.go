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

	series, traces := indicatorChart(eval, data, conds, ctxMap, start)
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
	_, traces := indicatorChart(eval, data, []string{"rsi(14)[-1] > 50", " ", "Close[-1] > 0"}, map[string]interface{}{"ticker": "A"}, 0)
	if len(traces) != 2 || traces[0].Condition != "rsi(14)[-1] > 50" || traces[1].Condition != "Close[-1] > 0" {
		t.Fatalf("traces = %+v", traces)
	}
	for i, p := range traces[1].Passes {
		if !p {
			t.Fatalf("Close > 0 should hold on every bar; bar %d says no", i)
		}
	}
}
