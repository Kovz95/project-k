package indicator

import (
	"math"
	"strings"
)

// How far back each function reads (reit-viz/docs/one-price-source-plan.md §3.3, "the same start").
//
// A series starts at the name's first stored bar, everywhere: Charts reads the whole history, so an alert or a scan
// has to give a bar the value it has when computed from the first bar. A function is one of three kinds:
//
//   - window: its value on a bar reads the bars of a window before it and nothing older (SMA, Bollinger, Donchian,
//     percentile, regression). Loading the window gives the exact value.
//   - converge: its value carries its start forever, but with a weight that shrinks every bar (an EMA's (1 − α)ⁿ,
//     Wilder's smoothing, a Kalman filter's gain). Loading enough bars puts the start's weight under startWeight,
//     far below any printed decimal: the value is the whole-history one.
//   - whole: its start never fades (running totals such as OBV, path-dependent stops such as SAR and Supertrend,
//     counts such as TD Sequential and bars_since, a zigzag's legs, an adaptive average whose smoothing can stop).
//     Only every stored bar gives the same number.
//
// Each function's kind is also listed in reit-viz/shared/indicatorCatalog.json (an entry's `start`), and
// expr's TestStartClassesAreTheList keeps the two the same. A registered function without a rule here fails
// TestEveryFunctionHasAStart. How many bars a whole expression needs, nested inputs and indexes included, is
// expr.RequiredBars; expr's TestRequiredBarsGiveTheWholeHistoryValue checks every rule against the whole history.

// StartClass is how a function's value depends on where its history starts.
type StartClass string

const (
	StartWindow   StartClass = "window"
	StartConverge StartClass = "converge"
	StartWhole    StartClass = "whole"
)

// Rank orders the classes: a computation is the worst of its parts.
func (c StartClass) Rank() int {
	switch c {
	case StartWindow:
		return 0
	case StartConverge:
		return 1
	}
	return 2
}

// AllBars is a whole function's reach: every stored bar.
const AllBars = 1 << 30

// startWeight is how much a converging function's start may still count on a bar it is read on. The tests hold the
// result to 1e-9 of the series' size; this leaves room for chained smoothings and arithmetic between them.
const startWeight = 1e-12

type startRule struct {
	class StartClass
	// reach is how many bars before a bar the function reads for its value there; nil for a whole function.
	reach func(p map[string]interface{}) (StartClass, int)
	why   string // a whole function: why its start never fades
}

// Start returns a function's class at these settings and how many bars before a bar it reads (AllBars when whole).
// ok is false for a name with no rule. The class can depend on a setting: an MA type that never forgets (KAMA,
// VIDYA, McGinley) makes ma_distance_pct whole.
func Start(name string, params map[string]interface{}) (class StartClass, bars int, ok bool) {
	r, ok := startRules[name]
	if !ok {
		return StartWhole, AllBars, false
	}
	if r.reach == nil {
		return StartWhole, AllBars, true
	}
	if params == nil {
		params = map[string]interface{}{}
	}
	class, bars = r.reach(params)
	if class == StartWhole || bars >= AllBars {
		return StartWhole, AllBars, true
	}
	return class, bars, true
}

// StartWhy is why a whole function never forgets its start ("" for the others).
func StartWhy(name string) string { return startRules[name].why }

// HasStartRule reports whether a function has a rule.
func HasStartRule(name string) bool {
	_, ok := startRules[name]
	return ok
}

// decayBars is how many bars a recursion whose start shrinks by beta a bar, passed through `stages` such
// recursions in a chain (a DEMA's two EMAs, a T3's six), needs before the start counts for less than weight.
// The start's weight after k bars of m chained stages is βᵏ·Σ_{j<m} (k(1−β)/β)ʲ/j!.
func decayBars(beta float64, stages int, weight float64) int {
	if beta <= 0 {
		return 0
	}
	if beta >= 1 || math.IsNaN(beta) {
		return AllBars
	}
	if stages < 1 {
		stages = 1
	}
	a := (1 - beta) / beta
	lb, lw := math.Log(beta), math.Log(weight)
	for k := 1; k < AllBars; k++ {
		s, term := 0.0, 1.0
		for j := 0; j < stages; j++ {
			if j > 0 {
				term *= a * float64(k) / float64(j)
			}
			s += term
		}
		if float64(k)*lb+math.Log(s) < lw {
			return k
		}
		if k > 1_000_000 {
			break
		}
	}
	return AllBars
}

func emaReach(n int) int { return chainReach(n, 1) }

// chainReach: m EMAs of length n in a chain (TA-Lib's are each seeded by an SMA of n).
func chainReach(n, m int) int {
	if n < 1 {
		n = 1
	}
	return decayBars(1-2/(float64(n)+1), m, startWeight) + m*n
}

// wilderReach: Wilder's smoothing (RSI, ATR, the DMI), α = 1/n, seeded by a sum of n.
func wilderReach(n int) int {
	if n < 1 {
		n = 1
	}
	return decayBars(1-1/float64(n), 1, startWeight) + n + 1
}

