package alert

import (
	"math"
	"math/rand"
	"reflect"
	"sort"
	"testing"

	"github.com/jackc/pgx/v5/pgtype"

	db "stockalert/database/generated"
	"stockalert/expr"
	"stockalert/indicator"
)

func alertOf(tf, logic, conditions string) *db.Alert {
	return &db.Alert{
		Timeframe:        pgtype.Text{String: tf, Valid: true},
		CombinationLogic: pgtype.Text{String: logic, Valid: logic != ""},
		Conditions:       []byte(conditions),
	}
}

func signalTexts(t *testing.T, a *db.Alert) []string {
	t.Helper()
	sigs, err := AlertSignals(a)
	if err != nil {
		t.Fatal(err)
	}
	var out []string
	for _, s := range sigs {
		out = append(out, s.Timeframe+"|"+s.Condition)
	}
	return out
}

func TestAlertSignals(t *testing.T) {
	for _, tc := range []struct {
		name             string
		tf, logic, conds string
		want             []string
	}{
		{"oversold or overbought", "1d", "OR", `["rsi(14)[-1] < 30", "rsi(14)[-1] > 70"]`,
			[]string{"daily|rsi(14)[-1] < 30", "daily|rsi(14)[-1] > 70"}},
		{"HARSI flip either way", "1wk", "AND", `["harsi_flip(period=14, smoothing=1)[-1] > 0"]`,
			[]string{"weekly|harsi_flip(period=14, smoothing=1)[-1] == 2", "weekly|harsi_flip(period=14, smoothing=1)[-1] == 1"}},
		{"both must hold", "1h", "AND", `["Close[-1] > ema(20)[-1]", "rsi(14)[-1] < 40"]`,
			[]string{"hourly|(Close[-1] > ema(20)[-1]) and (rsi(14)[-1] < 40)"}},
		{"numbered logic", "1d", "1 AND (2 OR 3)", `["a(1)[-1] > 1", "b(1)[-1] > 2", "c(1)[-1] > 3"]`,
			[]string{"daily|(a(1)[-1] > 1) and ((b(1)[-1] > 2) or (c(1)[-1] > 3))"}},
		{"spacing and case of logic", "1d", "or", `["rsi(14)[-1]  <  30", "rsi(14)[-1] < 30"]`,
			[]string{"daily|rsi(14)[-1] < 30"}},
	} {
		if got := signalTexts(t, alertOf(tc.tf, tc.logic, tc.conds)); !reflect.DeepEqual(got, tc.want) {
			t.Errorf("%s:\n got %q\nwant %q", tc.name, got, tc.want)
		}
	}
}

func TestMixedTimeframeAlertIsOneSignal(t *testing.T) {
	a := alertOf("1d", "", `[]`)
	a.MixedTimeframeParams = []byte(`{"timeframe_groups":[{"timeframe":"1wk","combination_logic":"AND","conditions":["Close[-1] > ema(20)[-1]"]},{"timeframe":"1d","conditions":["rsi(14)[-1] < 40"]}],"inter_group_logic":"AND"}`)
	sigs, err := AlertSignals(a)
	if err != nil || len(sigs) != 1 || !sigs[0].Mixed {
		t.Fatalf("got %+v, %v", sigs, err)
	}
	if want := "[weekly] Close[-1] > ema(20)[-1] and [daily] rsi(14)[-1] < 40"; sigs[0].Condition != want {
		t.Errorf("got %q", sigs[0].Condition)
	}
	if r := DefaultRead(sigs[0].Condition); r != ReadUp {
		t.Errorf("an oversold dip in an uptrend reads %q", r)
	}
}

