package indicator

// movingAverages are the indicators that smooth a price: one above another
// reads as an uptrend, which a signal's default direction relies on.
var movingAverages = map[string]bool{
	"sma": true, "ema": true, "hma": true, "wma": true, "rma": true, "lsma": true, "slsma": true, "t3": true,
	"dema": true, "tema": true, "trima": true, "vwma": true, "alma": true, "zlema": true, "vidya": true,
	"mcginley": true, "kalman": true, "kama": true, "frama": true, "linear_reg": true,
	"ichimoku_conversion": true, "ichimoku_base": true, "ichimoku_span_a": true,
}

// IsMovingAverage reports whether an indicator smooths a price.
func IsMovingAverage(name string) bool { return movingAverages[name] }