// kalmanReach: the two-state filter of kalmanSeries. Its error shrinks by the spectral radius of
// [[1−a−b, 1], [−b, 1]], a = √(sharp·k/100), b = k/100.
func kalmanReach(sharp, k float64) (StartClass, int) {
	a, b := math.Sqrt(math.Max(0, sharp*k/100)), k/100
	tr, det := 2-a-b, 1-a
	disc := tr*tr - 4*det
	var rho float64
	if disc >= 0 {
		rho = math.Max(math.Abs((tr+math.Sqrt(disc))/2), math.Abs((tr-math.Sqrt(disc))/2))
	} else {
		rho = math.Sqrt(math.Abs(det))
	}
	if rho >= 1 || math.IsNaN(rho) {
		return StartWhole, AllBars
	}
	// The state is two numbers: allow for the Jordan block of a repeated root.
	return StartConverge, decayBars(rho, 2, startWeight) + 2
}

func stWin(n int) (StartClass, int) { return StartWindow, max(n, 0) + 1 }
func stConv(n int) (StartClass, int) {
	return StartConverge, n
}

// stAdd chains reaches: the later part reads the earlier one's values over its own reach.
func stAdd(parts ...func() (StartClass, int)) (StartClass, int) {
	class, total := StartWindow, 0
	for _, p := range parts {
		c, b := p()
		if c.Rank() > class.Rank() {
			class = c
		}
		if c == StartWhole || b >= AllBars {
			return StartWhole, AllBars
		}
		total += b
	}
	return class, total
}

func stW(n int) func() (StartClass, int) { return func() (StartClass, int) { return stWin(n) } }
func stEMA(n int) func() (StartClass, int) {
	return func() (StartClass, int) { return stConv(emaReach(n)) }
}
func stWild(n int) func() (StartClass, int) {
	return func() (StartClass, int) { return stConv(wilderReach(n)) }
}
func stChain(n, m int) func() (StartClass, int) {
	return func() (StartClass, int) { return stConv(chainReach(n, m)) }
}
func stMA(t string, n int) func() (StartClass, int) {
	return func() (StartClass, int) { return maReach(t, n) }
}
func stWhole() (StartClass, int) { return StartWhole, AllBars }

// maReach: the reach of an MA type by name (fMa, maForDistance, the smoothings).
func maReach(t string, n int) (StartClass, int) {
	if n < 1 {
		n = 1
	}
	switch strings.ToUpper(strings.TrimSpace(t)) {
	case "", "NONE":
		return stWin(0)
	case "SMA", "WMA", "TRIMA", "VWMA", "ALMA", "LSMA", "SWMA":
		return stWin(n)
	case "HMA":
		return stWin(n + int(math.Sqrt(float64(n))) + 1)
	case "SLSMA":
		return stWin(2 * n)
	case "EMA":
		return stConv(emaReach(n))
	case "RMA", "SMMA":
		return stConv(wilderReach(n))
	case "DEMA":
		return stConv(chainReach(n, 2))
	case "TEMA":
		return stConv(chainReach(n, 3))
	case "T3":
		return stConv(chainReach(n, 6))
	case "ZLEMA":
		return stConv(emaReach(n) + n/2 + 1)
	case "FRAMA":
		return stConv(decayBars(1-2.0/199, 1, startWeight) + 2*n + 1)
	case "KALMAN":
		return kalmanReach(25, 1)
	}
	// KAMA, VIDYA, McGinley and anything unknown: no bound on how long the start counts.
	return stWhole()
}

func stInt(p map[string]interface{}, key string, def int) int { return paramInt(p, key, def) }
func stStr(p map[string]interface{}, key, def string) string  { return paramString(p, key, def) }

// haReach: Heikin-Ashi's candles (heikin_ashi.go) read the close before, smoothed or not, and an open that halves its
// start each bar.
func haReach(p map[string]interface{}) (StartClass, int) {
	smooth := func() (StartClass, int) { return stWin(1) }
	if n := stInt(p, "period", 10); n > 1 {
		switch stStr(p, "smooth", "none") {
		case "sma", "wma":
			smooth = func() (StartClass, int) { return stWin(n) } // the window, and the value before it
		case "ema":
			smooth = func() (StartClass, int) { return stAdd(stEMA(n), stW(1)) }
		}
	}
	return stAdd(smooth, func() (StartClass, int) { return stConv(decayBars(0.5, 1, startWeight)) })
}

// stOne returns a rule of a single reach function.
func stOne(f func(p map[string]interface{}) (StartClass, int)) startRule {
	return startRule{class: StartWindow, reach: f}
}

func windowOfParam(key string, def, extra int) startRule {
	return stOne(func(p map[string]interface{}) (StartClass, int) { return stWin(stInt(p, key, def) + extra) })
}

func wholeRule(why string) startRule { return startRule{class: StartWhole, why: why} }

func macdLines(p map[string]interface{}) (StartClass, int) {
	_, slow, signal := macdParams(p)
	return stAdd(stEMA(slow), stEMA(signal))
}

func harsiReach(period, smoothing int) (StartClass, int) {
	sm := float64(max(smoothing, 1))
	return stAdd(stWild(period), func() (StartClass, int) { return stConv(decayBars(sm/(sm+1), 1, startWeight) + 2) })
}

