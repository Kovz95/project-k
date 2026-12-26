package indicator

import (
	"math"
	"testing"
)

// TestSupertrendLineIsTheActiveBand: the line equals the upper (support) band
// in an uptrend and the lower (resistance) band in a downtrend, and is finite
// wherever the direction is.
func TestSupertrendLineIsTheActiveBand(t *testing.T) {
	data := zigzagOHLCV(200)
	p := map[string]interface{}{"period": 10, "multiplier": 3.0}
	dir, _ := Supertrend(data, p)
	up, _ := SupertrendUpper(data, p)
	dn, _ := SupertrendLower(data, p)
	line, err := SupertrendLine(data, p)
	if err != nil || len(line) != data.Len() {
		t.Fatalf("err=%v len=%d", err, len(line))
	}
	ups, dns := 0, 0
	for i := 20; i < data.Len(); i++ {
		switch dir[i] {
		case 1:
			ups++
			if math.IsNaN(line[i]) || line[i] != up[i] {
				t.Fatalf("bar %d uptrend: line=%v up=%v", i, line[i], up[i])
			}
		case -1:
			dns++
			if math.IsNaN(line[i]) || line[i] != dn[i] {
				t.Fatalf("bar %d downtrend: line=%v dn=%v", i, line[i], dn[i])
			}
		}
	}
	if ups == 0 || dns == 0 {
		t.Fatalf("test series never changed trend (ups=%d dns=%d)", ups, dns)
	}
	if _, ok := NewDefaultRegistry().Get("supertrend_line"); !ok {
		t.Fatal("supertrend_line not registered")
	}
}
