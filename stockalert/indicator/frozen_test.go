package indicator

import (
	"math"
	"sort"
	"strings"
	"testing"
)

// realOnFrozen: functions whose reading on a frozen price is real, with why. Every other function must have no reading
// there (frozen.go). A new function fails TestFrozenPriceHasNoMadeUpReading until it is in frozenRules or here.
var realOnFrozen = map[string]string{}

func init() {
	add := func(why string, names string) {
		for _, n := range strings.Fields(names) {
			realOnFrozen[n] = why
		}
	}
	add("an average, band, channel or fit of a frozen price is the price", `alma bbands dema donchian_basis
		donchian_lower donchian_upper ema frama hma ichimoku_base ichimoku_cloud_bottom ichimoku_cloud_top
		ichimoku_conversion ichimoku_lagging ichimoku_span_a ichimoku_span_b kalman kama keltner_lower keltner_middle
		keltner_upper linear_reg lsma ma_slope_curve_ma mcginley percentile rma rolling_median slsma sma t3 tema trima
		vidya vwap vwma wma zlema highest lowest abs frac_diff supertrend_line supertrend_upper trend_magic sar
		anchored_vwap`)
	add("a change, spread, slope, deviation or range of a frozen price is 0", `atr natr bb_width change mom roc slope
		slope_ema slope_hma slope_sma linear_reg_slope reg_slope reg_residual macd macd_histogram macd_line macd_signal
		macd_sr_line macd_sr_signal ppo trix ewo coppock elder_bear elder_bull chaikin_osc cmf klinger klinger_signal
		ma_distance_pct ma_slope_curve_slope ma_slope_curve_curve mad stddev hist_vol drawdown donchian_width
		pctl_dispersion squeeze_momentum obv_macd entropy`)
	add("an event that doesn't happen on a frozen price reads 0", `auto_trendline_break_down auto_trendline_break_up
		auto_trendline_cross_any auto_trendline_cross_lower auto_trendline_cross_upper auto_trendline_new
		auto_trendline_resistance_changed auto_trendline_support_changed cross crossover crossunder rising falling
		converging ma_slope_curve_bend_dn ma_slope_curve_bend_up ma_slope_curve_early_dn ma_slope_curve_early_up
		ma_slope_curve_turn_dn ma_slope_curve_turn_up macd_sr_break_down macd_sr_break_up macd_sr_new_level
		macd_sr_new_resistance macd_sr_new_support pivot_sr pivot_sr_crossover pivot_sr_proximity td_setup td_countdown
		td_perfection td_combo ha_flip cusum_mean base_break trendlines_v2_break_up trendlines_v2_break_down`)
	add("a count, level, direction or leg set before the freeze holds", `ad obv streak bars_since supertrend
		trend_magic_signal trend_template ind_leg_analogs ind_leg_bars ind_leg_dir ind_leg_move ind_leg_price_pct
		ind_response_pctile ind_response_ratio macd_sr_resistance macd_sr_resistance_count macd_sr_resistance_dist
		macd_sr_support macd_sr_support_count macd_sr_support_dist tdst_resistance tdst_support ichimoku_cloud_signal`)
	add("a base is a box of real closes: a price frozen inside it stays in it, so many bars, so far from each edge "+
		"(a window of only the frozen price is no base: its box has no height)", `base_open base_bars base_top_pct base_bottom_pct`)
	add("a Kalman trend closes in on a frozen price and its slope on 0, and its bands narrow: the filter's real reading",
		`kalman_trend kalman_trend_upper kalman_trend_lower kalman_trend_slope`)
	add("a major level is a price the stock turned at before, or a record: a frozen close is really that far from it",
		`major_support_pct major_resistance_pct major_updown`)
	add("a Heikin-Ashi candle keeps the last move's colour: its open trails toward a frozen price and never reaches it, "+
		"as Charts draws it", `ha_color ha_streak`)
	add("the stop's side settles after at most one reversal: the stop then creeps toward the price and never touches it",
		`sar_trend`)
}

// frozenBars moves for `moving` bars, then holds one price (open = high = low = close) for `frozen` bars. Its bars are
// weekdays (Days), for the functions that read the bars' dates (harsi_week_decile).
func frozenBars(moving, frozen int, volume float64) *OHLCV {
	d := &OHLCV{}
	p, day := 50.0, 16440.0 // 2015-01-05, a Monday
	for i := 0; i < moving+frozen; i++ {
		d.Days = append(d.Days, day)
		if day++; int(day+4)%7 == 6 { // 1970-01-01 was a Thursday: day+4 ≡ 6 is a Saturday
			day += 2
		}
		o := p
		if i < moving {
			p *= 1 + 0.02*math.Sin(float64(i)/4) + 0.01*math.Cos(float64(i)/9)
			d.Open = append(d.Open, o)
			d.High = append(d.High, math.Max(o, p)*1.01)
			d.Low = append(d.Low, math.Min(o, p)*0.99)
			d.Close = append(d.Close, p)
			d.Volume = append(d.Volume, 5000+100*math.Sin(float64(i)))
			continue
		}
		d.Open, d.High, d.Low, d.Close = append(d.Open, p), append(d.High, p), append(d.Low, p), append(d.Close, p)
		d.Volume = append(d.Volume, volume)
	}
	return d
}

