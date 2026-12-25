package indicator

// RatioOHLCV synthesizes a ratio series (numerator / denominator) from two price
// series, aligned by Date. It is the shared primitive for evaluating pair/ratio
// signals — the scanner's pair mode uses it, and the alert engine can adopt it.
//
// Alignment: only dates present in BOTH series produce an output bar, emitted in
// the numerator's (chronological) order. Each OHLC field is divided pairwise
// (open/open, high/high, low/low, close/close). Bars where any denominator field
// is non-positive are dropped, so the result never contains Inf/NaN from a bad
// divisor. Volume of a ratio is undefined, so it is set to 0 (volume-based
// indicators are meaningless on a ratio and should not be used).
//
// Both inputs must have Dates populated (the scanner loaders always do). If
// either lacks Dates or they share no common date, the result is an empty OHLCV.
//
// Valuations (valuation-alerts-and-lists-plan.md step V4): when the legs carry
// them, the ratio carries both, each leg's and its closes on the ratio's bars,
// and valuation() reads leg A's ÷ leg B's (valuation.go). Legs that carry none
// leave the ratio refused.
func RatioOHLCV(numerator, denominator *OHLCV) *OHLCV {
	out := &OHLCV{Valuations: ratioValuations}
	if numerator == nil || denominator == nil {
		return out
	}
	n, d := numerator, denominator
	if len(n.Dates) != n.Len() || len(d.Dates) != d.Len() {
		return out
	}

	// Index the denominator by date for O(1) lookup. On duplicate dates the last
	// bar wins, matching how a map overwrite behaves; price loaders don't emit
	// duplicates, so this is not a practical concern.
	denByDate := make(map[string]int, d.Len())
	for i, date := range d.Dates {
		denByDate[date] = i
	}

	var ia, ib []int // each ratio bar's index in the numerator's bars and the denominator's
	for i, date := range n.Dates {
		j, ok := denByDate[date]
		if !ok {
			continue
		}
		do, dh, dl, dc := d.Open[j], d.High[j], d.Low[j], d.Close[j]
		// Require positive denominators so every emitted bar is finite. Close is
		// the field indicators lean on; guard the others too so OHLC stays clean.
		if do <= 0 || dh <= 0 || dl <= 0 || dc <= 0 {
			continue
		}
		out.Open = append(out.Open, n.Open[i]/do)
		out.High = append(out.High, n.High[i]/dh)
		out.Low = append(out.Low, n.Low[i]/dl)
		out.Close = append(out.Close, n.Close[i]/dc)
		out.Volume = append(out.Volume, 0)
		out.Dates = append(out.Dates, date)
		ia, ib = append(ia, i), append(ib, j)
	}

	out.Valuations = ratioValuationsOn(n, d, ia, ib)
	return out
}
