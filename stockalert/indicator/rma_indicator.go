package indicator

// RMAIndicator exposes Wilder's smoothed moving average (RMA / SMMA) as a
// first-class indicator so it can be called by name (e.g. rma(14)) and selected
// as an MA type. The slice-level RMA lives in types.go and is reused here.
// Params: timeperiod (int, default 14), input (string, default "Close").
func RMAIndicator(data *OHLCV, params map[string]interface{}) ([]float64, error) {
	period := paramInt(params, "timeperiod", 14)
	input := resolveInput(data, params)
	return RMA(input, period), nil
}
