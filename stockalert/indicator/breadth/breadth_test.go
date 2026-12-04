package breadth

import (
	"math"
	"testing"
)

// series builds consecutive days from start with the given closes.
func series(start int32, closes ...float64) Series {
	s := Series{Close: closes}
	for i := range closes {
		s.Days = append(s.Days, start+int32(i))
	}
	return s
}

func member(t *testing.T, s Series, spec Spec) Member {
	t.Helper()
	mas, err := MAs(s, spec)
	if err != nil {
		t.Fatal(err)
	}
	return Member{Days: s.Days, States: States(s, mas)}
}

func near(a, b float64) bool { return math.Abs(a-b) < 1e-9 }

func TestValidate(t *testing.T) {
	ok := Spec{Periods: []int{50, 200}}
	if err := ok.Validate(); err != nil || ok.MAType != "sma" {
		t.Errorf("default spec: %v, type %q", err, ok.MAType)
	}
	for _, bad := range []Spec{
		{Periods: nil},
		{Periods: []int{1}},
		{Periods: []int{MaxPeriod + 1}},
		{Periods: []int{20, 50, 200}},
		{Periods: []int{50, 50}},
		{MAType: "vwap", Periods: []int{20}},
	} {
		if err := bad.Validate(); err == nil {
			t.Errorf("%+v: expected an error", bad)
		}
	}
}

func TestMAsMatchTheAlertsSMA(t *testing.T) {
	s := series(0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10)
	mas, err := MAs(s, Spec{MAType: "sma", Periods: []int{3}})
	if err != nil {
		t.Fatal(err)
	}
	m := mas[0]
	if !math.IsNaN(m[0]) || !math.IsNaN(m[1]) {
		t.Errorf("warmup should be NaN: %v", m[:2])
	}
	if !near(m[2], 2) || !near(m[9], 9) {
		t.Errorf("sma(3): got %v", m)
	}
	short, _ := MAs(series(0, 1, 2), Spec{MAType: "ema", Periods: []int{5}})
	if !math.IsNaN(short[0][0]) || !math.IsNaN(short[0][1]) {
		t.Errorf("a series shorter than the period has no average: %v", short[0])
	}
}

func TestHistoryCountsAboveAndBelow(t *testing.T) {
	spec := Spec{MAType: "sma", Periods: []int{3}}
	up := member(t, series(10, 1, 2, 3, 4, 5), spec)   // above its 3-day from day 12
	down := member(t, series(10, 5, 4, 3, 2, 1), spec) // below from day 12
	flat := member(t, series(10, 2, 2, 2, 2, 2), spec) // on its average: counts as above
	pts := History([]Member{up, down, flat}, 1, false, 0)
	if len(pts) != 5 {
		t.Fatalf("points: %d, want 5", len(pts))
	}
	if p := pts[0]; p.WithData != 0 {
		t.Errorf("day 10: no member has a 3-day average yet, got %+v", p)
	}
	last := pts[4]
	if last.Day != 14 || last.WithData != 3 || last.Above != 2 || last.Below != 1 || last.AboveEach[0] != 2 {
		t.Errorf("day 14: %+v", last)
	}
}

func TestHistoryTwoAveragesBothOrEither(t *testing.T) {
	spec := Spec{MAType: "sma", Periods: []int{2, 4}}
	// Rises then dips: on the last day above its 4-day but below its 2-day.
	s := series(0, 1, 2, 3, 4, 5, 6, 5.4)
	m := member(t, s, spec)
	both := History([]Member{m}, 2, false, 0)
	either := History([]Member{m}, 2, true, 0)
	lb, le := both[len(both)-1], either[len(either)-1]
	if lb.Above != 0 || lb.Below != 0 || lb.AboveEach[0] != 0 || lb.AboveEach[1] != 1 {
		t.Errorf("both: %+v (close 5.4, 2-day 5.7, 4-day 5.1)", lb)
	}
	if le.Above != 1 {
		t.Errorf("either: %+v", le)
	}
}

func TestHistoryAcrossCalendarsAndStaleness(t *testing.T) {
	spec := Spec{MAType: "sma", Periods: []int{2}}
	weekdays := member(t, Series{Days: []int32{0, 1, 2, 3, 4}, Close: []float64{1, 2, 3, 4, 5}}, spec)
	// Trades on day 6 (a Sunday-trading exchange) and again on day 20.
	sunday := member(t, Series{Days: []int32{5, 6, 20}, Close: []float64{5, 4, 3}}, spec)
	pts := History([]Member{weekdays, sunday}, 1, false, 0)
	byDay := map[int32]Point{}
	for _, p := range pts {
		byDay[p.Day] = p
	}
	if p, ok := byDay[6]; !ok || p.WithData != 2 || p.Above != 1 || p.Below != 1 {
		t.Errorf("day 6: the weekday member's day-4 bar still counts: %+v", p)
	}
	if _, ok := byDay[12]; ok {
		t.Error("day 12: no member has a bar, so no point")
	}
	// Day 20: the weekday member's last bar (day 4) is more than StaleDays old.
	if p := byDay[20]; p.WithData != 1 || p.Below != 1 {
		t.Errorf("day 20: only the fresh member counts: %+v", p)
	}
	if cut := History([]Member{weekdays, sunday}, 1, false, 6); cut[len(cut)-1].Day != 6 {
		t.Errorf("endDay 6: last point %+v", cut[len(cut)-1])
	}
}

func TestSummarize(t *testing.T) {
	var pts []Point
	for i := 0; i < 30; i++ {
		// 10 names; above climbs from 0 to 9 and holds.
		pts = append(pts, Point{Day: int32(i), WithData: 10, Above: min(i, 9), Below: 10 - min(i, 9), AboveEach: []int{min(i, 9)}})
	}
	s := Summarize(pts, 1)
	if !near(s.PctAbove, 90) || !near(s.PctBelow, 10) || !near(s.PctEach[0], 90) {
		t.Errorf("latest: %+v", s)
	}
	if !near(s.Change1W, 0) || !near(s.Change1M, 90-80) {
		t.Errorf("changes: 1W %v (want 0), 1M %v (want 10)", s.Change1W, s.Change1M)
	}
	if !near(s.Percentile, 100) || len(s.Sparkline) != 30 {
		t.Errorf("percentile %v, sparkline %d", s.Percentile, len(s.Sparkline))
	}
	empty := Summarize(nil, 2)
	if !math.IsNaN(empty.PctAbove) || len(empty.PctEach) != 2 {
		t.Errorf("empty: %+v", empty)
	}
	short := Summarize(pts[:3], 1)
	if !math.IsNaN(short.Change1W) {
		t.Errorf("3 sessions: no 1W change, got %v", short.Change1W)
	}
}

func TestSortSeries(t *testing.T) {
	s := Series{Days: []int32{3, 1, 2}, Close: []float64{30, 10, 20}}
	SortSeries(&s)
	if s.Days[0] != 1 || s.Days[2] != 3 || s.Close[0] != 10 || s.Close[2] != 30 {
		t.Errorf("sorted: %+v", s)
	}
}