func maSlopeCurveReach(p map[string]interface{}) (StartClass, int) {
	period := stInt(p, "period", stInt(p, "ma_len", 50))
	look := stInt(p, "slope_lookback", 3)
	return stAdd(stMA(stStr(p, "ma_type", "EMA"), period), stW(4*look+2), stWild(stInt(p, "atr_len", 14)))
}

func smoothingReach(n int, t string) func() (StartClass, int) {
	return func() (StartClass, int) {
		if n <= 1 || strings.EqualFold(t, "none") || t == "" {
			return stWin(0)
		}
		return maReach(t, n)
	}
}

var startRules = map[string]startRule{
	// Moving averages
	"sma":   windowOfParam("timeperiod", 20, 0),
	"wma":   windowOfParam("timeperiod", 20, 0),
	"trima": windowOfParam("timeperiod", 20, 0),
	"vwma":  windowOfParam("timeperiod", 20, 0),
	"alma":  windowOfParam("timeperiod", 9, 0),
	"hma":   stOne(func(p map[string]interface{}) (StartClass, int) { return maReach("HMA", stInt(p, "timeperiod", 20)) }),
	"lsma": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stWin(stInt(p, "length", 25) + stAbs(stInt(p, "offset", 0)))
	}),
	"slsma": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stWin(2*stInt(p, "length", 21) + stAbs(stInt(p, "offset", 0)))
	}),
	"linear_reg":       windowOfParam("timeperiod", 14, 0),
	"linear_reg_slope": windowOfParam("timeperiod", 14, 0),
	"ema":              stOne(func(p map[string]interface{}) (StartClass, int) { return maReach("EMA", stInt(p, "timeperiod", 20)) }),
	"dema":             stOne(func(p map[string]interface{}) (StartClass, int) { return maReach("DEMA", stInt(p, "timeperiod", 20)) }),
	"tema":             stOne(func(p map[string]interface{}) (StartClass, int) { return maReach("TEMA", stInt(p, "timeperiod", 20)) }),
	"rma":              stOne(func(p map[string]interface{}) (StartClass, int) { return maReach("RMA", stInt(p, "timeperiod", 14)) }),
	"zlema":            stOne(func(p map[string]interface{}) (StartClass, int) { return maReach("ZLEMA", stInt(p, "timeperiod", 20)) }),
	"t3":               stOne(func(p map[string]interface{}) (StartClass, int) { return maReach("T3", stInt(p, "length", 8)) }),
	"frama": stOne(func(p map[string]interface{}) (StartClass, int) {
		sc := paramFloat(p, "SC", 198)
		return stConv(decayBars(1-2/(sc+1), 1, startWeight) + 2*stInt(p, "length", 16) + 1)
	}),
	"kalman": stOne(func(p map[string]interface{}) (StartClass, int) {
		return kalmanReach(paramFloat(p, "sharp", 25), paramFloat(p, "k_period", 1))
	}),
	"kama":     wholeRule("its slowest smoothing, (2/31)² a bar, needs more bars than a history holds"),
	"vidya":    wholeRule("its smoothing is scaled by |CMO|, which can be 0: then the start never fades"),
	"mcginley": wholeRule("its smoothing shrinks as price runs away from the line, with no floor"),

	// Oscillators and their smoothings
	"rsi": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stConv(wilderReach(stInt(p, "timeperiod", 14)))
	}),
	"cmo": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stConv(wilderReach(stInt(p, "timeperiod", 14)))
	}),
	"roc":        windowOfParam("timeperiod", 10, 1),
	"mom":        windowOfParam("timeperiod", 10, 1),
	"cci":        windowOfParam("timeperiod", 20, 0),
	"willr":      windowOfParam("timeperiod", 14, 0),
	"mfi":        windowOfParam("timeperiod", 14, 1),
	"aroon_osc":  windowOfParam("timeperiod", 14, 1),
	"aroon_up":   windowOfParam("timeperiod", 14, 1),
	"aroon_down": windowOfParam("timeperiod", 14, 1),
	"stoch_k": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stWin(stInt(p, "fast_k_period", 5) + stInt(p, "slow_k_period", 3) + stInt(p, "slow_d_period", 3))
	}),
	"stoch_d": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stWin(stInt(p, "fast_k_period", 5) + stInt(p, "slow_k_period", 3) + stInt(p, "slow_d_period", 3))
	}),
	"slow_stoch_k": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stWin(stInt(p, "smooth_k", 14) + 3 + stInt(p, "smooth_d", 3))
	}),
	"slow_stoch_d": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stWin(stInt(p, "smooth_k", 14) + 3 + stInt(p, "smooth_d", 3))
	}),
	"stoch_rsi_k": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stAdd(stWild(stInt(p, "timeperiod", 14)), stW(stInt(p, "fast_k_period", 5)+stInt(p, "fast_d_period", 3)))
	}),
	"stoch_rsi_d": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stAdd(stWild(stInt(p, "timeperiod", 14)), stW(stInt(p, "fast_k_period", 5)+stInt(p, "fast_d_period", 3)))
	}),
	"my_smoothed_rsi": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stAdd(stWild(stInt(p, "timeperiod", 14)), stEMA(stInt(p, "smooth", 7)))
	}),
	"macd":           stOne(macdLines),
	"macd_line":      stOne(macdLines),
	"macd_signal":    stOne(macdLines),
	"macd_histogram": stOne(macdLines),
	"ppo": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stWin(max(stInt(p, "fast_period", 12), stInt(p, "slow_period", 26)))
	}),
	"trix": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stAdd(stChain(stInt(p, "timeperiod", 15), 3), stW(1))
	}),
	"ult_osc": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stWin(max(stInt(p, "period1", 7), stInt(p, "period2", 14), stInt(p, "period3", 28)) + 1)
	}),
	"fisher": stOne(func(p map[string]interface{}) (StartClass, int) {
		// The log of (1+v)/(1−v) magnifies v's error up to 1,000× near its ±0.999 clamp: v's start has to fade to
		// 1e-15 before the line's does to 1e-12.
		return stConv(decayBars(0.67, 1, startWeight*1e-3) + decayBars(0.5, 1, startWeight) + stInt(p, "timeperiod", 9) + 2)
	}),
	"connors_rsi":  wholeRule("its streak counts back to the last change of direction, however far"),
	"choppiness":   windowOfParam("timeperiod", 14, 1),
	"vortex_plus":  windowOfParam("timeperiod", 14, 1),
	"vortex_minus": windowOfParam("timeperiod", 14, 1),
	"coppock": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stWin(stInt(p, "wma_period", 10) + max(stInt(p, "roc1", 14), stInt(p, "roc2", 11)) + 1)
	}),
	"ewo": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stWin(max(stInt(p, "sma1_length", 5), stInt(p, "sma2_length", 35)))
	}),
	"elder_bull":  stOne(func(p map[string]interface{}) (StartClass, int) { return stConv(emaReach(stInt(p, "period", 13))) }),
	"elder_bear":  stOne(func(p map[string]interface{}) (StartClass, int) { return stConv(emaReach(stInt(p, "period", 13))) }),
	"td_demarker": windowOfParam("timeperiod", 13, 1),
	"td_rei":      windowOfParam("timeperiod", 5, 8),

	// Volatility, trend strength, channels
	"atr": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stConv(wilderReach(stInt(p, "timeperiod", 14)))
	}),
	"natr": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stConv(wilderReach(stInt(p, "timeperiod", 14)))
	}),
	"adx": stOne(func(p map[string]interface{}) (StartClass, int) {
		n := stInt(p, "timeperiod", 14)
		return stAdd(stWild(n), stWild(n))
	}),
	"plus_di": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stConv(wilderReach(stInt(p, "timeperiod", 14)))
	}),
	"minus_di": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stConv(wilderReach(stInt(p, "timeperiod", 14)))
	}),
	"stddev":       windowOfParam("timeperiod", 20, 0),
	"bbands":       windowOfParam("timeperiod", 20, 0),
	"bb_percent_b": windowOfParam("timeperiod", 20, 0),
	"bb_width":     windowOfParam("timeperiod", 20, 0),
	"hist_vol":     windowOfParam("timeperiod", 20, 1),
	"keltner_upper": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stAdd(stEMA(stInt(p, "timeperiod", 20)), stWild(stInt(p, "atr_period", 10)))
	}),
	"keltner_middle": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stAdd(stEMA(stInt(p, "timeperiod", 20)), stWild(stInt(p, "atr_period", 10)))
	}),
	"keltner_lower": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stAdd(stEMA(stInt(p, "timeperiod", 20)), stWild(stInt(p, "atr_period", 10)))
	}),
	"donchian_upper":    donchianRule(),
	"donchian_lower":    donchianRule(),
	"donchian_basis":    donchianRule(),
	"donchian_width":    donchianRule(),
	"donchian_position": donchianRule(),
	"squeeze_on": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stWin(max(stInt(p, "bb_length", 20), stInt(p, "kc_length", 20)) + 1)
	}),
	"squeeze_off": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stWin(max(stInt(p, "bb_length", 20), stInt(p, "kc_length", 20)) + 2)
	}),
	"squeeze_momentum": stOne(func(p map[string]interface{}) (StartClass, int) { return stWin(2*stInt(p, "kc_length", 20) + 1) }),
	"vwap":             windowOfParam("timeperiod", 20, 0),
	"volume_ratio":     windowOfParam("timeperiod", 20, 0),
	"cmf":              windowOfParam("timeperiod", 20, 0),
	"chaikin_osc": stOne(func(p map[string]interface{}) (StartClass, int) {
		// The A/D line's start is a constant offset, which the difference of its two EMAs cancels.
		return stAdd(stEMA(max(stInt(p, "fast", 3), stInt(p, "slow", 10))), stW(1))
	}),
	"efficiency_ratio": windowOfParam("timeperiod", 20, 1),
	"vhf":              windowOfParam("timeperiod", 28, 1),
	"drawdown":         windowOfParam("timeperiod", 252, 0),

	// Heikin-Ashi (heikin_ashi.go): the close, smoothed or not, then an open that halves its start each bar
	"ha_color": stOne(haReach),
	"ha_flip": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stAdd(func() (StartClass, int) { return haReach(p) }, stW(1))
	}),
	"ha_streak": wholeRule("counts back to the last candle of the other colour, however long ago"),
	// Fibonacci (fib.go): the swing of the last lookback bars
	"fib_direction": windowOfParam("lookback", 252, -1),
	"fib_depth":     windowOfParam("lookback", 252, -1),
	"fib_nearest":   windowOfParam("lookback", 252, -1),
	// CUSUM (cusum.go): an EWMA baseline and sums that go back to 0 only at an alarm
	"cusum_mean": wholeRule("its baseline and sums carry every bar since the first"),
	"cusum_vol":  wholeRule("its baseline and sums carry every bar since the first"),
	// Bases (bases.go): the walk carries one base at a time from the first bar, so a base found then runs on today
	"base_open":       wholeRule("the walk carries its base from the first bar"),
	"base_bars":       wholeRule("the walk carries its base from the first bar"),
	"base_top_pct":    wholeRule("the walk carries its base from the first bar"),
	"base_bottom_pct": wholeRule("the walk carries its base from the first bar"),
	"base_break":      wholeRule("the walk carries its base from the first bar"),
	// HARSI MTF's deciles (harsi_decile.go): each bar ranked against every value since the first
	"harsi_decile":      wholeRule("the rank reads every value since the first bar"),
	"harsi_week_decile": wholeRule("the rank reads every week since the first bar"),
	// Charts' Major Levels (major_levels.go): turns, record extremes and bases since the first bar
	"major_support_pct":    wholeRule("every turn, record and base since the first bar counts"),
	"major_resistance_pct": wholeRule("every turn, record and base since the first bar counts"),
	"major_updown":         wholeRule("every turn, record and base since the first bar counts"),
	// Charts' Kalman Trend (kalman_trend.go): a recursive filter whose noise is every return since the first bar
	"kalman_trend":       wholeRule("a recursive filter on the returns' variance since the first bar"),
	"kalman_trend_upper": wholeRule("a recursive filter on the returns' variance since the first bar"),
	"kalman_trend_lower": wholeRule("a recursive filter on the returns' variance since the first bar"),
	"kalman_trend_slope": wholeRule("a recursive filter on the returns' variance since the first bar"),
	// Charts' Trendlines v2 (trendlines_v2.go): a line stands from its older pivot until a close crosses it
	"trendlines_v2_break_up":       wholeRule("a trendline holds from its pivots until price breaks it"),
	"trendlines_v2_break_down":     wholeRule("a trendline holds from its pivots until price breaks it"),
	"trendlines_v2_support":        wholeRule("a trendline holds from its pivots until price breaks it"),
	"trendlines_v2_resistance":     wholeRule("a trendline holds from its pivots until price breaks it"),
	"trendlines_v2_support_pct":    wholeRule("a trendline holds from its pivots until price breaks it"),
	"trendlines_v2_resistance_pct": wholeRule("a trendline holds from its pivots until price breaks it"),

	// Running totals, stops, counts, levels: the start never fades
	"obv":                               wholeRule("a running total: every bar's volume since the start is in it"),
	"anchored_vwap":                     wholeRule("an average from the first bar: every bar since the start is in it"),
	"ad":                                wholeRule("a running total: every bar's money flow since the start is in it"),
	"obv_macd":                          wholeRule("built on OBV, a running total, and scaled by its own range"),
	"obv_macd_signal":                   wholeRule("built on OBV, a running total, with a running state"),
	"klinger":                           wholeRule("its cumulative measure runs on while the trend holds, however long"),
	"klinger_signal":                    wholeRule("its cumulative measure runs on while the trend holds, however long"),
	"sar":                               wholeRule("a trailing stop: where it sits depends on every reversal since the start"),
	"sar_trend":                         wholeRule("a trailing stop's side: it depends on every reversal since the start"),
	"supertrend":                        wholeRule("a ratchet: its band holds until price crosses it, however long"),
	"supertrend_upper":                  wholeRule("a ratchet: its band holds until price crosses it, however long"),
	"supertrend_lower":                  wholeRule("a ratchet: its band holds until price crosses it, however long"),
	"supertrend_line":                   wholeRule("a ratchet: its band holds until price crosses it, however long"),
	"trend_magic":                       wholeRule("a ratchet: its line holds until the CCI turns, however long"),
	"trend_magic_signal":                wholeRule("a ratchet: its line holds until the CCI turns, however long"),
	"td_setup":                          wholeRule("a count that runs until its condition breaks, however long"),
	"td_countdown":                      wholeRule("a count that runs from its setup, however long ago"),
	"td_perfection":                     wholeRule("reads the setup count, which runs until its condition breaks"),
	"td_combo":                          wholeRule("a count that runs from its setup, however long ago"),
	"tdst_resistance":                   wholeRule("a level that holds from its setup until price breaks it"),
	"tdst_support":                      wholeRule("a level that holds from its setup until price breaks it"),
	"pivot_sr":                          wholeRule("pivot levels hold until price breaks them, however long ago they formed"),
	"pivot_sr_crossover":                wholeRule("pivot levels hold until price breaks them, however long ago they formed"),
	"pivot_sr_proximity":                wholeRule("pivot levels hold until price breaks them, however long ago they formed"),
	"auto_trendline_upper":              wholeRule("a trendline holds from its pivots until price breaks it"),
	"auto_trendline_lower":              wholeRule("a trendline holds from its pivots until price breaks it"),
	"auto_trendline_break_up":           wholeRule("a trendline holds from its pivots until price breaks it"),
	"auto_trendline_break_down":         wholeRule("a trendline holds from its pivots until price breaks it"),
	"auto_trendline_cross_upper":        wholeRule("a trendline holds from its pivots until price breaks it"),
	"auto_trendline_cross_lower":        wholeRule("a trendline holds from its pivots until price breaks it"),
	"auto_trendline_cross_any":          wholeRule("a trendline holds from its pivots until price breaks it"),
	"auto_trendline_resistance_changed": wholeRule("a trendline holds from its pivots until price breaks it"),
	"auto_trendline_support_changed":    wholeRule("a trendline holds from its pivots until price breaks it"),
	"auto_trendline_new":                wholeRule("a trendline holds from its pivots until price breaks it"),
	"macd_sr_support":                   wholeRule("a level holds from the MACD cross that set it until price breaks it"),
	"macd_sr_resistance":                wholeRule("a level holds from the MACD cross that set it until price breaks it"),
	"macd_sr_support_dist":              wholeRule("a level holds from the MACD cross that set it until price breaks it"),
	"macd_sr_resistance_dist":           wholeRule("a level holds from the MACD cross that set it until price breaks it"),
	"macd_sr_break_down":                wholeRule("a level holds from the MACD cross that set it until price breaks it"),
	"macd_sr_break_up":                  wholeRule("a level holds from the MACD cross that set it until price breaks it"),
	"macd_sr_new_support":               wholeRule("a level holds from the MACD cross that set it until price breaks it"),
	"macd_sr_new_resistance":            wholeRule("a level holds from the MACD cross that set it until price breaks it"),
	"macd_sr_new_level":                 wholeRule("a level holds from the MACD cross that set it until price breaks it"),
	"macd_sr_support_count":             wholeRule("counts the levels still standing, however old"),
	"macd_sr_resistance_count":          wholeRule("counts the levels still standing, however old"),
	"macd_sr_line": stOne(func(p map[string]interface{}) (StartClass, int) {
		r := macdSRReach(p)
		return r()
	}),
	"macd_sr_signal": stOne(func(p map[string]interface{}) (StartClass, int) {
		r := macdSRReach(p)
		return r()
	}),
	"band_persistence":        wholeRule("a run of bars in the band, counted back however far it goes"),
	"bars_since":              wholeRule("counts back to the last time its input held, however long ago"),
	"streak":                  wholeRule("counts back to the last time its input didn't hold, however long ago"),
	"ind_response_pctile":     wholeRule("a zigzag on its input: each leg starts at a pivot set by every bar before it"),
	"ind_response_ratio":      wholeRule("a zigzag on its input: each leg starts at a pivot set by every bar before it"),
	"ind_leg_price_pct":       wholeRule("a zigzag on its input: each leg starts at a pivot set by every bar before it"),
	"ind_leg_move":            wholeRule("a zigzag on its input: each leg starts at a pivot set by every bar before it"),
	"ind_leg_bars":            wholeRule("a zigzag on its input: each leg starts at a pivot set by every bar before it"),
	"ind_leg_dir":             wholeRule("a zigzag on its input: each leg starts at a pivot set by every bar before it"),
	"ind_leg_analogs":         wholeRule("a zigzag on its input: each leg starts at a pivot set by every bar before it"),
	"ma_slope_curve_turn_up":  wholeRule("a turn needs min_bars_between since the last one, which depends on every turn before"),
	"ma_slope_curve_turn_dn":  wholeRule("a turn needs min_bars_between since the last one, which depends on every turn before"),
	"ma_slope_curve_bend_up":  wholeRule("a bend needs min_bars_between since the last one, which depends on every bend before"),
	"ma_slope_curve_bend_dn":  wholeRule("a bend needs min_bars_between since the last one, which depends on every bend before"),
	"ma_slope_curve_early_up": wholeRule("an early turn needs min_bars_between since the last one, which depends on every one before"),
	"ma_slope_curve_early_dn": wholeRule("an early turn needs min_bars_between since the last one, which depends on every one before"),
	"ma_slope_curve_ma":       stOne(maSlopeCurveReach),
	"ma_slope_curve_slope":    stOne(maSlopeCurveReach),
	"ma_slope_curve_curve":    stOne(maSlopeCurveReach),

	// Ichimoku: the spans and the cloud are read displacement bars later with visual=True
	"ichimoku_conversion": windowOfParam("periods", 9, 0),
	"ichimoku_base":       windowOfParam("periods", 26, 0),
	"ichimoku_lagging":    stOne(func(map[string]interface{}) (StartClass, int) { return stWin(0) }),
	"ichimoku_span_a": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stWin(max(stInt(p, "conversion_periods", 9), stInt(p, "base_periods", 26)) + stInt(p, "displacement", 26))
	}),
	"ichimoku_span_b": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stWin(stInt(p, "periods", 52) + stInt(p, "displacement", 26))
	}),
	"ichimoku_cloud_top":    ichimokuCloudRule(),
	"ichimoku_cloud_bottom": ichimokuCloudRule(),
	"ichimoku_cloud_signal": ichimokuCloudRule(),

	// HARSI: Wilder RSIs, then a Heikin-Ashi open that halves its start each bar
	"harsi_flip": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stAdd(func() (StartClass, int) { return harsiReach(stInt(p, "timeperiod", 14), stInt(p, "smoothing", 1)) }, stW(1))
	}),
	"harsi_open": stOne(func(p map[string]interface{}) (StartClass, int) {
		return harsiReach(stInt(p, "timeperiod", 14), stInt(p, "smoothing", 1))
	}),
	"harsi_high": stOne(func(p map[string]interface{}) (StartClass, int) {
		return harsiReach(stInt(p, "timeperiod", 14), stInt(p, "smoothing", 1))
	}),
	"harsi_low": stOne(func(p map[string]interface{}) (StartClass, int) {
		return harsiReach(stInt(p, "timeperiod", 14), stInt(p, "smoothing", 1))
	}),
	"harsi_close": stOne(func(p map[string]interface{}) (StartClass, int) {
		return harsiReach(stInt(p, "timeperiod", 14), stInt(p, "smoothing", 1))
	}),
	"harsi_rsi": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stAdd(stWild(stInt(p, "timeperiod", 14)), stEMA(max(stInt(p, "smoothing", 1), 1)))
	}),
	"harsi_ma": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stAdd(func() (StartClass, int) { return harsiReach(stInt(p, "harsi_period", 14), stInt(p, "smoothing", 1)) },
			stMA(stStr(p, "ma_type", "EMA"), stInt(p, "period", 9)))
	}),
	"harsi_charts_rsi":   chartsHarsiRule(0),
	"harsi_charts_color": chartsHarsiRule(1),
	"harsi_charts_flip":  chartsHarsiRule(2),
	"harsi_charts_k":     chartsHarsiStochRule(false),
	"harsi_charts_d":     chartsHarsiStochRule(true),

	"kalman_roc_stoch":           kalmanStochRule(0),
	"kalman_roc_stoch_signal":    kalmanStochRule(1),
	"kalman_roc_stoch_crossover": kalmanStochRule(2),

	// Price-relative and statistical
	"ma_distance_pct": stOne(func(p map[string]interface{}) (StartClass, int) {
		return maReach(stStr(p, "ma_type", "SMA"), stInt(p, "timeperiod", 20))
	}),
	"ma_spread_zscore": stOne(func(p map[string]interface{}) (StartClass, int) {
		n := stInt(p, "ma_length", 20)
		mean := stInt(p, "spread_mean_window", 0)
		if mean == 0 {
			mean = n
		}
		std := stInt(p, "spread_std_window", 0)
		if std == 0 {
			std = mean
		}
		t := strings.ToUpper(stStr(p, "ma_type", "SMA"))
		if t != "EMA" && t != "HMA" {
			t = "SMA"
		}
		return stAdd(stMA(t, n), stW(max(mean, std)))
	}),
	"zscore":          windowOfParam("lookback", 20, 0),
	"robust_zscore":   windowOfParam("lookback", 20, 0),
	"winsor_zscore":   windowOfParam("lookback", 20, 0),
	"rolling_median":  windowOfParam("timeperiod", 20, 0),
	"mad":             windowOfParam("timeperiod", 20, 0),
	"skew":            windowOfParam("timeperiod", 20, 1),
	"kurtosis":        windowOfParam("timeperiod", 20, 1),
	"entropy":         windowOfParam("timeperiod", 20, 1),
	"percent_rank":    percentileRule(),
	"percentile":      percentileRule(),
	"minmax_norm":     windowOfParam("timeperiod", 63, 0),
	"iqr_position":    windowOfParam("timeperiod", 63, 0),
	"pctl_dispersion": windowOfParam("timeperiod", 63, 0),
	"rank_roc": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stWin(stInt(p, "timeperiod", 63) + stInt(p, "lookback", 10) + 1)
	}),
	"reg_slope":    windowOfParam("timeperiod", 63, 2),
	"reg_r2":       windowOfParam("timeperiod", 63, 2),
	"reg_residual": windowOfParam("timeperiod", 63, 2),
	"hurst":        windowOfParam("timeperiod", 252, 2),
	"half_life":    windowOfParam("timeperiod", 126, 2),
	"autocorr": stOne(func(p map[string]interface{}) (StartClass, int) {
		base := stW(stInt(p, "timeperiod", 63) + stInt(p, "lag", 6) + 1)
		switch strings.ToLower(strings.TrimSpace(stStr(p, "source", "returns"))) {
		case "rsi", "rsi_change":
			return stAdd(stWild(stInt(p, "rsi_period", 14)), base)
		}
		return base()
	}),
	"trend_template": stOne(func(p map[string]interface{}) (StartClass, int) { return stWin(TrendTemplateBars(p) + 2) }),
	"frac_diff":      stOne(func(p map[string]interface{}) (StartClass, int) { return stWin(max(FracDiffBars(p), 20) + 1) }), // nothing below 20 bars
	"slope_sma": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stAdd(stMA("SMA", stInt(p, "timeperiod", 20)), stW(2))
	}),
	"slope_ema": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stAdd(stMA("EMA", stInt(p, "timeperiod", 20)), stW(2))
	}),
	"slope_hma": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stAdd(stMA("HMA", stInt(p, "timeperiod", 20)), stW(2))
	}),

	// Transforms of a nested input (its own reach is added by expr)
	"abs":           stOne(func(map[string]interface{}) (StartClass, int) { return stWin(0) }),
	"gap":           stOne(func(map[string]interface{}) (StartClass, int) { return stWin(0) }),
	"gap_pct":       stOne(func(map[string]interface{}) (StartClass, int) { return stWin(0) }),
	"crossover":     stOne(func(map[string]interface{}) (StartClass, int) { return stWin(1) }),
	"crossunder":    stOne(func(map[string]interface{}) (StartClass, int) { return stWin(1) }),
	"cross":         stOne(func(map[string]interface{}) (StartClass, int) { return stWin(1) }),
	"rising":        windowOfParam("length", 1, 1),
	"falling":       windowOfParam("length", 1, 1),
	"change":        windowOfParam("length", 1, 1),
	"highest":       windowOfParam("length", 14, 0),
	"lowest":        windowOfParam("length", 14, 0),
	"slope":         windowOfParam("length", 14, 1),
	"converging":    windowOfParam("length", 3, 1),
	"bars_to_cross": windowOfParam("length", 3, 1),
	"relative_gap": stOne(func(p map[string]interface{}) (StartClass, int) {
		return stAdd(stEMA(max(stInt(p, "typical", 100), 2)), stW(stInt(p, "length", 3)+1))
	}),

	// A workbook name's valuation: its own bar's close and k (valuation.go); a statistic over it adds its own window.
	"valuation": stOne(func(map[string]interface{}) (StartClass, int) { return stWin(0) }),
}

