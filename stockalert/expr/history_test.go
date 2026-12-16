package expr

import (
	"testing"

	"stockalert/indicator"
)

func TestResponseAnalogPositionalParams(t *testing.T) {
	op, err := ParseOperand("ind_response_pctile(harsi_rsi(14), 1250, 8)[-1]")
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := op.Params["input"].(*Operand); !ok {
		t.Fatalf("input not mapped to nested operand: %#v", op.Params)
	}
	if h, _ := op.Params["history"].(int); h != 1250 {
		if hf, _ := op.Params["history"].(float64); hf != 1250 {
			t.Fatalf("history = %#v, want 1250", op.Params["history"])
		}
	}
	if r, ok := op.Params["reversal"]; !ok {
		t.Fatalf("reversal missing: %#v", op.Params)
	} else if rf, _ := r.(float64); rf != 8 {
		if ri, _ := r.(int); ri != 8 {
			t.Fatalf("reversal = %#v, want 8", r)
		}
	}
}

func TestRequiredHistoryBars(t *testing.T) {
	cases := []struct {
		conds []string
		want  int
	}{
		{[]string{"rsi(14)[-1] < 30"}, 0},
		{[]string{"ind_response_pctile(harsi_rsi(14))[-1] < 20"}, DefaultHistoryBars},
		{[]string{"ind_response_pctile(harsi_rsi(14), 1250)[-1] < 20", "ind_leg_move(rsi(14), history=300)[-1] > 5"}, 1250},
		{[]string{"ind_leg_analogs(rsi(14), 800)[-1] >= 5 and rsi(14)[-1] < 50"}, 800},
		{[]string{"ind_leg_price_pct(rsi(14), 600)[-1] - ind_leg_price_pct(rsi(14), 700)[-1] > 0"}, 700},
		// Charts' ports that reach back further than an ordinary load: a daily year, or the weights' width.
		{[]string{"trend_template()[-1] >= 7"}, 252},
		{[]string{"trend_template('weekly')[-1] >= 7"}, 52},
		{[]string{"trend_template(frame='daily', slope_months=3)[-1] >= 7"}, 263},
		{[]string{"frac_diff(0.4)[-1] > 0"}, 282},
		{[]string{"rsi(14)[-1] < 30 and frac_diff(d=0.1)[-1] > 0"}, 503},
		{[]string{"sma(20, input=frac_diff(1))[-1] > 0"}, 2},
		{[]string{"frac_diff(0.4)[-1] > 0", "ind_response_pctile(harsi_rsi(14), 250)[-1] < 20"}, 282},
	}
	for _, c := range cases {
		if got := RequiredHistoryBars(c.conds); got != c.want {
			t.Errorf("RequiredHistoryBars(%v) = %d, want %d", c.conds, got, c.want)
		}
	}
}

func TestResponseAnalogEvaluates(t *testing.T) {
	// Smoke: nested input resolves and the full family evaluates without error
	// on a plain series (NaN comparisons are false, never errors).
	n := 400
	d := &indicator.OHLCV{
		Open: make([]float64, n), High: make([]float64, n), Low: make([]float64, n),
		Close: make([]float64, n), Volume: make([]float64, n),
	}
	for i := 0; i < n; i++ {
		v := 100 + 10*float64((i/20)%2) + float64(i%7)
		d.Open[i], d.High[i], d.Low[i], d.Close[i], d.Volume[i] = v, v+1, v-1, v, 1000
	}
	eval := NewEvaluator(indicator.NewDefaultRegistry())
	for _, cond := range []string{
		"ind_response_pctile(rsi(14), 300)[-1] < 20",
		"ind_response_ratio(rsi(14), 300)[-1] < 0.5",
		"ind_leg_price_pct(rsi(14), 300)[-1] < 1",
		"ind_leg_move(rsi(14), 300)[-1] > 1",
		"ind_leg_bars(rsi(14), 300)[-1] >= 0",
		"ind_leg_dir(rsi(14), 300)[-1] != 0",
		"ind_leg_analogs(rsi(14), 300)[-1] >= 0",
	} {
		if _, err := eval.EvalCondition(d, cond, nil); err != nil {
			t.Errorf("%s: %v", cond, err)
		}
	}
}
