package indicator

import (
	"fmt"
	"math"
	"strings"

	"github.com/markcheno/go-talib"
)

// parseMaSlopeConfig resolves the ma_slope_curve_* parameters into the engine
// config. Keys are snake_case; defaults follow the spec (§2). `period` also
// accepts the legacy `ma_len` key, and `normalization` accepts `norm_mode`.
func parseMaSlopeConfig(params map[string]interface{}) maSlopeConfig {
	return maSlopeConfig{
		maType:          strings.ToUpper(paramString(params, "ma_type", "EMA")),
		period:          paramInt(params, "period", paramInt(params, "ma_len", 50)),
		slopeLookback:   paramInt(params, "slope_lookback", 3),
		measure:         paramString(params, "measure", "diff"),
		normalization:   paramString(params, "normalization", paramString(params, "norm_mode", "ma")),
		thresholdMode:   paramString(params, "threshold_mode", "mad"),
		thresholdK:      paramFloat(params, "threshold_k", 0.3),
		tCrit:           paramFloat(params, "t_crit", 2),
		confirmBars:     paramInt(params, "confirm_bars", 1),
		minBarsBetween:  paramInt(params, "min_bars_between", 5),
		detectCurvature: paramBool(params, "detect_curvature", true),
		trendFilter:     paramString(params, "trend_filter", "off"),
		atrLen:          paramInt(params, "atr_len", 14),
	}
}

// checkMaSlopeType refuses an MA type the slope engine can't compute (SMA and
// EMA are its own, FRAMA reads the bars' highs and lows, the rest go through fMa).
func checkMaSlopeType(params map[string]interface{}) error {
	t := parseMaSlopeConfig(params).maType
	if t == "FRAMA" {
		_, computed := params["_computed_input"]
		if computed || !strings.EqualFold(paramString(params, "input", "Close"), "Close") {
			return fmt.Errorf("ma_slope_curve: FRAMA reads the bars' highs and lows, so it can't take a custom input")
		}
		return nil
	}
	return checkMaType("ma_slope_curve", t)
}

// fMaTypes are the MA types fMa computes on a bare series. FRAMA (highs and
// lows) and VWMA (volume) need more than one series, so they aren't here.
var fMaTypes = map[string]bool{
	"SMA": true, "EMA": true, "HMA": true, "WMA": true, "RMA": true, "SMMA": true, "DEMA": true, "TEMA": true,
	"TRIMA": true, "ZLEMA": true, "ALMA": true, "VIDYA": true, "MCGINLEY": true, "KALMAN": true,
	"KAMA": true, "LSMA": true, "SLSMA": true, "T3": true,
}

// checkMaType refuses an MA type fMa can't compute. Before, fMa quietly drew an
// HMA for any type it didn't know, so "price near the 20 KAMA" measured from an
// HMA (indicator-set-parity-plan.md §2.5).
func checkMaType(fn, maType string) error {
	if !fMaTypes[maType] {
		return fmt.Errorf("%s: ma_type %q isn't one it can compute", fn, maType)
	}
	return nil
}

// fMa returns MA of src by type (see fMaTypes). Callers check the type first
// (checkMaType); an unknown one gets an empty line, never a stand-in MA.
func fMa(src []float64, maType string, maLen int) []float64 {
	switch maType {
	case "SMA":
		return talib.Sma(src, maLen)
	case "EMA":
		return talib.Ema(src, maLen)
	case "HMA":
		return computeHMA(src, maLen)
	case "WMA":
		return talib.Wma(src, maLen)
	case "RMA", "SMMA":
		return RMA(src, maLen)
	case "DEMA":
		return talib.Dema(src, maLen)
	case "TEMA":
		return talib.Tema(src, maLen)
	case "TRIMA":
		return talib.Trima(src, maLen)
	case "ZLEMA":
		return zlemaSeries(src, maLen)
	case "ALMA":
		return almaSeries(src, maLen, 0.85, 6.0)
	case "VIDYA":
		return vidyaSeries(src, maLen)
	case "MCGINLEY":
		return mcginleySeries(src, maLen)
	case "KALMAN":
		return kalmanSeries(src, 25.0, 1.0)
	case "KAMA":
		return kamaSeries(src, maLen, 0.666, 0.0645)
	case "LSMA":
		return talib.LinearReg(src, maLen)
	case "SLSMA":
		return talib.LinearReg(talib.LinearReg(src, maLen), maLen)
	case "T3":
		return t3Series(src, maLen, 0.7)
	default:
		return nanSliceF(len(src))
	}
}

// fSmooth smooths x by type (None, EMA, SMA, RMA).
// All variants are NaN-aware: leading NaN values in x do not poison the
// running sum/state. Output is NaN wherever the window still contains NaN.
func fSmooth(x []float64, smoothType string, smoothLen int) []float64 {
	switch smoothType {
	case "None", "":
		return x
	case "EMA":
		return nanAwareEWM(x, smoothLen)
	case "SMA":
		return nanAwareSMA(x, smoothLen)
	case "RMA":
		return nanAwareRMA(x, smoothLen)
	default:
		return nanAwareEWM(x, smoothLen)
	}
}

