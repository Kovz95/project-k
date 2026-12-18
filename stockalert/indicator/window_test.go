package indicator

import (
	"fmt"
	"math"
	"math/rand"
	"slices"
	"testing"
)

// The window functions made faster for the WebAssembly build (window.go) give the numbers they gave before, bit for
// bit, on series made to catch them out: NaN gaps, ties on cent prices, flat stretches, a series through zero, an
// infinity, and every length from none to a long one. The old functions are in window_ref_test.go. The one
// thing allowed to differ is the sign of a zero reading where the window holds both −0 and +0: sort.Float64s leaves
// equal values in no set order, so which of the two the old code read was itself down to the sort.

func fastWindowSeries() map[string]*OHLCV {
	r := rand.New(rand.NewSource(7))
	walk := func(n int, step float64, round bool) []float64 {
		x, v := make([]float64, n), 100.0
		for i := range x {
			v *= 1 + (r.Float64()-0.5)*step
			x[i] = v
			if round {
				x[i] = math.Round(v*100) / 100
			}
		}
		return x
	}
	bars := func(c []float64) *OHLCV {
		d := &OHLCV{Open: make([]float64, len(c)), High: make([]float64, len(c)), Low: make([]float64, len(c)), Close: c, Volume: make([]float64, len(c))}
		for i, v := range c {
			k := r.Float64() * 0.02
			d.Open[i], d.High[i], d.Low[i], d.Volume[i] = v, v*(1+k), v*(1-k), 1000
			if r.Intn(40) == 0 {
				d.High[i] = math.NaN()
			}
		}
		return d
	}
	out := map[string]*OHLCV{}
	for _, n := range []int{0, 1, 2, 7, 49, 260} {
		out[fmt.Sprintf("walk%d", n)] = bars(walk(n, 0.04, false))
	}
	out["walk700"] = bars(walk(700, 0.04, false))
	out["cents"] = bars(walk(700, 0.03, true))
	flat := walk(700, 0.04, true)
	for i := 100; i < 700; i++ {
		if (i/37)%3 == 0 {
			flat[i] = flat[i-1] // flat stretches
		}
	}
	out["flat"] = bars(flat)
	gaps := walk(700, 0.04, false)
	for i := range gaps {
		if r.Intn(25) == 0 || (i >= 300 && i < 310) {
			gaps[i] = math.NaN()
		}
	}
	out["gaps"] = bars(gaps)
	zero := make([]float64, 700) // a spread through zero, with exact zeros and ties
	for i := range zero {
		zero[i] = math.Round((math.Sin(float64(i)/9)*3+(r.Float64()-0.5))*4) / 4
	}
	out["zero"] = bars(zero)
	inf := walk(400, 0.04, false)
	inf[200] = math.Inf(1)
	inf[260] = math.Inf(-1)
	out["inf"] = bars(inf)
	return out
}

type fastCase struct {
	name     string
	new, old IndicatorFunc
	params   []map[string]interface{}
}

func ps(kv ...interface{}) map[string]interface{} {
	m := map[string]interface{}{}
	for i := 0; i < len(kv); i += 2 {
		m[kv[i].(string)] = kv[i+1]
	}
	return m
}

func periods(key string, vs ...int) []map[string]interface{} {
	out := make([]map[string]interface{}, len(vs))
	for i, v := range vs {
		out[i] = ps(key, v)
	}
	return out
}

// runFast calls f, reporting a panic rather than dying of it: an infinite return sends Entropy's bin to NaN, which
// panicked before as it does now.
func runFast(f IndicatorFunc, d *OHLCV, p map[string]interface{}) (out []float64, err error, panicked bool) {
	defer func() {
		if recover() != nil {
			out, err, panicked = nil, nil, true
		}
	}()
	out, err = f(d, p)
	return out, err, false
}