// Every registered function, at its defaults, on a price frozen for 600 bars (with and without volume): from 300 bars
// into the freeze, past every window, it has no reading, or it is listed as real.
func TestFrozenPriceHasNoMadeUpReading(t *testing.T) {
	const moving, frozen = 400, 600
	r := NewDefaultRegistry()
	names := r.Names()
	sort.Strings(names)
	seen := map[string]bool{}
	for _, vol := range []float64{0, 1000} {
		d := frozenBars(moving, frozen, vol)
		for _, n := range names {
			v, err := callSafely(r.MustGet(n), d, map[string]interface{}{})
			if err != nil || len(v) != d.Len() {
				continue // needs a nested input or settings: read through what it reads
			}
			reading := false
			for i := moving + 300; i < len(v); i++ {
				if !math.IsNaN(v[i]) {
					reading = true
					break
				}
			}
			if reading {
				seen[n] = true
			}
			_, listed := realOnFrozen[n]
			rule, ruled := frozenRules[n]
			if ruled && rule.inputs == frozenZeroVolume && vol != 0 {
				ruled = false // a frozen price that still trades has a volume ratio: 1
				listed = true
			}
			switch {
			case reading && ruled:
				t.Errorf("%s (volume %v): has a reading on a frozen price, though frozenRules lists it: is its window right?", n, vol)
			case reading && !listed:
				t.Errorf("%s (volume %v): reads %g on a frozen price. If that is 0 ÷ 0, add it to frozenRules (frozen.go) "+
					"with its window; if the value is real, list it in realOnFrozen with why", n, vol, v[len(v)-1])
			}
		}
	}
	for n := range realOnFrozen {
		if _, ok := r.Get(n); !ok {
			t.Errorf("realOnFrozen lists %s, which isn't registered", n)
		} else if !seen[n] {
			t.Errorf("realOnFrozen lists %s, which has no reading on a frozen price: take it off", n)
		}
	}
}

// The rule changes only frozen bars: on every other bar a listed function gives its own value, to the bit. The bars
// hold short still spells (2 to 6 bars) inside moving ones, and one long freeze.
func TestFrozenRuleTouchesOnlyFrozenBars(t *testing.T) {
	d := frozenBars(500, 0, 0)
	for _, at := range []int{60, 120, 200, 260, 330} { // still spells, shorter than most windows
		for k := 1; k <= 2+at%5; k++ {
			d.Open[at+k], d.High[at+k], d.Low[at+k], d.Close[at+k] = d.Open[at], d.High[at], d.Low[at], d.Close[at]
		}
	}
	long := frozenBars(0, 300, 0)
	for i := range long.Close {
		long.Close[i] = d.Close[499]
	}
	d.Open, d.High, d.Low, d.Close, d.Volume = append(d.Open, long.Close...), append(d.High, long.Close...),
		append(d.Low, long.Close...), append(d.Close, long.Close...), append(d.Volume, long.Volume...)
	// and moving again
	more := frozenBars(200, 0, 0)
	for i := range more.Close {
		f := d.Close[len(d.Close)-1] / 50
		d.Open, d.High, d.Low, d.Close = append(d.Open, more.Open[i]*f), append(d.High, more.High[i]*f), append(d.Low, more.Low[i]*f), append(d.Close, more.Close[i]*f)
		d.Volume = append(d.Volume, more.Volume[i])
	}

	r, base := NewDefaultRegistry(), newBaseRegistry()
	for name, rule := range frozenRules {
		p := map[string]interface{}{}
		got, err := callSafely(r.MustGet(name), d, p)
		if err != nil {
			t.Errorf("%s: %v", name, err)
			continue
		}
		want, _ := callSafely(base.MustGet(name), d, p)
		run := frozenRun(rule.inputs, d, p)
		window := max(rule.window(p), 2)
		blanked, kept := 0, 0
		for i := range got {
			if run[i] >= window {
				if !math.IsNaN(got[i]) {
					t.Errorf("%s: bar %d is in a frozen window but reads %g", name, i, got[i])
				}
				blanked++
				continue
			}
			kept++
			if math.Float64bits(got[i]) != math.Float64bits(want[i]) && !(math.IsNaN(got[i]) && math.IsNaN(want[i])) {
				t.Errorf("%s: bar %d moved, yet reads %g, not its own %g", name, i, got[i], want[i])
				break
			}
		}
		if blanked < 300-window || kept < 600 {
			t.Errorf("%s: %d bars blanked and %d kept: expected the long freeze blanked and the rest kept", name, blanked, kept)
		}
	}
}

// The trial's case (reit-viz/docs/one-indicator-library-plan.md §2.3): after 208 frozen sessions RSI(7) read 0. It has
// no reading from the 8th equal close, and one again on the first move.
func TestFrozenRSIHasNoReading(t *testing.T) {
	d := frozenBars(300, 208, 0)
	d.Close = append(d.Close, d.Close[len(d.Close)-1]*0.97)
	d.Open, d.High, d.Low, d.Volume = append(d.Open, d.Close[len(d.Close)-2]), append(d.High, d.Close[len(d.Close)-2]),
		append(d.Low, d.Close[len(d.Close)-1]), append(d.Volume, 1000)
	v, err := NewDefaultRegistry().MustGet("rsi")(d, map[string]interface{}{"timeperiod": 7})
	if err != nil {
		t.Fatal(err)
	}
	if math.IsNaN(v[300+5]) {
		t.Errorf("6 bars into the freeze RSI(7) has no reading: 7 changes are needed")
	}
	for i := 300 + 7; i < 300+208; i++ {
		if !math.IsNaN(v[i]) {
			t.Fatalf("bar %d, %d bars into the freeze: RSI(7) reads %g", i, i-300+1, v[i])
		}
	}
	if last := v[len(v)-1]; math.IsNaN(last) || last > 5 {
		t.Errorf("the first move after the freeze, down 3%%: RSI(7) reads %g, expected near 0", last)
	}
}
