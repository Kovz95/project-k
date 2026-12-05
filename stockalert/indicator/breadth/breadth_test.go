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
		{MAType: "kalman", Periods: []int{20}},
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
	// Highs, lows and volume follow their bars; a repeated day keeps the last.
	h := Series{Days: []int32{2, 1, 2}, Close: []float64{20, 10, 21}, High: []float64{22, 11, 23}, Low: []float64{19, 9, 20}, Volume: []float64{200, 100, 210}}
	SortSeries(&h)
	if len(h.Days) != 2 || h.Close[1] != 21 || h.High[1] != 23 || h.Low[0] != 9 || h.Volume[1] != 210 {
		t.Errorf("sorted with highs, lows, volume: %+v", h)
	}
}

// walk is a deterministic wandering price with highs, lows and volume.
func walk(n int) Series {
	s := Series{}
	px := 100.0
	for i := 0; i < n; i++ {
		px *= 1 + 0.01*math.Sin(float64(i)*0.37) + 0.004*math.Cos(float64(i)*1.9)
		s.Days = append(s.Days, int32(i))
		s.Close = append(s.Close, px)
		s.High = append(s.High, px*1.01)
		s.Low = append(s.Low, px*0.99)
		s.Volume = append(s.Volume, 1e6+float64(i%11)*1e5)
	}
	return s
}

func TestEveryMATypeComputes(t *testing.T) {
	s := walk(600)
	for _, typ := range MATypes {
		spec := Spec{MAType: typ, Periods: []int{20}}
		if err := spec.Validate(); err != nil {
			t.Fatalf("%s: %v", typ, err)
		}
		mas, err := MAs(s, spec)
		if err != nil {
			t.Fatalf("%s: %v", typ, err)
		}
		v := mas[0]
		if !math.IsNaN(v[0]) || !math.IsNaN(v[18]) {
			t.Errorf("%s: the first 19 values are warmup, got %v %v", typ, v[0], v[18])
		}
		last := v[len(v)-1]
		if math.IsNaN(last) || last <= 0 || math.Abs(last/s.Close[len(s.Close)-1]-1) > 0.2 {
			t.Errorf("%s(20): last value %v, close %v", typ, last, s.Close[len(s.Close)-1])
		}
		for i, x := range v {
			if x == 0 || math.IsInf(x, 0) {
				t.Errorf("%s: value %v at %d", typ, x, i)
				break
			}
		}
	}
}

func TestHighLowVolumeTypesNeedThem(t *testing.T) {
	closes := series(0, walk(60).Close...)
	for _, typ := range []string{"frama", "t3", "vwma"} {
		if !NeedsHighLowVolume(typ) {
			t.Errorf("%s reads more than closes", typ)
		}
		if _, err := MAs(closes, Spec{MAType: typ, Periods: []int{10}}); err == nil {
			t.Errorf("%s without highs, lows and volume: expected an error", typ)
		}
	}
	if NeedsHighLowVolume("ema") {
		t.Error("ema reads closes only")
	}
	if _, err := MAs(closes, Spec{MAType: "ema", Periods: []int{10}}); err != nil {
		t.Errorf("ema on closes alone: %v", err)
	}
}

func TestPercentileLastYear(t *testing.T) {
	var pts []Point
	// Two years of daily points: 90% above in the first, then 10%..50% in the
	// last year, ending at 30%.
	for d := 0; d < 730; d++ {
		above := 9
		if d >= 365 {
			above = 1 + (d % 5)
		}
		if d == 729 {
			above = 3
		}
		pts = append(pts, Point{Day: int32(d), WithData: 10, Above: above, Below: 10 - above, AboveEach: []int{above}})
	}
	s := Summarize(pts, 1)
	if !near(s.PctAbove, 30) {
		t.Fatalf("latest %v", s.PctAbove)
	}
	// All history: the first year's 90% readings all sit above 30%.
	if s.Percentile >= 40 {
		t.Errorf("all-history percentile %v: the first year's 90%% readings sit above 30%%", s.Percentile)
	}
	if s.Percentile1Y < 55 || s.Percentile1Y > 65 {
		t.Errorf("last-year percentile %v, want ~60 (readings of 10, 20, 30 of 10..50)", s.Percentile1Y)
	}
}

func TestExpandingPctiles(t *testing.T) {
	got := expandingPctiles([]float64{5, 1, math.NaN(), 3, 5, 0}, 2)
	want := []float64{math.NaN(), math.NaN(), math.NaN(), 50, 100, 0}
	for i := range want {
		if math.IsNaN(want[i]) != math.IsNaN(got[i]) || (!math.IsNaN(want[i]) && !near(got[i], want[i])) {
			t.Errorf("pctiles: got %v, want %v", got, want)
			break
		}
	}
}