// nanAwareSMA computes SMA(period) without propagating NaN through the running
// sum. Any window that contains at least one NaN produces NaN; once all values
// in the window are valid, the standard per-window mean is returned.
func nanAwareSMA(x []float64, period int) []float64 {
	n := len(x)
	out := make([]float64, n)
	for i := 0; i < n; i++ {
		if i < period-1 {
			out[i] = math.NaN()
			continue
		}
		sum := 0.0
		bad := false
		for j := i - period + 1; j <= i; j++ {
			if math.IsNaN(x[j]) {
				bad = true
				break
			}
			sum += x[j]
		}
		if bad {
			out[i] = math.NaN()
		} else {
			out[i] = sum / float64(period)
		}
	}
	return out
}

// nanAwareEWM is like EWM but seeds itself from the first non-NaN value rather
// than from index 0, so leading NaN values do not poison the recursive state.
func nanAwareEWM(x []float64, span int) []float64 {
	n := len(x)
	out := make([]float64, n)
	for i := range out {
		out[i] = math.NaN()
	}
	alpha := 2.0 / (float64(span) + 1.0)
	started := false
	prev := 0.0
	for i := 0; i < n; i++ {
		if math.IsNaN(x[i]) {
			continue
		}
		if !started {
			prev = x[i]
			out[i] = prev
			started = true
		} else {
			prev = alpha*x[i] + (1-alpha)*prev
			out[i] = prev
		}
	}
	return out
}

// nanAwareRollingStdDev computes a rolling population standard deviation
// (ddof=0) with the same NaN semantics as nanAwareSMA: any window that
// contains at least one NaN produces NaN; once the window is fully valid the
// standard per-window std dev is returned. nbdev is a scalar multiplier
// matching talib.StdDev's inNbDev convention (1.0 = plain std dev).
func nanAwareRollingStdDev(x []float64, period int, nbdev float64) []float64 {
	n := len(x)
	out := make([]float64, n)
	for i := 0; i < n; i++ {
		if i < period-1 {
			out[i] = math.NaN()
			continue
		}
		sum := 0.0
		bad := false
		for j := i - period + 1; j <= i; j++ {
			if math.IsNaN(x[j]) {
				bad = true
				break
			}
			sum += x[j]
		}
		if bad {
			out[i] = math.NaN()
			continue
		}
		mean := sum / float64(period)
		variance := 0.0
		for j := i - period + 1; j <= i; j++ {
			d := x[j] - mean
			variance += d * d
		}
		out[i] = math.Sqrt(variance/float64(period)) * nbdev
	}
	return out
}

// nanAwareDEMA computes Double EMA (2*EWM - EWM(EWM)) using nanAwareEWM so
// that NaN-prefixed input does not poison the recursive state.
func nanAwareDEMA(x []float64, length int) []float64 {
	ma1 := nanAwareEWM(x, length)
	ma2 := nanAwareEWM(ma1, length)
	out := make([]float64, len(x))
	for i := range out {
		out[i] = 2*ma1[i] - ma2[i]
	}
	return out
}

// nanAwareTEMA computes Triple EMA (3*ma1 - 3*ma2 + ma3) using nanAwareEWM.
func nanAwareTEMA(x []float64, length int) []float64 {
	ma1 := nanAwareEWM(x, length)
	ma2 := nanAwareEWM(ma1, length)
	ma3 := nanAwareEWM(ma2, length)
	out := make([]float64, len(x))
	for i := range out {
		out[i] = 3*(ma1[i]-ma2[i]) + ma3[i]
	}
	return out
}

// nanAwareRMA is like RMA but seeds itself from the first non-NaN value.
func nanAwareRMA(x []float64, length int) []float64 {
	n := len(x)
	out := make([]float64, n)
	for i := range out {
		out[i] = math.NaN()
	}
	if length <= 0 {
		return out
	}
	alpha := 1.0 / float64(length)
	started := false
	prev := 0.0
	for i := 0; i < n; i++ {
		if math.IsNaN(x[i]) {
			continue
		}
		if !started {
			prev = x[i]
			out[i] = prev
			started = true
		} else {
			prev = alpha*x[i] + (1-alpha)*prev
			out[i] = prev
		}
	}
	return out
}

