package expr

import (
	"math"
	"testing"

	"stockalert/indicator"
)

func TestExplainCondition(t *testing.T) {
	eval := NewEvaluator(indicator.NewDefaultRegistry())
	data := testOHLCV(30) // close[i] = 101 + 0.5i: close[-1] = 115.5, close[-2] = 115

	cases := []struct {
		name string
		cond string
		met  bool
		want []ComparisonValues
	}{
		{
			name: "indicator against a literal",
			cond: "Close[-1] > 100",
			met:  true,
			want: []ComparisonValues{{Op: ">", Left: 115.5, Right: 100, RightLiteral: true}},
		},
		{
			name: "two computed sides",
			cond: "sma(5)[-1] < Close[-1]", // mean(113.5..115.5) = 114.5
			met:  true,
			want: []ComparisonValues{{Op: "<", Left: 114.5, Right: 115.5}},
		},
		{
			name: "arithmetic side resolves to its scalar",
			cond: "close[-1] - close[-2] > 1",
			met:  false,
			want: []ComparisonValues{{Op: ">", Left: 0.5, Right: 1, RightLiteral: true}},
		},
		{
			name: "literal on the left",
			cond: "120 > Close[-1]",
			met:  true,
			want: []ComparisonValues{{Op: ">", Left: 120, Right: 115.5, LeftLiteral: true}},
		},
		{
			name: "catalog expansion with two comparisons",
			cond: "price_cross_above_ma: 5", // (close[-1] > sma(5)[-1]) and (close[-2] <= sma(5)[-2])
			met:  false,
			want: []ComparisonValues{
				{Op: ">", Left: 115.5, Right: 114.5},
				{Op: "<=", Left: 115, Right: 114},
			},
		},
		{
			name: "and does not short-circuit",
			cond: "(Close[-1] < 0) and (Close[-1] > 0)",
			met:  false,
			want: []ComparisonValues{
				{Op: "<", Left: 115.5, Right: 0, RightLiteral: true},
				{Op: ">", Left: 115.5, Right: 0, RightLiteral: true},
			},
		},
		{
			name: "or",
			cond: "(Close[-1] < 0) or (Close[-1] > 0)",
			met:  true,
			want: []ComparisonValues{
				{Op: "<", Left: 115.5, Right: 0, RightLiteral: true},
				{Op: ">", Left: 115.5, Right: 0, RightLiteral: true},
			},
		},
	}
	for _, tc := range cases {
		met, vals, err := eval.ExplainCondition(data, tc.cond, nil)
		if err != nil {
			t.Errorf("%s: %v", tc.name, err)
			continue
		}
		if met != tc.met {
			t.Errorf("%s: met = %v, want %v", tc.name, met, tc.met)
		}
		if len(vals) != len(tc.want) {
			t.Errorf("%s: values = %+v, want %+v", tc.name, vals, tc.want)
			continue
		}
		for i := range vals {
			if !sameValues(vals[i], tc.want[i]) {
				t.Errorf("%s: values[%d] = %+v, want %+v", tc.name, i, vals[i], tc.want[i])
			}
		}
		// Display must never disagree with the firing decision.
		if fired, err := eval.EvalCondition(data, tc.cond, nil); err != nil || fired != met {
			t.Errorf("%s: EvalCondition = %v, %v; ExplainCondition met = %v", tc.name, fired, err, met)
		}
	}
}

func TestExplainCondition_NaNSide(t *testing.T) {
	eval := NewEvaluator(indicator.NewDefaultRegistry())
	met, vals, err := eval.ExplainCondition(testOHLCV(30), "Close[-40] > 1", nil)
	if err != nil {
		t.Fatal(err)
	}
	if met || len(vals) != 1 || !math.IsNaN(vals[0].Left) || vals[0].Right != 1 {
		t.Errorf("met=%v values=%+v, want false with a NaN left side", met, vals)
	}
}

func TestExplainCondition_CrossTimeframe(t *testing.T) {
	eval := NewEvaluator(indicator.NewDefaultRegistry())
	daily := ohlcvFromClose([]string{"2024-01-08", "2024-01-09"}, []float64{10, 12})
	weekly := ohlcvFromClose([]string{"2024-01-05"}, []float64{11})
	ctx := crossTFCtx(map[string]*indicator.OHLCV{"daily": daily, "weekly": weekly})

	met, vals, err := eval.ExplainCondition(daily, "Close[-1] > Close_weekly[-1]", ctx)
	if err != nil {
		t.Fatal(err)
	}
	if !met || len(vals) != 1 || vals[0].Left != 12 || vals[0].Right != 11 {
		t.Errorf("met=%v values=%+v, want 12 > 11 (the week ending 2024-01-05)", met, vals)
	}
}

func TestExplainCondition_ParseError(t *testing.T) {
	eval := NewEvaluator(indicator.NewDefaultRegistry())
	if _, _, err := eval.ExplainCondition(testOHLCV(30), "not a condition", nil); err == nil {
		t.Error("an unparseable condition must return an error")
	}
}

func sameValues(a, b ComparisonValues) bool {
	near := func(x, y float64) bool { return math.Abs(x-y) < 1e-9 }
	return a.Op == b.Op && near(a.Left, b.Left) && near(a.Right, b.Right) &&
		a.LeftLiteral == b.LeftLiteral && a.RightLiteral == b.RightLiteral
}