func stAbs(n int) int {
	if n < 0 {
		return -n
	}
	return n
}

func donchianRule() startRule {
	return stOne(func(p map[string]interface{}) (StartClass, int) {
		return stWin(stInt(p, "length", 20) + stAbs(stInt(p, "offset", 0)))
	})
}

func ichimokuCloudRule() startRule {
	return stOne(func(p map[string]interface{}) (StartClass, int) {
		return stWin(max(stInt(p, "conversion_periods", 9), stInt(p, "base_periods", 26), stInt(p, "span_b_periods", 52)) +
			stInt(p, "displacement", 26))
	})
}

// chartsHarsiStochRule: Charts' HARSI %K (and %D): the candles' open, which halves its distance from the close each
// bar, their smoothing, the stoch window, then %K's EMA (and %D's).
func chartsHarsiStochRule(d bool) startRule {
	return stOne(func(p map[string]interface{}) (StartClass, int) {
		parts := []func() (StartClass, int){func() (StartClass, int) { return stConv(decayBars(0.5, 1, startWeight) + 2) }}
		if cs := stInt(p, "candle_smoothing", 1); cs > 1 {
			parts = append(parts, stEMA(cs))
		}
		parts = append(parts, stW(stInt(p, "stoch_length", 14)))
		if k := stInt(p, "smooth_k", 3); k > 1 {
			parts = append(parts, stEMA(k))
		}
		if sd := stInt(p, "smooth_d", 3); d && sd > 1 {
			parts = append(parts, stEMA(sd))
		}
		return stAdd(parts...)
	})
}

