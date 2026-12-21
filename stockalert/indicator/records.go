package indicator

import "fmt"

// A RecordFunc is a drawing with more than a value a bar: rows of width numbers
// each, such as MACD S/R's levels with their spans, which Charts draws
// (reit-viz/client/src/lib/engine/charts.ts). They are not in the Registry, so
// no alert reads them: a row can name a later bar, which a condition must never
// see. The research pages' own indicators are record functions too (research.go),
// one row a bar: several lines of one computation, which only research reads. extra is the function's own column, one value a bar, when it takes one. A
// nested input (ind_response_legs' indicator) comes as params["_computed_<key>"],
// computed by the caller (apps/engine_wasm), as the evaluator passes it.
type RecordFunc func(data *OHLCV, params map[string]interface{}, extra []float64) (rows []float64, width int, err error)

var recordFuncs = map[string]RecordFunc{
	"macd_sr_levels":    MACDSRLevels,
	"ind_response_legs": IndResponseLegs,
	// The research pages' own indicators (research.go): one row a bar.
	"harsi_charts_candles":  HARSIChartsCandles,
	"harsi_charts_rsi_live": HARSIChartsRsiLive,
	"line_ha_colors":        LineHAColors,
	"tva":                   TVA,
	"harsi_charts":          HARSICharts,
	"ma_slope_series":       MASlopeSeries,
	"trend_template_parts":  TrendTemplateParts,
	// Charts' own tools (one-indicator-library step 8 part 2): one row a bar.
	"ha_candles":         HACandles,
	"own_deciles":        OwnDeciles,
	"kalman_trend_lines": KalmanTrendLines,
	// Read at chosen bars (extra marks them; the last bar without): one row a bar, or more.
	"fib_levels": FibLevelsAt,
	// Charts' Bases: the bases on these closes, then the walk's events.
	"bases": Bases,
	// Charts' Major Levels at chosen bars: a row a level's turn.
	"major_levels": MajorLevelsAt,
	// Charts' Fractal Trendlines: every pivot and cross of the walk auto_trendline_* read.
	"auto_trendline_events": AutoTrendlineEvents,
	// Charts' Trendlines v2: its pivots and breaks, then the lines it draws on the last bar.
	"trendlines_v2_lines": TrendlinesV2Lines,
	// Similar Setups' features (setup_features.go): one column a feature.
	"setup_features": SetupFeatures,
}

// RecordNames lists the record functions.
func RecordNames() []string {
	out := make([]string, 0, len(recordFuncs))
	for k := range recordFuncs {
		out = append(out, k)
	}
	return out
}

// Records runs the named record function on the bars. A go-talib panic (bars too few for a period) is an error, as
// the evaluator makes it one: in the browser's engine a panic would stop the engine.
func Records(name string, data *OHLCV, params map[string]interface{}, extra []float64) (rows []float64, width int, err error) {
	f, ok := recordFuncs[name]
	if !ok {
		return nil, 0, fmt.Errorf("%q draws no records", name)
	}
	if params == nil {
		params = map[string]interface{}{}
	}
	defer func() {
		if r := recover(); r != nil {
			rows, width, err = nil, 0, fmt.Errorf("%s panicked (data may be too short): %v", name, r)
		}
	}()
	return f(data, params, extra)
}
