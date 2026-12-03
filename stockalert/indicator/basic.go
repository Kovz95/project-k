package indicator

import (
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
	return nanFillLeadingWarmup(talib.Roc(input, period)), nil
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
	return nanFillLeadingWarmup(talib.WillR(data.High, data.Low, data.Close, period)), nil
}

// MADistancePct returns the absolute percent distance of the price from a
// moving average: abs(price - ma) / ma * 100. Compare it to a bare number to
// scan for stocks trading within ±x% of a moving average, e.g.
// ma_distance_pct(50)[-1] < 2 (within 2% of the 50-period SMA).
// Params: timeperiod (int, default 20), ma_type (string, default "SMA";
// one of SMA/EMA/HMA/WMA/RMA), input (string, default "Close"). The MA is
// computed on the input series and the distance is measured from that same
// series, so a custom input compares that series to its own MA.
func MADistancePct(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 20)
	maType := strings.ToUpper(paramString(params, "ma_type", "SMA"))
	price := resolveInput(data, params)
	ma := fMa(price, maType, period)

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
		out[i] = math.Abs((p-m)/m) * 100
	}
	return out, nil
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
