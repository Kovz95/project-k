package expr

import (
	"encoding/json"
	"fmt"
	"os"
	"runtime"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"stockalert/indicator"
)

// Every condition Add Alert and the Scanner can write, as they write it
// (testdata/ui_conditions.json: each condition type in the builder's catalog with
// the defaults the builder saves, every MA type on the MA conditions, and the
// ready-made Scanner templates; written by
// reit-viz/scripts/ui-conditions-fixture.ts --write). Each must evaluate without
// an error on every bar, and hold on some bar and not on another, of three price
// series. Until 2026-12-15 conditions that could never fire shipped unnoticed
// (reit-viz/docs/indicator-set-parity-plan.md §2.5).

type uiConditionsFile struct {
	Conditions []struct {
		ID         string `json:"id"`
		Label      string `json:"label"`
		Expression string `json:"expression"`
		// What viz's Open in Charts draws as the Alert indicator for it (the engine's own line), and whether on
		// the candles.
		AlertIndicators []struct {
			Expr    string `json:"expr"`
			OnPrice bool   `json:"onPrice"`
		} `json:"alertIndicators"`
	} `json:"conditions"`
}

// uiConditionsLoad is how many bars each evaluation sees, about the year and a
// half a daily alert loads; uiConditionsEnds is how many of the last bars of each
// series are evaluated.
const (
	uiConditionsLoad = 400
	uiConditionsEnds = 250
)

// Conditions that hold on few bars, so they're evaluated on every bar a full
// uiConditionsLoad window reaches (500 per series), and why they're rare.
var uiConditionsRare = map[string]string{
	"td_combo/buy_combo":         "a TD Combo buy completes (13) a few times a year at most",
	"td_combo/buy_combo_reaches": "a TD Combo buy count reaches 12 a few times a year at most",
	"cusum/cusum_mean_up":        "a CUSUM alarm at the default threshold (5σ of drift-adjusted sums) comes a few times a year at most",
	"cusum/cusum_mean_down":      "a CUSUM alarm at the default threshold (5σ of drift-adjusted sums) comes a few times a year at most",
	"cusum/cusum_vol_up":         "a CUSUM alarm at the default threshold (5σ of drift-adjusted sums) comes a few times a year at most",
	"bases/base_break_up":        "a break out of a base of 126 bars or more comes a few times a decade",
	"bases/base_break_down":      "a break out of a base of 126 bars or more comes a few times a decade",
}

// Conditions allowed to hold on none of the bars checked, and why. A new entry
// needs a reason a reader can check.
var uiConditionsNeverHold = map[string]string{
	"price/price_equals": "the close exactly 100.00",
	"kalman_roc_stoch/krs_above_60": "the line is (ROC% + Stochastic %D) ÷ 2, so above 60 needs a 9-bar rise of over 20% " +
		"at the top of the range; the test's series peak at 59",
	"cusum/cusum_vol_down": "σ− needs volatility under its baseline for weeks: the sum gains (1 − z²) ÷ √2 − k a bar, at most 0.21 " +
		"at k 0.5 (a bar with no move), so h 5 takes 24 such bars in a row; the test's series never quiet down that long. " +
		"The parity fixture's cusum_vol cases at k 0.3, h 3 hold its σ− alarms to Charts'",
}

// Conditions allowed to hold on every bar checked, and why.
var uiConditionsAlwaysHold = map[string]string{}