func TestSplitSides(t *testing.T) {
	up, down := " and (Close[-1] > Close[-2])", " and (Close[-1] < Close[-2])"
	for _, tc := range []struct {
		in   string
		want []string
	}{
		{"harsi_flip(14)[-1] == 2", []string{"harsi_flip(14)[-1] == 2"}},
		{"harsi_charts_flip(14)[-1] != 0", []string{"harsi_charts_flip(14)[-1] == 2", "harsi_charts_flip(14)[-1] == 1"}},
		{"cross(ema(10), sma(50))[-1] == 1", []string{"crossover(ema(10), sma(50))[-1] == 1", "crossunder(ema(10), sma(50))[-1] == 1"}},
		{"crossover(rsi(14), 30)[-1] == 1", []string{"crossover(rsi(14), 30)[-1] == 1"}},
		{"auto_trendline_cross_any(length=10)[-1] == 1", []string{"(auto_trendline_cross_any(length=10)[-1] == 1)" + up, "(auto_trendline_cross_any(length=10)[-1] == 1)" + down}},
		{"auto_trendline_new(length=10)[-1] == 1", []string{"auto_trendline_new(length=10)[-1] == 1"}},
		{"macd_sr_new_level()[-1] == 1", []string{"macd_sr_new_support()[-1] == 1", "macd_sr_new_resistance()[-1] == 1"}},
		{"pivot_sr(left_bars=5)[-1] != 0", []string{"(pivot_sr(left_bars=5)[-1] != 0) and (pivot_sr(left_bars=5)[-1] > 0)", "(pivot_sr(left_bars=5)[-1] != 0) and (pivot_sr(left_bars=5)[-1] < 0)"}},
		{"pivot_sr(left_bars=5)[-1] == -1", []string{"pivot_sr(left_bars=5)[-1] == -1"}},
		{"supertrend(period=10)[-1] != supertrend(period=10)[-2]", []string{"(supertrend(period=10)[-1] != supertrend(period=10)[-2]) and (supertrend(period=10)[-1] > 0)", "(supertrend(period=10)[-1] != supertrend(period=10)[-2]) and (supertrend(period=10)[-1] < 0)"}},
		{"td_setup()[-1] >= 9", []string{"td_setup()[-1] >= 9"}},
		{"(Close[-1] > sma(20)[-1] and Close[-2] <= sma(20)[-2]) or (Close[-1] < sma(20)[-1] and Close[-2] >= sma(20)[-2])", []string{"Close[-1] > sma(20)[-1] and Close[-2] <= sma(20)[-2]", "Close[-1] < sma(20)[-1] and Close[-2] >= sma(20)[-2]"}},
		{"abs(Close[-1] - sma(20)[-1]) < 2", []string{"abs(Close[-1] - sma(20)[-1]) < 2"}},
	} {
		if got := SplitSides(tc.in); !reflect.DeepEqual(got, tc.want) {
			t.Errorf("%s\n got %q\nwant %q", tc.in, got, tc.want)
		}
	}
}

func TestDefaultRead(t *testing.T) {
	for cond, want := range map[string]string{
		"rsi(14)[-1] < 30": ReadUp,
		"rsi(14)[-1] > 70": ReadDown,
		"rsi(14)[-1] > 50": ReadUp,
		"30 > rsi(14)[-1]": ReadUp,
		"harsi_flip(period=14, smoothing=1)[-1] == 2":              ReadUp,
		"harsi_flip(period=14, smoothing=1)[-1] == 1":              ReadDown,
		"Close[-1] > sma(200)[-1]":                                 ReadUp,
		"Close[-1] < 12.5":                                         ReadDown,
		"ema(10)[-1] > ema(20)[-1]":                                ReadUp,
		"(Close[-1] > sma(20)[-1]) and (Close[-2] <= sma(20)[-2])": ReadUp,
		"macd_histogram()[-1] < 0":                                 ReadDown,
		"volume_ratio(20)[-1] > 2":                                 ReadNone,
		"atr(14)[-1] > 1":                                          ReadNone,
		"bb_percent_b(20, 2)[-1] < 0":                              ReadUp,
		"bb_percent_b(20, 2)[-1] > 1":                              ReadDown,
		"drawdown(252)[-1] < -20":                                  ReadNone,
		"vhf(28)[-1] > 0.35":                                       ReadNone,
		"minmax_norm(63)[-1] <= 20":                                ReadUp,
		"iqr_position(63)[-1] > 100":                               ReadDown,
		"rank_roc(63, 10)[-1] > 0":                                 ReadUp,
		"band_persistence(63, 20)[-1] >= 5":                        ReadNone,
		"reg_slope(63)[-1] > 0":                                    ReadUp,
		"reg_residual(63)[-1] < -5":                                ReadDown,
		"reg_r2(63)[-1] >= 0.7":                                    ReadNone,
		"hurst(252)[-1] > 0.5":                                     ReadNone,
		"half_life(126)[-1] < 20":                                  ReadNone,
		"autocorr(6, 63)[-1] < -0.26":                              ReadNone,
		"trend_template(frame='daily')[-1] >= 7":                   ReadUp,
		"trend_template('weekly')[-1] <= 2":                        ReadDown,
		"frac_diff(0.4)[-1] > 0":                                   ReadUp,
		"crossunder(rsi(14), 70)[-1] == 1":                         ReadDown,
		"supertrend(period=10)[-1] == -1":                          ReadDown,
		"(auto_trendline_cross_any(length=10)[-1] == 1) and (Close[-1] < Close[-2])": ReadDown,
		"auto_trendline_new(length=10)[-1] == 1":                                     ReadNone,
		"(rsi(14)[-1] < 30) and (Close[-1] < sma(200)[-1])":                          ReadNone,
	} {
		if got := DefaultRead(cond); got != want {
			t.Errorf("%s reads %q, want %q", cond, got, want)
		}
	}
}

