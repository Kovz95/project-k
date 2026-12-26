package alert

import (
	"fmt"
	"math"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	"stockalert/indicator"
)

// falling is a price that slides far enough for RSI(14) to stay under 30.
func dated(closes []float64) *indicator.OHLCV {
	d := &indicator.OHLCV{}
	day := time.Date(2026, 1, 5, 0, 0, 0, 0, time.UTC)
	for i, c := range closes {
		d.Open, d.High, d.Low, d.Close = append(d.Open, c), append(d.High, c*1.01), append(d.Low, c*0.99), append(d.Close, c)
		d.Volume = append(d.Volume, 1e6)
		d.Dates = append(d.Dates, formatBarDate(day.AddDate(0, 0, i), true))
	}
	return d
}

func slide(flat, down int) []float64 {
	var out []float64
	px := 100.0
	for i := 0; i < flat; i++ {
		out = append(out, px+float64(i%2))
	}
	for i := 0; i < down; i++ {
		px *= 0.985
		out = append(out, px)
	}
	return out
}

func TestCheckerRecordsTheSideThatFired(t *testing.T) {
	ch := NewChecker(nil, indicator.NewDefaultRegistry())
	a := alertOf("1d", "OR", `["rsi(14)[-1] < 30", "rsi(14)[-1] > 70"]`)
	a.Ticker = pgtype.Text{String: "PLD", Valid: true}
	ch.cache.Set("PLD", "daily", dated(slide(60, 12)))
	if r := ch.checkSingleAlert(nil, a, "daily"); !r.Triggered {
		t.Fatalf("didn't trigger: %+v", r)
	}
	if len(ch.deferredSignals) != 1 {
		t.Fatalf("recorded %+v", ch.deferredSignals)
	}
	f := ch.deferredSignals[0]
	if f.Condition != "rsi(14)[-1] < 30" || f.Timeframe != "daily" || f.Ticker != "PLD" {
		t.Errorf("recorded %+v", f)
	}
	if math.IsNaN(f.Reading) || f.Reading >= 30 {
		t.Errorf("reading %v", f.Reading)
	}
	if !f.Held {
		t.Error("twelve down days in, it was already under 30 the day before")
	}
	if !f.FiredAt.Equal(ch.deferredAudits[0].Timestamp) {
		t.Error("the signal and its audit row carry different times, so they can't be matched")
	}
}

func TestHeldIsFalseOnTheFirstBar(t *testing.T) {
	eval := NewEvaluator(indicator.NewDefaultRegistry())
	a := alertOf("1d", "OR", `["rsi(14)[-1] < 30", "rsi(14)[-1] > 70"]`)
	a.Ticker = pgtype.Text{String: "PLD", Valid: true}
	closes := slide(60, 12)
	var seen []string
	for end := 61; end <= len(closes); end++ {
		view := map[string]*indicator.OHLCV{"daily": dated(closes[:end])}
		ok, _, err := eval.EvaluateAlertDiag(view["daily"], a.Conditions, "OR", "PLD")
		if err != nil {
			t.Fatal(err)
		}
		if ok {
			seen = append(seen, fmt.Sprint(eval.FiredSignals(a, view, "daily")[0].Held))
		}
	}
	if len(seen) < 2 || seen[0] != "false" || seen[1] != "true" {
		t.Errorf("held on each trigger in turn: %v", seen)
	}
}

func TestATriggerIsNeverWithoutASignal(t *testing.T) {
	eval := NewEvaluator(indicator.NewDefaultRegistry())
	// A condition neither side of which is true on this view: still one signal.
	a := alertOf("1wk", "", `["harsi_flip(period=14, smoothing=1)[-1] > 0"]`)
	a.Ticker = pgtype.Text{String: "PLD", Valid: true}
	flat := make([]float64, 80)
	for i := range flat {
		flat[i] = 50
	}
	got := eval.FiredSignals(a, map[string]*indicator.OHLCV{"weekly": dated(flat)}, "weekly")
	if len(got) != 1 || got[0].Condition != "harsi_flip(period=14, smoothing=1)[-1] > 0" {
		t.Errorf("got %+v", got)
	}
}

func TestPairKeepsBothLegs(t *testing.T) {
	eval := NewEvaluator(indicator.NewDefaultRegistry())
	a := alertOf("1d", "", `["rsi(14)[-1] < 30"]`)
	a.IsRatio = pgtype.Bool{Bool: true, Valid: true}
	a.Ticker1, a.Ticker2 = pgtype.Text{String: "PLD", Valid: true}, pgtype.Text{String: "BXP", Valid: true}
	got := eval.FiredSignals(a, map[string]*indicator.OHLCV{"daily": dated(slide(60, 12))}, "daily")
	if len(got) != 1 || got[0].Ticker != "PLD" || got[0].Ticker2 != "BXP" {
		t.Errorf("got %+v", got)
	}
}
