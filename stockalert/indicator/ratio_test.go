package indicator

import "testing"

func TestRatioOHLCV_AlignsAndDivides(t *testing.T) {
	num := &OHLCV{
		Open:  []float64{10, 20, 30},
		High:  []float64{11, 21, 31},
		Low:   []float64{9, 19, 29},
		Close: []float64{10, 20, 30},
		Dates: []string{"2024-01-01", "2024-01-02", "2024-01-03"},
	}
	den := &OHLCV{
		Open:  []float64{2, 4, 5},
		High:  []float64{2, 4, 5},
		Low:   []float64{2, 4, 5},
		Close: []float64{2, 4, 5},
		Dates: []string{"2024-01-02", "2024-01-03", "2024-01-04"},
	}

	// Common dates are only 2024-01-02 and 2024-01-03. Alignment is by DATE, and
	// the two series are offset by a day, so on 2024-01-02 numerator=20 meets
	// denominator=2 (den's first bar), and on 2024-01-03 numerator=30 meets
	// denominator=4.
	r := RatioOHLCV(num, den)
	if r.Len() != 2 {
		t.Fatalf("expected 2 aligned bars, got %d", r.Len())
	}
	if r.Dates[0] != "2024-01-02" || r.Dates[1] != "2024-01-03" {
		t.Fatalf("unexpected aligned dates: %v", r.Dates)
	}
	if r.Close[0] != 10 { // 20 / 2
		t.Fatalf("expected close[0] == 10, got %v", r.Close[0])
	}
	if r.Close[1] != 7.5 { // 30 / 4
		t.Fatalf("expected close[1] == 7.5, got %v", r.Close[1])
	}
	if r.Volume[0] != 0 {
		t.Fatalf("ratio volume should be 0, got %v", r.Volume[0])
	}
}

func TestRatioOHLCV_DropsNonPositiveDenominator(t *testing.T) {
	num := &OHLCV{
		Open:  []float64{10, 20},
		High:  []float64{10, 20},
		Low:   []float64{10, 20},
		Close: []float64{10, 20},
		Dates: []string{"2024-01-01", "2024-01-02"},
	}
	den := &OHLCV{
		Open:  []float64{0, 5},
		High:  []float64{0, 5},
		Low:   []float64{0, 5},
		Close: []float64{0, 5},
		Dates: []string{"2024-01-01", "2024-01-02"},
	}

	r := RatioOHLCV(num, den)
	if r.Len() != 1 || r.Dates[0] != "2024-01-02" {
		t.Fatalf("expected only the positive-denominator bar, got len=%d dates=%v", r.Len(), r.Dates)
	}
}

func TestRatioOHLCV_NoCommonDatesIsEmpty(t *testing.T) {
	num := &OHLCV{Open: []float64{1}, High: []float64{1}, Low: []float64{1}, Close: []float64{1}, Dates: []string{"2024-01-01"}}
	den := &OHLCV{Open: []float64{1}, High: []float64{1}, Low: []float64{1}, Close: []float64{1}, Dates: []string{"2024-02-01"}}
	if r := RatioOHLCV(num, den); r.Len() != 0 {
		t.Fatalf("expected empty result, got %d bars", r.Len())
	}
}
