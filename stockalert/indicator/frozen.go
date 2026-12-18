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
		run := frozenRun(rule.inputs, data, params)
		var out []float64
		for i, r := range run {
			if r >= window && !math.IsNaN(v[i]) {
				if out == nil {
					out = make([]float64, len(v)) // v may be shared: work on a copy
					copy(out, v)
				}
				out[i] = math.NaN()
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
	n := data.Len()
	run := make([]int, n)
	for i := 0; i < n; i++ {
		ok := true
		for _, c := range cols {
			if i >= len(c) || math.IsNaN(c[i]) || (inputs == frozenZeroVolume && c[i] != 0) {
				ok = false
				break
			}
		}
		switch {
		case !ok:
			run[i] = 0
		case inputs == frozenZeroVolume:
			run[i] = 1
			if i > 0 && run[i-1] > 0 {
				run[i] = run[i-1] + 1
			}
		default:
			run[i] = 1
			if i > 0 && run[i-1] > 0 {
				same := true
				for _, c := range cols {
					if c[i] != c[i-1] {
						same = false
						break
					}
				}
				if same {
					run[i] = run[i-1] + 1
				}
			}
		}
	}
	return run
}

// wrapFrozen applies the rule to every listed function the registry holds.
func (r *Registry) wrapFrozen() {
	for name, rule := range frozenRules {
		if fn, ok := r.funcs[name]; ok {
			r.funcs[name] = noReadingWhenFrozen(rule, fn)
		}
	}
}
