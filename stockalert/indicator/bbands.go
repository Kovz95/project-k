package indicator

import (
	"fmt"

	"github.com/markcheno/go-talib"
)

// BBANDS computes Bollinger Bands.
// Params: timeperiod (int, default 20), std_dev (float64, default 2.0),
// input (string/nested indicator, default "Close"),
//
//	type (string: "upper", "middle", "lower", default "upper").
//
// When computed over a nested indicator source (e.g. bbands(input=rsi(14))) the
// bands are computed NaN-aware (SMA middle + population std-dev, matching
// talib.BBands' convention) so the indicator's leading-NaN warmup doesn't
// poison the running sums.
func BBANDS(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 20)
	stdDev := paramFloat(params, "std_dev", 2.0)
	outputType := paramString(params, "type", "upper")
	input := resolveInput(data, params)

	var upper, middle, lower []float64
	if _, ok := params["_computed_input"]; ok {
		middle = nanAwareSMA(input, period)
		sd := nanAwareRollingStdDev(input, period, 1.0)
		upper = make([]float64, len(middle))
		lower = make([]float64, len(middle))
		for i := range middle {
			upper[i] = middle[i] + stdDev*sd[i]
			lower[i] = middle[i] - stdDev*sd[i]
		}
	} else {
		upper, middle, lower = talib.BBands(input, period, stdDev, stdDev, talib.SMA)
	}

	switch outputType {
	case "upper":
		return upper, nil
	case "middle":
		return middle, nil
	case "lower":
		return lower, nil
	default:
		return nil, fmt.Errorf("BBANDS type must be 'upper', 'middle', or 'lower', got %q", outputType)
	}
}
