package indicator

import "math"

// A frozen price has no reading (reit-viz/docs/one-indicator-library-plan.md, choice E1).
//
// Many functions divide one movement by another: RSI the gains by gains plus losses, Stochastic the distance from the
// low by the range, a z-score the distance from the mean by the deviation. Where the price hasn't moved over the
// function's window, that is 0 ÷ 0, and the functions answered anyway:
//   - go-talib reads RSI, CMO, ADX, the DIs, the Ultimate Oscillator and more as 0 once its averages fall under a fixed
//     1e-14, whatever the price. A stock whose stored price stays frozen for months then reads RSI 0, and "RSI under 30"
//     fires on it;
//   - others carried float noise: a frozen window's deviation came out at 1e-14, not 0, so a z-score read 0.97 and %B
//     0.73;
//   - others picked a convention: Donchian position 0.5, percent rank 100.
//
// So each function below has no reading (NaN) on a bar whose window has not moved: the bar and the window-1 bars
// before it hold identical inputs. The window is the function's own setting, plus one where its reading is built from
// changes between bars (an RSI(14) needs 14 changes, so 15 equal closes). Outside such windows every value is the
// function's own, to the bit (TestFrozenRuleTouchesOnlyFrozenBars).
//
// Functions whose value on a frozen price is real are not here: an average of a frozen price is the price, a change is
// 0, a deviation is 0, a level or a trend direction holds. TestFrozenPriceHasNoMadeUpReading reads every registered
// function on a frozen price and fails on one that answers without being listed as real (frozen_test.go).
//
// Like emptyWarmup, it wraps what the registry hands out, not the function, so code that calls a function itself keeps
// the numbers it was written against. A function of a nested input that this leaves with gaps runs again on each
// stretch between them (expr's callPerFiniteRun), so a frozen spell doesn't empty the rest of its history.

// frozenInputs says which bars must be equal for a window to count as frozen.
type frozenInputs int

const (
	frozenInput      frozenInputs = iota // the series the function reads: the close, the `input` column, or a nested input
	frozenHL                             // high and low
	frozenHLC                            // high, low and close
	frozenOHLC                           // open, high, low and close
	frozenZeroVolume                     // no volume at all: volume ÷ its average is 0 ÷ 0
)

type frozenRule struct {
	inputs frozenInputs
	window func(params map[string]interface{}) int
}

// setting is a window read from one setting, plus extra bars.
func setting(key string, def, extra int) func(map[string]interface{}) int {
	return func(p map[string]interface{}) int { return paramInt(p, key, def) + extra }
}

