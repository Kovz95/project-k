package indicator

import (
	"math"
	"testing"
)

// The alarms themselves are held to Charts' code by the parity fixture (expr/testdata/indicator_parity.json). These
// hold what its bars never have.

// Charts reads the closes above 0: a bar without one is as if it weren't there (the next return spans it).
func TestCusumLeavesOutAMissingClose(t *testing.T) {
	const k = 400
	holed := walkOHLCV(900, 5)
	holed.Close[k] = math.NaN()
	zero := walkOHLCV(900, 5)
	zero.Close[k] = 0
	cut := without(walkOHLCV(900, 5), k)
	params := map[string]interface{}{"k": 0.3, "h": 3.0, "baseline": 50.0}
	for name, fn := range map[string]func(*OHLCV, map[string]interface{}) ([]float64, error){"cusum_mean": CusumMean, "cusum_vol": CusumVol} {
		want, _ := fn(cut, params)
		for _, d := range []*OHLCV{holed, zero} {
			got, _ := fn(d, params)
			if !math.IsNaN(got[k]) {
				t.Errorf("%s: the bar without a close reads %v", name, got[k])
			}
			sameSeries(t, name, append(append([]float64{}, got[:k]...), got[k+1:]...), want)
		}
	}
}

// An alarm is judged on the bars up to it: the series cut at any bar reads what the whole one read there.
func TestCusumReadsEachBarOnTheBarsUpToIt(t *testing.T) {
	d := walkOHLCV(700, 9)
	params := map[string]interface{}{"k": 0.3, "h": 3.0, "baseline": 50.0}
	whole, _ := CusumMean(d, params)
	alarms := 0
	for _, end := range []int{20, 35, 39, 45, 120, 333, 699} {
		cut := &OHLCV{Open: d.Open[:end+1], High: d.High[:end+1], Low: d.Low[:end+1], Close: d.Close[:end+1], Volume: d.Volume[:end+1]}
		part, _ := CusumMean(cut, params)
		sameSeries(t, "cusum_mean", part, whole[:end+1])
	}
	for _, v := range whole {
		if v != 0 && !math.IsNaN(v) {
			alarms++
		}
	}
	if alarms < 5 {
		t.Errorf("only %d alarms on the walk: the test reads nothing", alarms)
	}
}
