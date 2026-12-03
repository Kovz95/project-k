package indicator

import (
	"fmt"
	"math"
	"testing"
)

// goldenCloses regenerates the synthetic series from spec §10 exactly:
// closes[i] = round(100 * e^(0.0005 i) * (1 + 0.03 sin(i/15) + 0.01 sin(i/4.7)), 6)
func goldenCloses() []float64 {
	out := make([]float64, 300)
	for i := 0; i < 300; i++ {
		fi := float64(i)
		v := 100 * math.Exp(0.0005*fi) * (1 + 0.03*math.Sin(fi/15) + 0.01*math.Sin(fi/4.7))
		out[i] = math.Round(v*1e6) / 1e6
	}
	return out
}

func approxEqual(got, want float64) bool {
	if got == want {
		return true
	}
	if math.IsNaN(got) || math.IsNaN(want) {
		return false
	}
	diff := math.Abs(got - want)
	scale := math.Abs(want)
	if scale == 0 {
		return diff < 1e-12
	}
	return diff/scale < 1e-11 // >= 10 significant digits
}

func checkVal(t *testing.T, label string, got, want float64) {
	t.Helper()
	if !approxEqual(got, want) {
		t.Errorf("%s = %.17g, want %.17g (diff %.3g)", label, got, want, math.Abs(got-want))
	}
}

func eventStrings(res maSlopeResult) []string {
	s := make([]string, len(res.events))
	for i, e := range res.events {
		s[i] = fmt.Sprintf("%d:%s:%s", e.Idx, e.Kind, e.Dir)
	}
	return s
}

func checkEvents(t *testing.T, res maSlopeResult, want []string) {
	t.Helper()
	got := eventStrings(res)
	if len(got) != len(want) {
		t.Errorf("event count = %d, want %d\n got:  %v\n want: %v", len(got), len(want), got, want)
		return
	}
	for i := range want {
		if got[i] != want[i] {
			t.Errorf("event[%d] = %s, want %s\n got:  %v\n want: %v", i, got[i], want[i], got, want)
			return
		}
	}
}

func TestGoldenConfigA(t *testing.T) {
	closes := goldenCloses()
	// Spot checks on the synthetic series (spec §10).
	checkVal(t, "closes[0]", closes[0], 100)
	checkVal(t, "closes[4]", closes[4], 101.745823)
	checkVal(t, "closes[299]", closes[299], 120.024999)

	cfg := maSlopeConfig{
		maType: "EMA", period: 50, slopeLookback: 3, measure: "diff",
		normalization: "ma", thresholdMode: "mad", thresholdK: 0.3, tCrit: 2,
		confirmBars: 1, minBarsBetween: 5, detectCurvature: true, trendFilter: "off", atrLen: 14,
	}
	res := computeMaSlopeSeries(closes, nil, nil, cfg)

	if res.warmupIdx != 52 {
		t.Errorf("warmupIdx = %d, want 52", res.warmupIdx)
	}
	checkVal(t, "ma[60]", res.ma[60], 102.28404551296872)
	checkVal(t, "ma[299]", res.ma[299], 114.78321635173265)
	checkVal(t, "slope[60]", res.slope[60], -6.214840491222625)
	checkVal(t, "slope[100]", res.slope[100], 15.193534788855677)
	checkVal(t, "slope[150]", res.slope[150], -2.234261154703494)
	checkVal(t, "slope[200]", res.slope[200], 10.941028104891892)
	checkVal(t, "slope[299]", res.slope[299], 18.038227205835856)
	checkVal(t, "curvature[100]", res.curvature[100], -0.08010457606362209)
	checkVal(t, "curvature[200]", res.curvature[200], 0.24789588031295828)

	checkEvents(t, res, []string{
		"124:curvature:down", "139:slope:down", "146:curvature:up", "156:curvature:down",
		"169:curvature:up", "177:slope:up", "191:curvature:down", "200:curvature:up",
		"214:curvature:down", "236:curvature:up", "243:curvature:down", "248:slope:down",
		"259:curvature:up", "269:slope:up", "281:curvature:down", "287:curvature:up",
	})
}

func TestGoldenConfigB(t *testing.T) {
	closes := goldenCloses()
	cfg := maSlopeConfig{
		maType: "SMA", period: 20, slopeLookback: 3, measure: "diff",
		normalization: "ma", thresholdMode: "mad", thresholdK: 0, tCrit: 2,
		confirmBars: 1, minBarsBetween: 5, detectCurvature: false, trendFilter: "off", atrLen: 14,
	}
	res := computeMaSlopeSeries(closes, nil, nil, cfg)

	if res.warmupIdx != 22 {
		t.Errorf("warmupIdx = %d, want 22", res.warmupIdx)
	}
	checkVal(t, "ma[60]", res.ma[60], 101.51967695000002)
	checkVal(t, "ma[299]", res.ma[299], 116.54373565000003)
	checkVal(t, "slope[60]", res.slope[60], -18.053086407107617)
	checkVal(t, "slope[100]", res.slope[100], 30.828376859627422)
	checkVal(t, "slope[299]", res.slope[299], 22.39022531280995)

	checkEvents(t, res, []string{
		"45:slope:down", "70:slope:up", "77:slope:down", "85:slope:up",
		"136:slope:down", "177:slope:up", "226:slope:down", "269:slope:up",
	})
}

func TestGoldenConfigC(t *testing.T) {
	closes := goldenCloses()
	cfg := maSlopeConfig{
		maType: "EMA", period: 50, slopeLookback: 3, measure: "regress",
		normalization: "ma", thresholdMode: "tstat", thresholdK: 0.3, tCrit: 2,
		confirmBars: 1, minBarsBetween: 5, detectCurvature: false, trendFilter: "off", atrLen: 14,
	}
	res := computeMaSlopeSeries(closes, nil, nil, cfg)

	if res.warmupIdx != 53 {
		t.Errorf("warmupIdx = %d, want 53", res.warmupIdx)
	}
	checkVal(t, "slope[60]", res.slope[60], -6.5690471127359435)
	checkVal(t, "slope[100]", res.slope[100], 15.210830940403223)
	checkVal(t, "slope[299]", res.slope[299], 17.67627925872306)

	checkEvents(t, res, []string{
		"87:slope:up", "139:slope:down", "178:slope:up", "232:slope:down",
		"239:slope:up", "246:slope:down", "269:slope:up",
	})
}