// uiValuations attaches a workbook name's valuation inputs to each series, as the alert checker loads them
// (indicator.AlignValuations), for the conditions that read valuation(): for each key a multiple, close ÷ k, where k
// (the figure per share the workbook holds) is the previous quarter's (63 bars') mean close ÷ 15, so the multiple
// moves with the close and steps each quarter as a workbook's estimates do.
func uiValuations(series []*indicator.OHLCV, keys []string) []*indicator.OHLCV {
	out := make([]*indicator.OHLCV, len(series))
	for n, d := range series {
		sent := &indicator.ValuationSent{EstimatesAsOf: "2026-09-30", Series: map[string]indicator.ValuationSeries{}}
		for _, s := range d.DateStrings() {
			day, err := time.Parse("2006-01-02", s[:10])
			if err != nil {
				panic(fmt.Sprintf("bar date %q: %v", s, err))
			}
			sent.Days = append(sent.Days, int32(day.Unix()/86400))
		}
		k := make([]float64, d.Len())
		for i := range k {
			from := max(i/63*63-63, 0)
			to := max(from+63, i/63*63)
			sum := 0.0
			for _, c := range d.Close[from:min(to, d.Len())] {
				sum += c
			}
			k[i] = sum / float64(min(to, d.Len())-from) / 15
		}
		for _, key := range keys {
			sent.Series[key] = indicator.ValuationSeries{Kind: indicator.ValuationPerClose, K: k}
		}
		c := *d
		c.Valuations = indicator.AlignValuations(sent, &c, "daily", nil)
		out[n] = &c
	}
	return out
}

func TestUIConditionsEvaluateAndFire(t *testing.T) {
	raw, err := os.ReadFile("testdata/ui_conditions.json")
	if err != nil {
		t.Fatal(err)
	}
	var f uiConditionsFile
	if err := json.Unmarshal(raw, &f); err != nil {
		t.Fatal(err)
	}
	if len(f.Conditions) < 400 {
		t.Fatalf("only %d conditions in testdata/ui_conditions.json", len(f.Conditions))
	}
	_, series := loadVizParity(t)
	seen := map[string]bool{}
	var keys []string
	for _, c := range f.Conditions {
		seen[c.ID] = true
		keys = append(keys, ValuationKeys([]string{c.Expression})...)
	}
	valued := uiValuations(series, keys)
	for _, list := range []map[string]string{uiConditionsRare, uiConditionsNeverHold, uiConditionsAlwaysHold} {
		for id := range list {
			if !seen[id] {
				t.Errorf("%s is excused here but Add Alert no longer writes it: take it out", id)
			}
		}
	}

	type outcome struct{ failed, never, always, excusedButFires string }
	results := make([]outcome, len(f.Conditions))
	jobs := make(chan int)
	var wg sync.WaitGroup
	for w := 0; w < runtime.NumCPU(); w++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			ev := NewEvaluator(indicator.NewDefaultRegistry())
			for i := range jobs {
				c := f.Conditions[i]
				ends, load, bars := uiConditionsEnds, uiConditionsLoad, series
				if uiConditionsRare[c.ID] != "" {
					ends = -1
				}
				if ReadsValuation([]string{c.Expression}) {
					// A valuation's own history is years of bars: the alert loads what the condition reads
					// (RequiredBars), so each evaluation sees that many here.
					load, bars = max(load, RequiredBars([]string{c.Expression}, "daily", 0)["daily"]), valued
				}
				held, checked, err := holdCount(ev, bars, c.Expression, ends, load)
				line := c.ID + ": " + c.Expression
				switch {
				case err != nil:
					results[i].failed = line + ": " + err.Error()
				case held == 0 && uiConditionsNeverHold[c.ID] == "":
					results[i].never = line
				case held > 0 && uiConditionsNeverHold[c.ID] != "":
					results[i].excusedButFires = fmt.Sprintf("%s holds on %d bars", c.ID, held)
				case held == checked && uiConditionsAlwaysHold[c.ID] == "":
					results[i].always = line
				}
			}
		}()
	}
	for i := range f.Conditions {
		jobs <- i
	}
	close(jobs)
	wg.Wait()

	var failed, never, always, stale []string
	for _, r := range results {
		for _, x := range []struct {
			s   string
			out *[]string
		}{{r.failed, &failed}, {r.never, &never}, {r.always, &always}, {r.excusedButFires, &stale}} {
			if x.s != "" {
				*x.out = append(*x.out, x.s)
			}
		}
	}
	report := func(what string, ids []string) {
		if len(ids) == 0 {
			return
		}
		sort.Strings(ids)
		t.Errorf("%d %s:\n  %s", len(ids), what, strings.Join(ids, "\n  "))
	}
	report("conditions error", failed)
	report("conditions hold on none of the bars checked", never)
	report("conditions hold on every bar checked", always)
	report("conditions excused as never holding now hold: take them out of uiConditionsNeverHold", stale)
}