// maSlopeCurveCalc runs the numerically-precise engine (ma_slope_engine.go) and
// maps its output onto the nine ma_slope_curve_* series.
//
//   - ma / slope / curve  → the engine's ma, normalized slope, curvature.
//   - turnUp / turnDn      → 1.0 at bars with a confirmed SLOPE up/down event.
//   - bendUp / bendDn      → 1.0 at bars with a CURVATURE up/down event.
//   - earlyUp / earlyDn    → alias of bendUp/bendDn (curvature flips ARE the
//     early accel/decel warnings per the spec); kept so stored alerts referring
//     to the early_* signals keep resolving.
//
// Pulse series are NaN through warmup (bars before warmupIdx) and 0.0 elsewhere,
// with 1.0 stamped on event bars.
func maSlopeCurveCalc(data *OHLCV, params map[string]interface{}) (
	ma, slope, curve []float64,
	turnUp, turnDn, bendUp, bendDn, earlyUp, earlyDn []float64,
) {
	cfg := parseMaSlopeConfig(params)
	src := resolveInput(data, params)
	res := computeMaSlopeSeries(src, data.High, data.Low, cfg)
	n := len(src)

	ma = res.ma
	slope = res.slope
	curve = res.curvature

	turnUp = pulseBase(n, res.warmupIdx)
	turnDn = pulseBase(n, res.warmupIdx)
	bendUp = pulseBase(n, res.warmupIdx)
	bendDn = pulseBase(n, res.warmupIdx)
	earlyUp = pulseBase(n, res.warmupIdx)
	earlyDn = pulseBase(n, res.warmupIdx)

	for _, e := range res.events {
		if e.Idx < 0 || e.Idx >= n {
			continue
		}
		switch {
		case e.Kind == "slope" && e.Dir == "up":
			turnUp[e.Idx] = 1
		case e.Kind == "slope" && e.Dir == "down":
			turnDn[e.Idx] = 1
		case e.Kind == "curvature" && e.Dir == "up":
			bendUp[e.Idx] = 1
			earlyUp[e.Idx] = 1
		case e.Kind == "curvature" && e.Dir == "down":
			bendDn[e.Idx] = 1
			earlyDn[e.Idx] = 1
		}
	}
	return ma, slope, curve, turnUp, turnDn, bendUp, bendDn, earlyUp, earlyDn
}

// pulseBase returns a length-n series that is NaN for bars before warmupIdx
// (or everywhere when warmupIdx < 0, i.e. no valid slope) and 0.0 otherwise.
func pulseBase(n, warmupIdx int) []float64 {
	out := make([]float64, n)
	for i := 0; i < n; i++ {
		if warmupIdx < 0 || i < warmupIdx {
			out[i] = math.NaN()
		} else {
			out[i] = 0
		}
	}
	return out
}

// MaSlopeCurveMA returns the MA line. Params: ma_len/timeperiod, ma_type, input, slope_lookback, smooth_type, smooth_len, norm_mode, atr_len, slope_thr, curve_thr.
func MaSlopeCurveMA(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	if err := checkMaSlopeType(params); err != nil {
		return nil, err
	}
	ma, _, _, _, _, _, _, _, _ := maSlopeCurveCalc(data, params)
	return ma, nil
}

// MaSlopeCurveSlope returns the normalized slope series.
func MaSlopeCurveSlope(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	if err := checkMaSlopeType(params); err != nil {
		return nil, err
	}
	_, slope, _, _, _, _, _, _, _ := maSlopeCurveCalc(data, params)
	return slope, nil
}

// MaSlopeCurveCurve returns the normalized curvature series.
func MaSlopeCurveCurve(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	if err := checkMaSlopeType(params); err != nil {
		return nil, err
	}
	_, _, curve, _, _, _, _, _, _ := maSlopeCurveCalc(data, params)
	return curve, nil
}

// MaSlopeCurveTurnUp returns 1 on slope turn-up pulse bars, 0 otherwise.
func MaSlopeCurveTurnUp(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	if err := checkMaSlopeType(params); err != nil {
		return nil, err
	}
	_, _, _, turnUp, _, _, _, _, _ := maSlopeCurveCalc(data, params)
	return turnUp, nil
}

// MaSlopeCurveTurnDn returns 1 on slope turn-down pulse bars, 0 otherwise.
func MaSlopeCurveTurnDn(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	if err := checkMaSlopeType(params); err != nil {
		return nil, err
	}
	_, _, _, _, turnDn, _, _, _, _ := maSlopeCurveCalc(data, params)
	return turnDn, nil
}

// MaSlopeCurveBendUp returns 1 on curvature bend-up pulse bars, 0 otherwise.
func MaSlopeCurveBendUp(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	if err := checkMaSlopeType(params); err != nil {
		return nil, err
	}
	_, _, _, _, _, bendUp, _, _, _ := maSlopeCurveCalc(data, params)
	return bendUp, nil
}

// MaSlopeCurveBendDn returns 1 on curvature bend-down pulse bars, 0 otherwise.
func MaSlopeCurveBendDn(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	if err := checkMaSlopeType(params); err != nil {
		return nil, err
	}
	_, _, _, _, _, _, bendDn, _, _ := maSlopeCurveCalc(data, params)
	return bendDn, nil
}

// MaSlopeCurveEarlyUp returns 1 on early bend-up pulse bars, 0 otherwise.
func MaSlopeCurveEarlyUp(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	if err := checkMaSlopeType(params); err != nil {
		return nil, err
	}
	_, _, _, _, _, _, _, earlyUp, _ := maSlopeCurveCalc(data, params)
	return earlyUp, nil
}

// MaSlopeCurveEarlyDn returns 1 on early bend-down pulse bars, 0 otherwise.
func MaSlopeCurveEarlyDn(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	if err := checkMaSlopeType(params); err != nil {
		return nil, err
	}
	_, _, _, _, _, _, _, _, earlyDn := maSlopeCurveCalc(data, params)
	return earlyDn, nil
}