func chartsHarsiRule(extra int) startRule {
	return stOne(func(p map[string]interface{}) (StartClass, int) {
		parts := []func() (StartClass, int){stWild(stInt(p, "timeperiod", 14)), stW(extra + 1)}
		if cs := stInt(p, "candle_smoothing", 1); cs > 1 {
			parts = append(parts, stEMA(cs))
		}
		return stAdd(parts...)
	})
}

func kalmanStochRule(extra int) startRule {
	return stOne(func(p map[string]interface{}) (StartClass, int) {
		kal := func() (StartClass, int) {
			return kalmanReach(paramFloat(p, "sharp", 25), paramFloat(p, "k_period", 1))
		}
		t := strings.ToUpper(stStr(p, "ma_type", "TEMA"))
		switch t {
		case "SMA", "EMA", "DEMA", "TEMA", "WMA", "HMA":
		default:
			t = "SMA"
		}
		return stAdd(kal, stW(stInt(p, "roc_len", 9)+stInt(p, "stoch_len", 14)+stInt(p, "smooth_k", 1)+stInt(p, "smooth_d", 3)+extra+1),
			stMA(t, stInt(p, "smooth_len", 12)))
	})
}

func macdSRReach(p map[string]interface{}) func() (StartClass, int) {
	return func() (StartClass, int) {
		fast, slow, signal := stInt(p, "fast", 12), stInt(p, "slow", 26), stInt(p, "signal", 9)
		osc, sig := "EMA", "EMA"
		if strings.EqualFold(stStr(p, "ma_type", "EMA"), "SMA") {
			osc = "SMA"
		}
		if strings.EqualFold(stStr(p, "signal_ma_type", "EMA"), "SMA") {
			sig = "SMA"
		}
		return stAdd(stMA(osc, max(fast, slow)), stMA(sig, signal))
	}
}

func percentileRule() startRule {
	return stOne(func(p map[string]interface{}) (StartClass, int) {
		return stAdd(smoothingReach(stInt(p, "smooth", 0), stStr(p, "smooth_type", "none")), stW(stInt(p, "timeperiod", 252)),
			smoothingReach(stInt(p, "output_smooth_len", 3), stStr(p, "output_smooth", "none")))
	})
}
