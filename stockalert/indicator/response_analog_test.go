package indicator

import (
	"math"
	"testing"
)

// synthLegs builds an indicator series that makes `cycles` identical
// triangle-wave legs of amplitude amp over `half` bars each way, plus a price
// series that responds to each up-leg by a chosen percentage. The final
// (current) up-leg is in progress with a muted price response.
func synthLegs(cycles, half int, amp float64, responses []float64, curResp float64) (*OHLCV, []float64) {
	var x, closes []float64
	price := 100.0
	// Each cycle: up-leg then down-leg. Price rises by responses[c]% over the
	// up-leg (linearly) and gives it all back over the down-leg.
	for c := 0; c < cycles; c++ {
		start := price
		for b := 0; b <= half; b++ {
			x = append(x, amp*float64(b)/float64(half))
			closes = append(closes, start*(1+responses[c]/100*float64(b)/float64(half)))
		}
		top := closes[len(closes)-1]
		for b := 1; b <= half; b++ {
			x = append(x, amp-amp*float64(b)/float64(half))
			closes = append(closes, top-(top-start)*float64(b)/float64(half))
		}
		price = closes[len(closes)-1]
	}
	// Current up-leg in progress: half the amplitude, muted price response.
	start := price
	for b := 1; b <= half/2; b++ {
		x = append(x, amp*float64(b)/float64(half))
		closes = append(closes, start*(1+curResp/100*float64(b)/float64(half/2)))
	}
	n := len(x)
	d := &OHLCV{
		Open: append([]float64(nil), closes...), High: append([]float64(nil), closes...),
		Low: append([]float64(nil), closes...), Close: closes, Volume: make([]float64, n),
	}
	return d, x
}

func TestResponseAnalog_UnderResponseIsLowPercentile(t *testing.T) {
	// Four past up-legs where price rose 4%, 5%, 6%, 7% over the full leg;
	// the current up-leg is half-way with price up only 0.5%.
	d, x := synthLegs(4, 10, 20, []float64{4, 5, 6, 7}, 0.5)
	params := map[string]interface{}{
		"_computed_input": x, "history": 1000, "reversal": 5.0, "min_analogs": 3,
	}
	out := computeResponseAnalog(d, params)
	last := len(x) - 1

	if out.legDir[last] != 1 {
		t.Fatalf("legDir = %v, want 1", out.legDir[last])
	}
	if !approx(out.legMove[last], 10) {
		t.Fatalf("legMove = %v, want 10", out.legMove[last])
	}
	if out.analogs[last] != 4 {
		t.Fatalf("analogs = %v, want 4", out.analogs[last])
	}
	// Each analog had covered 10 indicator points half-way through its leg,
	// where price was up half its total (2%, 2.5%, 3%, 3.5%). Current is 0.5%.
	if !approx(out.pricePct[last], 0.5) {
		t.Fatalf("pricePct = %v, want 0.5", out.pricePct[last])
	}
	if out.pctile[last] != 0 {
		t.Errorf("pctile = %v, want 0 (below every analog)", out.pctile[last])
	}
	// median of {2, 2.5, 3, 3.5} = 2.75 → ratio = 0.5/2.75
	if !approx(out.ratio[last], 0.5/2.75) {
		t.Errorf("ratio = %v, want %v", out.ratio[last], 0.5/2.75)
	}
}

func TestResponseAnalog_HistoryWindowLimitsAnalogs(t *testing.T) {
	d, x := synthLegs(4, 10, 20, []float64{4, 5, 6, 7}, 0.5)
	// Cycles are 21 bars and the current leg is 5 bars in, so the most recent
	// completed up-leg started 26 bars back and the one before it 47 bars back.
	// A 30-bar history admits exactly one analog, which is below min_analogs,
	// so pctile stays NaN.
	params := map[string]interface{}{
		"_computed_input": x, "history": 30, "reversal": 5.0, "min_analogs": 3,
	}
	out := computeResponseAnalog(d, params)
	last := len(x) - 1
	if out.analogs[last] != 1 {
		t.Fatalf("analogs = %v, want 1", out.analogs[last])
	}
	if !math.IsNaN(out.pctile[last]) {
		t.Errorf("pctile = %v, want NaN below min_analogs", out.pctile[last])
	}
	// With min_analogs=1 the single analog's 3.5% beats 0.5%.
	params["min_analogs"] = 1
	out = computeResponseAnalog(d, params)
	if out.pctile[last] != 0 {
		t.Errorf("pctile = %v, want 0", out.pctile[last])
	}
}

