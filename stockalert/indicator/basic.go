package indicator

import (
	"fmt"
	"math"
	"strings"

	"github.com/markcheno/go-talib"
)

// SMA computes Simple Moving Average.
// Params: timeperiod (int, required), input (string, default "Close").
func SMA(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 20)
	input := resolveInput(data, params)
	// When input is a computed nested series (e.g. sma(input=ewo(...))), it may
	// contain NaN from indicator warmup. talib.Sma uses a running sum that is
	// permanently poisoned by NaN, so fall back to the per-window nanAwareSMA.
	if _, ok := params["_computed_input"]; ok {
		return nanAwareSMA(input, period), nil
	}
	return nanFillLeadingWarmup(talib.Sma(input, period)), nil
}

// EMA computes Exponential Moving Average.
// Params: timeperiod (int, required), input (string, default "Close").
func EMA(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 20)
	input := resolveInput(data, params)
	// When input is a computed nested series (e.g. ema(input=rsi(14))), it may
	// carry leading NaN from indicator warmup. talib.Ema seeds from the first
	// `period` values and is permanently poisoned by that NaN, so fall back to
	// the NaN-aware EWM which seeds from the first finite value.
	if _, ok := params["_computed_input"]; ok {
		return nanAwareEWM(input, period), nil
	}
	return nanFillLeadingWarmup(talib.Ema(input, period)), nil
}

// RSI computes Relative Strength Index.
// Params: timeperiod (int, default 14), input (string, default "Close").
func RSI(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 14)
	input := resolveInput(data, params)
	return nanFillLeadingWarmup(talib.Rsi(input, period)), nil
}

// ROC computes Rate of Change.
// Params: timeperiod (int, default 10), input (string, default "Close").
func ROC(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 10)
	input := resolveInput(data, params)
	// TA-Lib's lookback exactly: ROC is 0 wherever the value is unchanged, and blanking every leading 0 emptied a ROC of
	// a flat start (a ROC of rsi(14) on a steady rise, where RSI stays at 100) for good.
	return blankFirst(talib.Roc(input, period), period), nil
}

// ATR computes Average True Range.
// Params: timeperiod (int, default 14).
func ATR(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 14)
	return nanFillLeadingWarmup(talib.Atr(data.High, data.Low, data.Close, period)), nil
}

// CCI computes Commodity Channel Index using go-talib.
// Params: timeperiod (int, default 20).
func CCI(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 20)
	return nanFillLeadingWarmup(talib.Cci(data.High, data.Low, data.Close, period)), nil
}

// WILLR computes Williams %R.
// Params: timeperiod (int, default 14).
func WILLR(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 14)
	// TA-Lib's lookback exactly: %R is 0 on a close at the window's high.
	return blankFirst(talib.WillR(data.High, data.Low, data.Close, period), period-1), nil
}

// MADistancePct returns the absolute percent distance of the price from a
// moving average: abs(price - ma) / ma * 100. Compare it to a bare number to
// scan for stocks trading within ±x% of a moving average, e.g.
// ma_distance_pct(50)[-1] < 2 (within 2% of the 50-period SMA).
// Params: timeperiod (int, default 20), ma_type (string, default "SMA"; any
// MA Add Alert offers), input (string, default "Close"). The distance is
// measured from the input series to the MA the named MA indicator draws
// (maForDistance), so "price near the 20 T3" and "price above the 20 T3" read
// the same line. A custom input compares that series to its own MA.
// sign ('abs' | 'signed'), default 'abs': 'signed' keeps the side, (price − ma)
// ÷ ma × 100, negative below the MA, as Charts' "% from MA" draws unless its
// Distance is Absolute (reit-viz/docs/indicator-gaps-plan.md §3.1).
func MADistancePct(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 20)
	maType := strings.ToUpper(paramString(params, "ma_type", "SMA"))
	sign, err := paramChoice(params, "sign", "abs", "abs", "signed")
	if err != nil {
		return nil, fmt.Errorf("ma_distance_pct: %w", err)
	}
	price := resolveInput(data, params)
	ma, err := maForDistance(data, params, price, maType, period)
	if err != nil {
		return nil, err
	}

	n := len(price)
	out := make([]float64, n)
	for i := 0; i < n; i++ {
		p, m := price[i], ma[i]
		// Guard the warmup window (talib returns 0), a zero MA, and NaN on
		// either side — otherwise the division yields Inf/NaN silently.
		if m == 0 || p != p || m != m {
			out[i] = math.NaN()
			continue
		}
		out[i] = (p - m) / m * 100
		if sign == "abs" {
			out[i] = math.Abs((p-m)/m) * 100
		}
	}
	return out, nil
}