// Each half of a split condition has to be something the evaluator can run, and
// together they have to be true exactly when the whole one is.
func TestSplitSidesCoverTheWholeCondition(t *testing.T) {
	data := walk(600)
	eval := expr.NewEvaluator(indicator.NewDefaultRegistry())
	for _, c := range []string{
		"harsi_flip(period=14, smoothing=1)[-1] > 0",
		"harsi_charts_flip(period=14)[-1] != 0",
		"pivot_sr(left_bars=5, right_bars=5)[-1] != 0",
		"supertrend(period=10)[-1] != supertrend(period=10)[-2]",
		"auto_trendline_cross_any(length=5)[-1] == 1",
		"cross(ema(5), sma(20))[-1] == 1",
		"macd_sr_new_level()[-1] == 1",
	} {
		sides := SplitSides(c)
		if len(sides) != 2 {
			t.Errorf("%s: %d sides", c, len(sides))
			continue
		}
		fired := 0
		for end := 120; end <= data.Len(); end++ {
			view := data.Slice(end)
			whole, err := eval.EvalCondition(view, c, nil)
			if err != nil {
				t.Fatalf("%s: %v", c, err)
			}
			n := 0
			for _, s := range sides {
				ok, err := eval.EvalCondition(view, s, nil)
				if err != nil {
					t.Fatalf("%s: %v", s, err)
				}
				if ok {
					n++
				}
			}
			if whole {
				fired++
			}
			if (whole && n != 1) || (!whole && n != 0) {
				t.Fatalf("%s at bar %d: whole %v, %d sides true", c, end, whole, n)
			}
		}
		if fired == 0 {
			t.Errorf("%s never fired, so this tested nothing", c)
		}
	}
}

// An indicator whose values are a handful of codes may be pointing two ways. Every
// one has to be listed: in sideRules, in eventReads, or below as one-sided.
func TestEveryCodedIndicatorHasASideRule(t *testing.T) {
	oneSided := map[string]string{
		"auto_trendline_resistance_changed": "a new high is drawn",
		"auto_trendline_support_changed":    "a new low is drawn",
		"harsi_charts_color":                "a state: 1 green, 0 red",
		"squeeze_on":                        "a state with no direction",
		"squeeze_off":                       "a state with no direction",
		"converging":                        "its own arguments say which side",
		"macd_sr_support_count":             "a count of levels",
		"macd_sr_resistance_count":          "a count of levels",
		"ind_leg_analogs":                   "a count of past moves",
		"ind_response_pctile":               "a percentile, few of them on made-up prices",
		"trend_template":                    "a count of criteria: more is up (higherIsUp)",
		"fib_nearest":                       "a level's ratio: which Fibonacci level is nearest, no direction",
		"base_open":                         "in a base or not: sideways, no direction (base_break says which way it ended)",
		"harsi_decile":                      "a rank of the HARSI RSI, 1 to 10: a level, as the RSI is (a condition on it says which end)",
		"major_support_pct":                 "a distance down to a level, in %: how far, not which way",
		"major_resistance_pct":              "a distance up to a level, in %: how far, not which way",
		"major_updown":                      "room up ÷ room down: a ratio of distances, a level as they are",
		"harsi_week_decile":                 "the last completed week's rank of the HARSI RSI, 1 to 10: a level, as harsi_decile",
		"trendlines_v2_support_pct":         "a distance down to a trendline, in %: how far, not which way",
		"trendlines_v2_resistance_pct":      "a distance up to a trendline, in %: how far, not which way",
	}
	data := walk(900)
	reg := indicator.NewDefaultRegistry()
	names := reg.Names()
	sort.Strings(names)
	for _, name := range names {
		if _, ok := sideRules[name]; ok {
			continue
		}
		if _, ok := eventReads[name]; ok {
			continue
		}
		if _, ok := oneSided[name]; ok {
			continue
		}
		fn, _ := reg.Get(name)
		series, err := fn(data, map[string]interface{}{})
		if err != nil {
			continue // needs arguments of its own
		}
		distinct := map[float64]bool{}
		for _, v := range series {
			if !math.IsNaN(v) && !math.IsInf(v, 0) {
				distinct[v] = true
			}
		}
		if len(distinct) > 1 && len(distinct) <= 10 {
			t.Errorf("%s returns only %d different values: say which way each points in sideRules (or list it as one-sided here)", name, len(distinct))
		}
	}
}

func walk(n int) *indicator.OHLCV {
	r := rand.New(rand.NewSource(7))
	d := &indicator.OHLCV{}
	px := 100.0
	for i := 0; i < n; i++ {
		open := px
		px *= 1 + r.NormFloat64()*0.02
		hi, lo := math.Max(open, px)*(1+r.Float64()*0.01), math.Min(open, px)*(1-r.Float64()*0.01)
		d.Open, d.High, d.Low, d.Close = append(d.Open, open), append(d.High, hi), append(d.Low, lo), append(d.Close, px)
		d.Volume = append(d.Volume, 1e6*(1+r.Float64()))
	}
	return d
}
