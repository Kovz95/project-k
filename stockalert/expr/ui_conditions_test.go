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
}

// Conditions allowed to hold on none of the bars checked, and why. A new entry
// needs a reason a reader can check.
var uiConditionsNeverHold = map[string]string{
	"price/price_equals": "the close exactly 100.00",
	"kalman_roc_stoch/krs_above_60": "the line is (ROC% + Stochastic %D) ÷ 2, so above 60 needs a 9-bar rise of over 20% " +
		"at the top of the range; the test's series peak at 59",
}

// Conditions allowed to hold on every bar checked, and why.
var uiConditionsAlwaysHold = map[string]string{}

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
	for _, c := range f.Conditions {
		seen[c.ID] = true
	}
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
				ends := uiConditionsEnds
				if uiConditionsRare[c.ID] != "" {
					ends = -1
				}
				held, checked, err := holdCount(ev, series, c.Expression, ends)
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

// holdCount evaluates expression with uiConditionsLoad bars up to each of the last
// `ends` bars of each series (-1: every bar a full window reaches) and counts the
// bars it held on. It stops at the first error.
func holdCount(ev *Evaluator, series []*indicator.OHLCV, expression string, ends int) (held, checked int, err error) {
	for _, d := range series {
		n := d.Len()
		first := n - ends + 1
		if ends < 0 {
			first = uiConditionsLoad
		}
		for end := first; end <= n; end++ {
			got, err := ev.EvalCondition(window(d, end-uiConditionsLoad, end), expression, nil)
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