func TestResponseAnalog_OverResponseIsHighPercentile(t *testing.T) {
	d, x := synthLegs(4, 10, 20, []float64{1, 1, 1, 1}, 9)
	params := map[string]interface{}{"_computed_input": x, "history": 1000, "reversal": 5.0}
	out := computeResponseAnalog(d, params)
	last := len(x) - 1
	if out.pctile[last] != 100 {
		t.Errorf("pctile = %v, want 100", out.pctile[last])
	}
	if out.ratio[last] <= 1 {
		t.Errorf("ratio = %v, want > 1", out.ratio[last])
	}
}

func TestResponseAnalog_IsCausal(t *testing.T) {
	// Values at bar i must not change when later bars are appended.
	d, x := synthLegs(4, 10, 20, []float64{4, 5, 6, 7}, 0.5)
	full := computeResponseAnalog(d, map[string]interface{}{"_computed_input": x, "reversal": 5.0})
	cut := len(x) - 7
	dCut := &OHLCV{Open: d.Open[:cut], High: d.High[:cut], Low: d.Low[:cut], Close: d.Close[:cut], Volume: d.Volume[:cut]}
	part := computeResponseAnalog(dCut, map[string]interface{}{"_computed_input": x[:cut], "reversal": 5.0})
	for i := 0; i < cut; i++ {
		for name, pair := range map[string][2][]float64{
			"pctile": {full.pctile, part.pctile}, "ratio": {full.ratio, part.ratio},
			"legMove": {full.legMove, part.legMove}, "analogs": {full.analogs, part.analogs},
		} {
			a, b := pair[0][i], pair[1][i]
			if math.IsNaN(a) && math.IsNaN(b) {
				continue
			}
			if !approx(a, b) {
				t.Fatalf("%s[%d] repaints: full=%v truncated=%v", name, i, a, b)
			}
		}
	}
}

func TestResponseAnalog_Registered(t *testing.T) {
	r := NewDefaultRegistry()
	for _, name := range []string{
		"ind_response_pctile", "ind_response_ratio", "ind_leg_price_pct",
		"ind_leg_move", "ind_leg_bars", "ind_leg_dir", "ind_leg_analogs",
	} {
		if _, ok := r.Get(name); !ok {
			t.Errorf("%s not registered", name)
		}
	}
	// Empty / short input must not panic and must return a full-length series.
	d := dataN(5)
	out, err := IndResponsePctile(d, map[string]interface{}{"_computed_input": nanSeries(5)})
	if err != nil || len(out) != 5 {
		t.Fatalf("short input: err=%v len=%d", err, len(out))
	}
}

func TestResponseAnalogDetailAt_MatchesSeries(t *testing.T) {
	d, x := synthLegs(4, 10, 20, []float64{4, 5, 6, 7}, 0.5)
	params := map[string]interface{}{"_computed_input": x, "history": 1000, "reversal": 5.0}
	det := ResponseAnalogDetailAt(d, params, -1)
	if det == nil {
		t.Fatal("nil detail")
	}
	last := len(x) - 1
	if det.Bar != last || det.Dir != 1 || det.LegStart != last-5 {
		t.Fatalf("bar/dir/legStart = %d/%d/%d, want %d/1/%d", det.Bar, det.Dir, det.LegStart, last, last-5)
	}
	if len(det.Analogs) != 4 {
		t.Fatalf("analogs = %d, want 4", len(det.Analogs))
	}
	// Analog responses at the matched distance: half of 4/5/6/7 %.
	for i, want := range []float64{2, 2.5, 3, 3.5} {
		a := det.Analogs[i]
		if !approx(a.RespPct, want) {
			t.Errorf("analog %d RespPct = %v, want %v", i, a.RespPct, want)
		}
		// A flat bar at the pivot can lengthen a leg by one; the sample is always 5 bars before the end.
		if !approx(a.IndMove, 20) || a.End-a.Start < 10 || a.End-a.Start > 11 || a.End-a.Sample != 5 {
			t.Errorf("analog %d shape: move=%v bars=%d sampleBars=%d", i, a.IndMove, a.End-a.Start, a.Sample-a.Start)
		}
		if !approx(a.FullPct, []float64{4, 5, 6, 7}[i]) {
			t.Errorf("analog %d FullPct = %v", i, a.FullPct)
		}
	}
	if !approx(det.Median, 2.75) || det.Pctile != 0 || !approx(det.PricePct, 0.5) || !approx(det.Move, 10) {
		t.Errorf("median/pctile/pricePct/move = %v/%v/%v/%v", det.Median, det.Pctile, det.PricePct, det.Move)
	}
	// Must agree with the series outputs at the same bar.
	out := computeResponseAnalog(d, params)
	if !approx(out.pctile[last], det.Pctile) || !approx(out.ratio[last], det.Ratio) {
		t.Errorf("detail disagrees with series: pctile %v vs %v, ratio %v vs %v", det.Pctile, out.pctile[last], det.Ratio, out.ratio[last])
	}
}