func TestFastWindowsSameBits(t *testing.T) {
	cases := []fastCase{
		// E1's check (frozen.go) as it was, on one column and on several.
		{"rsi as registered", NewDefaultRegistry().MustGet("rsi"), refFrozen("rsi", RSI), periods("timeperiod", 0, 1, 2, 14, 699)},
		{"rsi of the high as registered", NewDefaultRegistry().MustGet("rsi"), refFrozen("rsi", RSI), []map[string]interface{}{ps("timeperiod", 3, "input", "High")}},
		{"cmo as registered", NewDefaultRegistry().MustGet("cmo"), refFrozen("cmo", Cmo), periods("timeperiod", 2, 14)},
		{"connors_rsi as registered", NewDefaultRegistry().MustGet("connors_rsi"), refFrozen("connors_rsi", ConnorsRSI), []map[string]interface{}{ps(), ps("rsi_period", 2, "rank_period", 20)}},
		{"harsi_rsi as registered", NewDefaultRegistry().MustGet("harsi_rsi"), refFrozen("harsi_rsi", HARSIRsi), periods("timeperiod", 2, 14)},
		{"highest", Highest, refHighest, periods("length", 0, 1, 2, 20, 252)},
		{"lowest", Lowest, refLowest, periods("length", 0, 1, 2, 20, 252)},
		{"drawdown", Drawdown, refDrawdown, periods("timeperiod", 2, 5, 252)},
		{"efficiency_ratio", EfficiencyRatio, refEfficiencyRatio, periods("timeperiod", 2, 10)},
		{"vhf", VHF, refVHF, periods("timeperiod", 2, 28)},
		{"minmax_norm", MinMaxNorm, refMinMaxNorm, periods("timeperiod", 2, 20, 63)},
		{"iqr_position", IQRPosition, refIQRPosition, periods("timeperiod", 5, 20, 63)},
		{"rank_roc", RankROC, refRankROC, []map[string]interface{}{ps("timeperiod", 5, "lookback", 1), ps("timeperiod", 63, "lookback", 10)}},
		{"pctl_dispersion", PctlDispersion, refPctlDispersion, []map[string]interface{}{
			ps("timeperiod", 5), ps("timeperiod", 63), ps("timeperiod", 20, "upper", 75, "lower", 25), ps("timeperiod", 20, "upper", 100, "lower", 0),
		}},
		{"band_persistence", BandPersistence, refBandPersistence, []map[string]interface{}{ps("timeperiod", 5), ps("timeperiod", 63, "pct", 20)}},
		{"reg_slope", RegSlope, refRegSlope, periods("timeperiod", 10, 63)},
		{"reg_r2", RegR2, refRegR2, periods("timeperiod", 10, 63)},
		{"reg_residual", RegResidual, refRegResidual, periods("timeperiod", 10, 63)},
		{"hurst", Hurst, refHurst, periods("timeperiod", 48, 60, 252)},
		{"half_life", HalfLife, refHalfLife, periods("timeperiod", 20, 126)},
		{"autocorr", Autocorr, refAutocorr, []map[string]interface{}{
			ps("lag", 1, "timeperiod", 11), ps("lag", 6, "timeperiod", 63), ps("source", "rsi", "lag", 6, "timeperiod", 63),
			ps("source", "rsi_change", "lag", 3, "timeperiod", 20, "rsi_period", 5),
		}},
		{"frac_diff", FracDiff, refFracDiff, []map[string]interface{}{ps("d", 0.4), ps("d", 0.1), ps("d", 1.0)}},
		{"rolling_median", RollingMedian, refRollingMedian, periods("timeperiod", 1, 2, 20)},
		{"mad", MAD, refMAD, periods("timeperiod", 1, 2, 20)},
		{"robust_zscore", RobustZScore, refRobustZScore, periods("lookback", 2, 20, 63)},
		{"skew", Skewness, refSkewness, periods("timeperiod", 2, 20, 63)},
		{"kurtosis", Kurtosis, refKurtosis, periods("timeperiod", 2, 20, 63)},
		{"winsor_zscore", WinsorZScore, refWinsorZScore, []map[string]interface{}{
			ps("lookback", 2), ps("lookback", 20, "limit", 0.0), ps("lookback", 63, "limit", 0.05), ps("lookback", 20, "limit", 0.1),
			ps("lookback", 20, "limit", 0.49),
		}},
		{"entropy", Entropy, refEntropy, []map[string]interface{}{ps("timeperiod", 2, "bins", 2), ps("timeperiod", 20, "bins", 5), ps("timeperiod", 63, "bins", 8)}},
		{"percent_rank", PercentRank, refPercentRank, []map[string]interface{}{
			ps("timeperiod", 2), ps("timeperiod", 14), ps("timeperiod", 252), ps("timeperiod", 20, "smooth", 3, "smooth_type", "sma"),
			ps("timeperiod", 20, "output_smooth", "sma", "output_smooth_len", 3),
		}},
		{"percentile", Percentile, refPercentile, []map[string]interface{}{
			ps("timeperiod", 1), ps("timeperiod", 20, "percentile", 0.0), ps("timeperiod", 20, "percentile", 10.0),
			ps("timeperiod", 252, "percentile", 50.0), ps("timeperiod", 20, "percentile", 90.0, "method", "nearest"),
			ps("timeperiod", 20, "percentile", 100.0), ps("timeperiod", 20, "percentile", 75.0, "smooth", 5, "smooth_type", "ema"),
		}},
		{"frama", FRAMA, refFRAMA, []map[string]interface{}{
			ps("length", 1), ps("length", 2), ps("length", 9), ps("length", 16), ps("length", 21), ps("length", 50),
			ps("length", 21, "price_type", "Close"),
		}},
		{"kama", KAMA, refKAMA, []map[string]interface{}{
			ps("length", 1), ps("length", 2), ps("length", 10), ps("length", 21), ps("length", 63),
			ps("length", 21, "price_type", "HL2", "fast_end", 0.5, "slow_end", 0.1),
		}},
		{"alma", ALMA, refALMA, []map[string]interface{}{
			ps("timeperiod", 1), ps("timeperiod", 2), ps("timeperiod", 9), ps("timeperiod", 50, "offset", 0.5, "sigma", 4.0),
			ps("timeperiod", 21, "offset", 1.0), ps("timeperiod", 21, "sigma", 0.0),
		}},
	}
	series := fastWindowSeries()
	checked, zeros := 0, 0
	for _, c := range cases {
		for _, p := range c.params {
			for name, d := range series {
				got, err1, panic1 := runFast(c.new, d, p)
				want, err2, panic2 := runFast(c.old, d, p)
				if panic1 != panic2 {
					t.Fatalf("%s%v on %s: panics %v, did %v", c.name, p, name, panic1, panic2)
				}
				if (err1 == nil) != (err2 == nil) {
					t.Fatalf("%s%v on %s: error %v, was %v", c.name, p, name, err1, err2)
				}
				if len(got) != len(want) {
					t.Fatalf("%s%v on %s: %d values, was %d", c.name, p, name, len(got), len(want))
				}
				for i := range got {
					g, w := got[i], want[i]
					if math.IsNaN(g) && math.IsNaN(w) {
						continue
					}
					if g == 0 && w == 0 && math.Signbit(g) != math.Signbit(w) {
						zeros++
						continue
					}
					if math.Float64bits(g) != math.Float64bits(w) {
						t.Fatalf("%s%v on %s, bar %d: %v, was %v", c.name, p, name, i, g, w)
					}
					checked++
				}
			}
		}
	}
	if checked < 100000 {
		t.Fatalf("only %d readings compared", checked)
	}
	if zeros > checked/1000 {
		t.Fatalf("%d zeros of the other sign in %d readings", zeros, checked)
	}
	t.Logf("%d readings, every one the same (%d a zero of the other sign)", checked, zeros)
}

// frozenRun is frozenRunner's counts kept in a list: the old list, bit for bit, for every kind of input.
func TestFrozenRunIsTheList(t *testing.T) {
	kinds := []frozenInputs{frozenInput, frozenHL, frozenHLC, frozenOHLC, frozenZeroVolume}
	for name, d := range fastWindowSeries() {
		for _, k := range kinds {
			for _, p := range []map[string]interface{}{ps(), ps("input", "High")} {
				got, want := frozenRun(k, d, p), refFrozenRun(k, d, p)
				if !slices.Equal(got, want) {
					t.Fatalf("%s, inputs %d, %v: %v, was %v", name, k, p, got, want)
				}
			}
		}
	}
}