func TestBands(t *testing.T) {
	for _, c := range []struct {
		d    float64
		want int8
	}{{-15, 0}, {-10, 1}, {-7, 1}, {-0.5, 3}, {0, 4}, {1.9, 4}, {2, 5}, {9.99, 6}, {10, 7}, {40, 7}} {
		if got := bandOf(c.d); got != c.want {
			t.Errorf("band of %v: %d, want %d (%s)", c.d, got, c.want, BandLabels[c.want])
		}
	}
}

// TestStudyByHand: two members on one calendar, horizons of 1 and 2 bars.
// Member A doubles its distance from a flat average every bar; B is flat.
func TestStudyByHand(t *testing.T) {
	saved := Horizons
	Horizons = []int{1, 2, 3}
	defer func() { Horizons = saved }()
	days := []int32{0, 1, 2, 3, 4}
	a := StudyMember{Symbol: "A", Days: days, Close: []float64{100, 110, 121, 133.1, 146.41}, MA: []float64{100, 100, 100, 100, 100}}
	b := StudyMember{Symbol: "B", Days: days, Close: []float64{50, 50, 50, 50, 50}, MA: []float64{50, 50, 50, 50, 50}}
	gs, ms := Study([]StudyMember{a, b}, nil, 4, "A")
	// Group index: A +10% a day, B 0% → +5% a day. A's 1-bar excess is +5%,
	// B's −5%, on every bar with a next bar (4 each).
	all := gs.AllDays[0]
	if all.N != 8 || !near(all.MeanExcess, 0) || !near(all.MeanRaw, 5) || !near(all.Hit, 50) {
		t.Errorf("all days, 1 bar: %+v", all)
	}
	// A's distances: 0, 10, 21, 33.1, 46.41%: one in "0 to 2%", four in "≥ 10%".
	if ms == nil || len(ms.History) != 5 || !near(ms.History[2].DistancePct, 21) {
		t.Fatalf("member study: %+v", ms)
	}
	if got := ms.Bands[7].Cells[0]; got.N != 3 || !near(got.MeanExcess, 5) || !near(got.Hit, 100) {
		t.Errorf("A ≥ 10%% band, 1 bar: %+v", got)
	}
	// Two-bar excess: A 1.1² − 1.05² = 1.21 − 1.1025 → 10.75%.
	if got := ms.AllDays[1]; got.N != 3 || !near(got.MeanExcess, 10.75) {
		t.Errorf("A two bars: %+v", got)
	}
	// No member has MinHistory earlier readings: no percentile, no decile.
	if r := gs.Members["A"]; !math.IsNaN(r.Pctile) || r.Decile != -1 || r.Band != 7 || !near(r.DistancePct, 46.41) {
		t.Errorf("A today: %+v", r)
	}
	if gs.Bands[7].MembersToday != 1 || gs.Bands[4].MembersToday != 1 {
		t.Errorf("members today by band: %+v", gs.Bands)
	}
}

// TestStudyLeavesOutBadMoves: a window holding a ±50% day has no forward return.
func TestStudyLeavesOutBadMoves(t *testing.T) {
	saved := Horizons
	Horizons = []int{1, 2, 3}
	defer func() { Horizons = saved }()
	days := []int32{0, 1, 2, 3}
	a := StudyMember{Symbol: "A", Days: days, Close: []float64{10, 10, 30, 30}, MA: []float64{10, 10, 10, 10}}
	_, ms := Study([]StudyMember{a}, nil, 3, "A")
	if got := ms.AllDays[0].N; got != 2 { // bars 0→1 and 2→3; 1→2 is +200%
		t.Errorf("1-bar windows kept: %d, want 2", got)
	}
}

func TestStudyDecilesAndTStat(t *testing.T) {
	// 40 members, 600 bars each: enough for percentiles and deciles to fill.
	var ms []StudyMember
	for k := 0; k < 40; k++ {
		s := walk(600)
		for i := range s.Close {
			s.Close[i] *= 1 + 0.002*float64(k)*math.Sin(float64(i+k*13)*0.05)
		}
		mas, err := MAs(s, Spec{MAType: "sma", Periods: []int{50}})
		if err != nil {
			t.Fatal(err)
		}
		ms = append(ms, StudyMember{Symbol: string(rune('A'+k%26)) + string(rune('a'+k/26)), Days: s.Days, Close: s.Close, MA: mas[0]})
	}
	gs, _ := Study(ms, nil, 599, "")
	total := 0
	for _, d := range gs.Deciles {
		total += d.Readings
		if d.Readings > 0 && !(d.Lo <= d.Hi) {
			t.Errorf("%s: range %v..%v", d.Label, d.Lo, d.Hi)
		}
	}
	if total == 0 {
		t.Fatal("no readings reached a decile")
	}
	for _, c := range gs.AllDays {
		if math.IsNaN(c.T) || c.Days == 0 {
			t.Errorf("all days h=%d: %+v", c.Horizon, c)
		}
	}
	today := 0
	for _, d := range gs.Deciles {
		today += d.MembersToday
	}
	if today != 40 {
		t.Errorf("members placed in a decile today: %d, want 40", today)
	}
}