// holdCount evaluates expression with `load` bars up to each of the last `ends`
// bars of each series (-1, or more than a full window reaches: every bar a full
// window reaches) and counts the bars it held on. It stops at the first error.
func holdCount(ev *Evaluator, series []*indicator.OHLCV, expression string, ends, load int) (held, checked int, err error) {
	for _, d := range series {
		n := d.Len()
		first := n - ends + 1
		if ends < 0 || first < load {
			first = load
		}
		for end := first; end <= n; end++ {
			got, err := ev.EvalCondition(window(d, end-load, end), expression, nil)
			if err != nil {
				return held, checked, err
			}
			checked++
			if got {
				held++
			}
		}
	}
	return held, checked, nil
}

// Open in Charts draws what Charts has no indicator of its own for as the Alert indicator: the expression is computed
// by PriceService.ComputeSeries (apps/grpc/price_service/compute_series.go computeOne) on the chart's bars. Each one
// the hand-off writes for a condition here is computed the same way, and goes where the engine says its numbers belong:
// on the candles (alertexprprice) only when they are in price units.
func TestUIConditionsAlertIndicatorsCompute(t *testing.T) {
	raw, err := os.ReadFile("testdata/ui_conditions.json")
	if err != nil {
		t.Fatal(err)
	}
	var f uiConditionsFile
	if err := json.Unmarshal(raw, &f); err != nil {
		t.Fatal(err)
	}
	_, series := loadVizParity(t)
	data := series[0]
	ev := NewEvaluator(indicator.NewDefaultRegistry())
	n := 0
	for _, c := range f.Conditions {
		for _, a := range c.AlertIndicators {
			n++
			where := c.ID + ": " + a.Expr
			op, err := ParseWholeOperand(a.Expr)
			switch {
			case err != nil:
				t.Errorf("%s: the engine can't read it: %v", where, err)
				continue
			case op.ArithOp != "" || op.IsNum || op.Specifier != -1:
				t.Errorf("%s: not one series (arithmetic, a number or an index)", where)
				continue
			case nestedTimeframe(op) != "":
				t.Errorf("%s: reads _%s bars, which a chart doesn't send", where, nestedTimeframe(op))
				continue
			}
			vals, err := ev.ComputeOperandSeries(data, op, nil)
			if err != nil {
				t.Errorf("%s: %v", where, err)
				continue
			}
			if len(vals) != data.Len() {
				t.Errorf("%s: %d values for %d bars", where, len(vals), data.Len())
			}
			if pane, _ := PaneFor(op.Indicator); (pane == "price") != a.OnPrice {
				t.Errorf("%s: the hand-off puts it %s, the engine's pane is %q", where, map[bool]string{true: "on the candles", false: "in a pane"}[a.OnPrice], pane)
			}
		}
	}
	// 86 since one-indicator-library step 3 part 3b, when the engine's own indicators became Charts' (events, sides and
	// what Charts has no line for are left).
	if n < 60 {
		t.Fatalf("only %d Alert indicators in testdata/ui_conditions.json", n)
	}
}

// nestedTimeframe is the first `_<tf>` suffix in the operand or one nested in it.
func nestedTimeframe(op *Operand) string {
	if op == nil {
		return ""
	}
	if op.Timeframe != "" {
		return op.Timeframe
	}
	for _, v := range op.Params {
		if inner, ok := v.(*Operand); ok {
			if tf := nestedTimeframe(inner); tf != "" {
				return tf
			}
		}
	}
	return ""
}