// maForDistance is the MA ma_distance_pct measures from: the line the named MA
// indicator draws on these bars. t3(n) runs on (H+L+2C)/4, frama(n) on the
// high/low midpoint and vwma(n) weights by volume, so those three are computed
// from the bars, not from the bare input. Every other type is fMa on the input.
// Until 2026-12 any type fMa didn't know became an HMA without a word
// (indicator-set-parity-plan.md §2.5).
func maForDistance(data *OHLCV, params map[string]interface{}, price []float64, maType string, period int) ([]float64, error) {
	_, computed := params["_computed_input"]
	custom := computed || !strings.EqualFold(paramString(params, "input", "Close"), "Close")
	switch maType {
	case "T3":
		if !custom {
			return T3(data, map[string]interface{}{"length": period})
		}
	case "FRAMA":
		if custom {
			return nil, fmt.Errorf("ma_distance_pct: FRAMA reads the bars' highs and lows, so it can't take a custom input")
		}
		return FRAMA(data, map[string]interface{}{"length": period})
	case "VWMA":
		return vwmaSeries(price, data.Volume, period), nil
	}
	if err := checkMaType("ma_distance_pct", maType); err != nil {
		return nil, err
	}
	if maType == "HMA" {
		// The line hma(n) draws: empty until it has a reading (hmaLookback), not twice the half-length WMA.
		return blankFirst(fMa(price, maType, period), hmaLookback(period)), nil
	}
	if maType == "SLSMA" {
		// The line slsma(n) draws: a regression of a regression, empty until the outer one's window holds no warm-up
		// zero of the inner one (bar 2(n−1)), not from bar n−1 on those zeros.
		return blankFirst(fMa(price, maType, period), 2*(period-1)), nil
	}
	return fMa(price, maType, period), nil
}

// VolumeRatio returns volume / SMA(volume, period) for each bar.
// Params: timeperiod (int, default 20). Used for volume_above_average / volume_spike conditions.
func VolumeRatio(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 20)
	volSma := talib.Sma(data.Volume, period)
	n := len(data.Volume)
	out := make([]float64, n)
	for i := 0; i < n; i++ {
		if i < period-1 || volSma[i] == 0 || volSma[i] != volSma[i] {
			out[i] = math.NaN()
			continue
		}
		out[i] = data.Volume[i] / volSma[i]
	}
	return out, nil
}

// nanFillLeadingWarmup replaces the leading contiguous run of exact-zero values
// that go-talib writes for an indicator's warmup period with NaN, in place.
//
// go-talib zero-fills warmup positions rather than NaN-filling them. Left as 0,
// a boundary lookup like sma(50)[-2] on a series only just long enough returns
// 0 and is compared as if it were a real value — bypassing the evaluator's NaN
// guard and mis-evaluating crossover conditions (e.g. close[-2] > sma[-2] reads
// true against a 0 MA). Only the leading run is touched, so legitimate mid-series
// zeros (ROC, oscillators) are preserved; the sole edge is a genuine leading 0.0
// — essentially never for a moving average of positive prices — which is treated
// as still-warming, which is the safe reading for the data-starved case this fixes.
func nanFillLeadingWarmup(v []float64) []float64 {
	for i := 0; i < len(v); i++ {
		if v[i] != 0 {
			break
		}
		v[i] = math.NaN()
	}
	return v
}
