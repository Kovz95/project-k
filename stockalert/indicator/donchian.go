package indicator

import (
	"math"

	"github.com/markcheno/go-talib"
)

// donchianHigh and donchianLow are TA-Lib's MAX and MIN with the first length−1 bars empty: go-talib writes 0
// there, which made the channel's upper line 0 and its position 0.5 on a new listing's first bars (warmup.go).
// Ichimoku's lines are built on them too.
func donchianHigh(high []float64, length int) []float64 {
	return blankFirst(talib.Max(high, length), length-1)
}

func donchianLow(low []float64, length int) []float64 {
	return blankFirst(talib.Min(low, length), length-1)
}

// DonchianUpper returns the highest high over the period.
// Params: length (int, default 20), offset (int, default 0).
func DonchianUpper(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	length := paramInt(params, "length", 20)
	offset := paramInt(params, "offset", 0)

	upper := donchianHigh(data.High, length)
	if offset != 0 {
		upper = Shift(upper, offset)
	}
	return upper, nil
}

// DonchianLower returns the lowest low over the period.
// Params: length (int, default 20), offset (int, default 0).
func DonchianLower(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	length := paramInt(params, "length", 20)
	offset := paramInt(params, "offset", 0)

	lower := donchianLow(data.Low, length)
	if offset != 0 {
		lower = Shift(lower, offset)
	}
	return lower, nil
}

// DonchianBasis returns the midline (upper + lower) / 2.
// Params: length (int, default 20), offset (int, default 0).
func DonchianBasis(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	length := paramInt(params, "length", 20)
	offset := paramInt(params, "offset", 0)

	upper := donchianHigh(data.High, length)
	lower := donchianLow(data.Low, length)

	basis := make([]float64, len(upper))
	for i := range basis {
		basis[i] = (upper[i] + lower[i]) / 2
	}
	if offset != 0 {
		basis = Shift(basis, offset)
	}
	return basis, nil
}

// DonchianWidth returns the channel width (upper - lower).
// Params: length (int, default 20).
func DonchianWidth(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	length := paramInt(params, "length", 20)

	upper := donchianHigh(data.High, length)
	lower := donchianLow(data.Low, length)

	width := make([]float64, len(upper))
	for i := range width {
		width[i] = upper[i] - lower[i]
	}
	return width, nil
}

// DonchianPosition returns price position within the channel (0 to 1).
// Params: length (int, default 20).
func DonchianPosition(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	length := paramInt(params, "length", 20)

	upper := donchianHigh(data.High, length)
	lower := donchianLow(data.Low, length)

	pos := make([]float64, len(upper))
	for i := range pos {
		w := upper[i] - lower[i]
		if math.IsNaN(w) {
			pos[i] = math.NaN() // the warm-up: no channel yet
		} else if w == 0 {
			pos[i] = 0.5
		} else {
			pos[i] = (data.Close[i] - lower[i]) / w
		}
	}
	return pos, nil
}