// frozenRules: the functions with no reading on a frozen window, with the window each reads. The settings and
// defaults are the functions' own.
var frozenRules = map[string]frozenRule{
	// RSI and its kin: gains ÷ (gains + losses)
	"rsi":                {frozenInput, setting("timeperiod", 14, 1)},
	"cmo":                {frozenInput, setting("timeperiod", 14, 1)},
	"my_smoothed_rsi":    {frozenInput, setting("timeperiod", 14, 1)},
	"stoch_rsi_k":        {frozenInput, setting("timeperiod", 14, 1)},
	"stoch_rsi_d":        {frozenInput, setting("timeperiod", 14, 1)},
	"connors_rsi":        {frozenInput, setting("rsi_period", 3, 1)},
	"harsi_rsi":          {frozenHLC, setting("timeperiod", 14, 1)},
	"harsi_close":        {frozenHLC, setting("timeperiod", 14, 1)},
	"harsi_flip":         {frozenHLC, setting("timeperiod", 14, 1)},
	"harsi_ma":           {frozenHLC, setting("harsi_period", 14, 1)},
	"harsi_open":         {frozenHLC, setting("timeperiod", 14, 1)},
	"harsi_high":         {frozenHLC, setting("timeperiod", 14, 1)},
	"harsi_low":          {frozenHLC, setting("timeperiod", 14, 1)},
	"harsi_charts_rsi":   {frozenOHLC, setting("timeperiod", 14, 1)},
	"harsi_charts_color": {frozenOHLC, setting("timeperiod", 14, 1)},
	"harsi_charts_flip":  {frozenOHLC, setting("timeperiod", 14, 1)},
	"harsi_charts_k":     {frozenOHLC, setting("stoch_length", 14, 1)},
	"harsi_charts_d":     {frozenOHLC, setting("stoch_length", 14, 1)},

	// Position in a range: (close − low) ÷ (high − low)
	"stoch_k":           {frozenHLC, setting("fast_k_period", 5, 0)},
	"stoch_d":           {frozenHLC, setting("fast_k_period", 5, 0)},
	"slow_stoch_k":      {frozenHLC, setting("smooth_k", 14, 0)},
	"slow_stoch_d":      {frozenHLC, setting("smooth_k", 14, 0)},
	"willr":             {frozenHLC, setting("timeperiod", 14, 0)},
	"donchian_position": {frozenHL, setting("length", 20, 0)},
	"fisher":            {frozenHL, setting("timeperiod", 9, 0)},
	"bb_percent_b":      {frozenInput, setting("timeperiod", 20, 0)},

	// The CUSUM's volatility sums (cusum.go): once the close hasn't moved for as long as its warm-up (31 returns), each
	// return is 0 against a baseline decaying toward none, so its σ− alarms measure nothing. The first, while the
	// baseline still remembers trading, still reads.
	"cusum_vol": {frozenInput, func(map[string]interface{}) int { return 32 }},

	// Directional movement and pressure: one movement ÷ all of it
	"adx":         {frozenHLC, setting("timeperiod", 14, 1)},
	"plus_di":     {frozenHLC, setting("timeperiod", 14, 1)},
	"minus_di":    {frozenHLC, setting("timeperiod", 14, 1)},
	"aroon_osc":   {frozenHL, setting("timeperiod", 14, 1)},
	"aroon_up":    {frozenHL, setting("timeperiod", 14, 1)},
	"aroon_down":  {frozenHL, setting("timeperiod", 14, 1)},
	"ult_osc":     {frozenHLC, setting("period1", 7, 1)},
	"mfi":         {frozenHLC, setting("timeperiod", 14, 1)},
	"cci":         {frozenHLC, setting("timeperiod", 20, 0)},
	"td_demarker": {frozenHL, setting("timeperiod", 13, 1)},
	"td_rei":      {frozenHL, setting("timeperiod", 5, 2)},
	"squeeze_on": {frozenHLC, func(p map[string]interface{}) int {
		return max(paramInt(p, "bb_length", 20), paramInt(p, "kc_length", 20))
	}},
	"squeeze_off": {frozenHLC, func(p map[string]interface{}) int {
		return max(paramInt(p, "bb_length", 20), paramInt(p, "kc_length", 20))
	}},
	"volume_ratio":    {frozenZeroVolume, setting("timeperiod", 20, 0)},
	"obv_macd_signal": {frozenInput, setting("slow_len", 26, 1)},
	"kalman_roc_stoch_signal": {frozenInput, func(p map[string]interface{}) int {
		return paramInt(p, "roc_len", 9) + paramInt(p, "stoch_len", 14)
	}},
	"kalman_roc_stoch_crossover": {frozenInput, func(p map[string]interface{}) int {
		return paramInt(p, "roc_len", 9) + paramInt(p, "stoch_len", 14)
	}},

	// Distance ÷ spread, and the shape of a distribution
	"zscore":           {frozenInput, setting("lookback", 20, 0)},
	"robust_zscore":    {frozenInput, setting("lookback", 20, 0)},
	"winsor_zscore":    {frozenInput, setting("lookback", 20, 0)},
	"skew":             {frozenInput, setting("timeperiod", 20, 1)},
	"kurtosis":         {frozenInput, setting("timeperiod", 20, 1)},
	"autocorr":         {frozenInput, setting("timeperiod", 63, 1)},
	"reg_r2":           {frozenInput, setting("timeperiod", 63, 0)},
	"percent_rank":     {frozenInput, setting("timeperiod", 252, 0)},
	"rank_roc":         {frozenInput, setting("timeperiod", 63, 0)},
	"band_persistence": {frozenInput, setting("timeperiod", 63, 0)},
}