func TestResponseAnalog_AutoReversalIsCausal(t *testing.T) {
	// Auto reversal (reversal=0) must be a trailing-window statistic: values at
	// bar i must not change when later bars are appended, even across a
	// volatility regime change that would move a whole-series std-dev.
	d, x := synthLegs(6, 10, 20, []float64{4, 5, 6, 7, 6, 5}, 0.5)
	// Append a high-amplitude regime so the whole-series std would jump.
	d2, x2 := synthLegs(4, 10, 60, []float64{9, 9, 9, 9}, 1)
	full := &OHLCV{
		Open: append(append([]float64(nil), d.Open...), d2.Open...), High: append(append([]float64(nil), d.High...), d2.High...),
		Low: append(append([]float64(nil), d.Low...), d2.Low...), Close: append(append([]float64(nil), d.Close...), d2.Close...),
		Volume: make([]float64, d.Len()+d2.Len()),
	}
	xf := append(append([]float64(nil), x...), x2...)
	params := func(in []float64) map[string]interface{} {
		return map[string]interface{}{"_computed_input": in, "history": 60}
	}
	a := computeResponseAnalog(d, params(x))
	b := computeResponseAnalog(full, params(xf))
	cut := d.Len()
	for i := 0; i < cut; i++ {
		for name, pair := range map[string][2][]float64{
			"pctile": {a.pctile, b.pctile}, "legDir": {a.legDir, b.legDir}, "legMove": {a.legMove, b.legMove}, "analogs": {a.analogs, b.analogs},
		} {
			p, q := pair[0][i], pair[1][i]
			if math.IsNaN(p) && math.IsNaN(q) {
				continue
			}
			if !approx(p, q) {
				t.Fatalf("%s[%d] repaints under auto reversal: %v vs %v", name, i, p, q)
			}
		}
	}
	// And the threshold warms up: early bars carry no leg, later bars do.
	det := ResponseAnalogDetailAt(d, params(x), -1)
	if det == nil || det.Dir == 0 || !(det.Reversal > 0) {
		t.Fatalf("auto reversal did not establish a leg: %+v", det)
	}
	if early := ResponseAnalogDetailAt(d, params(x), 10); early != nil && early.Dir != 0 {
		t.Errorf("leg established before the auto threshold warmed up (bar 10): dir=%d", early.Dir)
	}
}

// The past legs Charts draws (records) are ResponseAnalogDetailAt's detail: the leg in progress, then each analog.
func TestIndResponseLegsAreTheDetail(t *testing.T) {
	d, x := synthLegs(4, 10, 20, []float64{4, 5, 6, 7}, 0.5)
	for _, at := range []int{-1, len(x) - 12} {
		params := map[string]interface{}{"_computed_input": x, "history": 1000, "reversal": 5.0, "at": float64(at)}
		rows, width, err := Records("ind_response_legs", d, params, nil)
		if err != nil || width != 6 {
			t.Fatalf("at %d: width %d, %v", at, width, err)
		}
		det := ResponseAnalogDetailAt(d, params, at)
		if det == nil || det.Dir == 0 {
			t.Fatalf("at %d: no leg", at)
		}
		want := []float64{float64(det.LegStart), float64(det.Bar), float64(det.Dir), det.Pctile, det.Move, det.PricePct}
		for _, a := range det.Analogs {
			want = append(want, float64(a.Start), float64(a.End), float64(a.Sample), a.IndMove, a.RespPct, a.FullPct)
		}
		if len(rows) != len(want) {
			t.Fatalf("at %d: %d values, want %d", at, len(rows), len(want))
		}
		for i := range want {
			if rows[i] != want[i] && !(math.IsNaN(rows[i]) && math.IsNaN(want[i])) {
				t.Fatalf("at %d: value %d is %v, want %v", at, i, rows[i], want[i])
			}
		}
	}
	// Before any leg: no rows.
	if rows, _, _ := Records("ind_response_legs", d, map[string]interface{}{"_computed_input": x, "reversal": 5.0, "at": 2.0}, nil); len(rows) != 0 {
		t.Fatalf("%d values before the first leg", len(rows))
	}
}