// noReadingWhenFrozen wraps fn so that its value is NaN on every bar whose window has not moved.
func noReadingWhenFrozen(rule frozenRule, fn IndicatorFunc) IndicatorFunc {
	return func(data *OHLCV, params map[string]interface{}) ([]float64, error) {
		v, err := fn(data, params)
		if err != nil || len(v) != data.Len() {
			return v, err
		}
		window := max(rule.window(params), 2) // one bar is never frozen
		var out []float64
		blank := func(i int) {
			if !math.IsNaN(v[i]) {
				if out == nil {
					out = make([]float64, len(v)) // v may be shared: work on a copy
					copy(out, v)
				}
				out[i] = math.NaN()
			}
		}
		if rule.inputs == frozenInput {
			// One column, as most rules read: frozenRun's counts, found by comparing neighbours. WebAssembly, where
			// Charts and Pair Rank call these, ran frozenRunner's general one at about 11 ns a bar, as long as an RSI
			// takes, and a loop counting every bar's run at about 4. A value equal to the one before it extends the
			// run (a NaN equals nothing, so it ends one and never starts one), anything else starts one. A window is
			// at least 2 bars, so only a bar equal to the one before it can be blanked: the scan passes the rest.
			x := resolveInput(data, params)
			if len(x) > len(v) {
				x = x[:len(v)]
			}
			for i := 1; i < len(x); i++ {
				if x[i] != x[i-1] {
					continue
				}
				// x[i-1] starts a run (the bar before it differs, or there is none): bar k is its (k-start+1)th.
				start := i - 1
				for ; i < len(x) && x[i] == x[i-1]; i++ {
					if i-start+1 >= window {
						blank(i)
					}
				}
			}
		} else {
			runs := newFrozenRunner(rule.inputs, data, params)
			for i := range v {
				if runs.next(i) >= window {
					blank(i)
				}
			}
		}
		if out == nil {
			return v, nil
		}
		return out, nil
	}
}

// frozenRun[i] is how many bars, ending at bar i, hold inputs identical to bar i's (1 = it moved on bar i). For
// frozenZeroVolume it is how many bars ending at i had no volume. A missing value (NaN) is never frozen.
func frozenRun(inputs frozenInputs, data *OHLCV, params map[string]interface{}) []int {
	runs := newFrozenRunner(inputs, data, params)
	run := make([]int, data.Len())
	for i := range run {
		run[i] = runs.next(i)
	}
	return run
}

// frozenRunner gives frozenRun's counts one bar at a time, keeping only the last: next(i) is run[i], asked for
// i = 0, 1, 2… in turn, so noReadingWhenFrozen keeps no list of them.
type frozenRunner struct {
	cols    [][]float64
	zeroVol bool
	run     int
}

func newFrozenRunner(inputs frozenInputs, data *OHLCV, params map[string]interface{}) *frozenRunner {
	var cols [][]float64
	switch inputs {
	case frozenInput:
		cols = [][]float64{resolveInput(data, params)}
	case frozenHL:
		cols = [][]float64{data.High, data.Low}
	case frozenHLC:
		cols = [][]float64{data.High, data.Low, data.Close}
	case frozenOHLC:
		cols = [][]float64{data.Open, data.High, data.Low, data.Close}
	case frozenZeroVolume:
		cols = [][]float64{data.Volume}
	}
	return &frozenRunner{cols: cols, zeroVol: inputs == frozenZeroVolume}
}

func (r *frozenRunner) next(i int) int {
	prev := r.run
	ok := true
	for _, c := range r.cols {
		if i >= len(c) || math.IsNaN(c[i]) || (r.zeroVol && c[i] != 0) {
			ok = false
			break
		}
	}
	switch {
	case !ok:
		r.run = 0
	case r.zeroVol:
		r.run = 1
		if i > 0 && prev > 0 {
			r.run = prev + 1
		}
	default:
		r.run = 1
		if i > 0 && prev > 0 {
			same := true
			for _, c := range r.cols {
				if c[i] != c[i-1] {
					same = false
					break
				}
			}
			if same {
				r.run = prev + 1
			}
		}
	}
	return r.run
}

// wrapFrozen applies the rule to every listed function the registry holds.
func (r *Registry) wrapFrozen() {
	for name, rule := range frozenRules {
		if fn, ok := r.funcs[name]; ok {
			r.funcs[name] = noReadingWhenFrozen(rule, fn)
		}
	}
}
