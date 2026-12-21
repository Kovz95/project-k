package indicator

import (
	"math"
	"strings"
	"testing"
	"time"
)

// weekdays gives d's bars weekdays from 2012-01-02, as Dates and as Days.
func weekdays(d *OHLCV) *OHLCV {
	d.Dates, d.Days = make([]string, d.Len()), make([]float64, d.Len())
	day := time.Date(2012, 1, 2, 0, 0, 0, 0, time.UTC)
	for i := range d.Dates {
		for day.Weekday() == time.Saturday || day.Weekday() == time.Sunday {
			day = day.AddDate(0, 0, 1)
		}
		d.Dates[i], d.Days[i] = day.Format("2006-01-02"), float64(day.Unix()/86400)
		day = day.AddDate(0, 0, 1)
	}
	return d
}

// withCandles gives d's bars from bar `from` a high and a low around the close (basesSeries' bars are closes alone).
func withCandles(d *OHLCV, from int) *OHLCV {
	seed := uint32(17)
	rnd := func() float64 { seed = seed*1103515245 + 12345; return float64(seed>>8) / float64(1<<24) }
	for i := from; i < d.Len(); i++ {
		d.High[i], d.Low[i] = d.Close[i]*(1+0.01*rnd()), d.Close[i]*(1-0.01*rnd())
	}
	return d
}

var majorFns = []struct {
	name string
	f    IndicatorFunc
}{{"major_support_pct", MajorSupportPct}, {"major_resistance_pct", MajorResistancePct}, {"major_updown", MajorUpDown}}

// An alert reads the last bar of every stored bar: each bar's reading must be what the bars up to it give, through
// bases (part 2's series of legs and boxes), a run of bad closes (30 zeros: over 2% of the bars up to bar 1499, under
// 2% of all 2000), early bars that are closes alone (the first 700: a close-only series' wider ATR up to bar 699), and
// closes alone throughout.
func TestMajorLevelsReadEachBarOnTheBarsUpToIt(t *testing.T) {
	for _, variant := range []string{"candles", "zeros", "closes first", "closes only"} {
		data := weekdays(basesSeries(2000, 9))
		switch variant {
		case "candles":
			withCandles(data, 0)
		case "zeros":
			withCandles(data, 0)
			for i := 900; i < 930; i++ {
				data.Close[i] = 0
			}
		case "closes first":
			withCandles(data, 700)
		}
		for _, fn := range majorFns {
			params := map[string]interface{}{"years": 3.0}
			full, err := fn.f(data, params)
			if err != nil {
				t.Fatal(err)
			}
			finite := 0
			for _, x := range full {
				if !math.IsNaN(x) {
					finite++
				}
			}
			if finite < 500 {
				t.Fatalf("%s: %d readings on 2000 bars", fn.name, finite)
			}
			for _, cut := range []int{60, 333, 650, 699, 700, 701, 901, 935, 1200, 1498, 1499, 1777, 1999} {
				part, err := fn.f(data.Slice(cut+1), params)
				if err != nil {
					t.Fatal(err)
				}
				if !sameReadings(part[cut:], full[cut:cut+1]) {
					t.Errorf("%s (%s) at bar %d: %v on the bars up to it, %v on the whole series", fn.name, variant, cut, part[cut], full[cut])
				}
			}
		}
	}
}

// The open bases each bar reads are what the bars up to it give (bases.ts openBasesAt on a fresh run), through a run of
// bad closes: over 2% of the bars up to 1499, the daily bases are out there, though not 2% of all 2000.
func TestMajorOpenBasesAsOfEachBar(t *testing.T) {
	data := weekdays(basesSeries(2000, 9))
	for i := 900; i < 930; i++ {
		data.Close[i] = 0
	}
	full := newMajorOpenBases(majorBaseLines(data.Dates, data.Close, "daily"))
	withDaily, gated := 0, 0
	for m := 0; m < data.Len(); m++ {
		got := full.open(m)
		if m%13 == 0 || (m >= 925 && m <= 940) || (m >= 1495 && m <= 1502) {
			cut := newMajorOpenBases(majorBaseLines(data.Dates[:m+1], data.Close[:m+1], "daily"))
			var want []majorBase
			for k := 0; k <= m; k++ {
				want = cut.open(k)
			}
			if len(got) != len(want) {
				t.Fatalf("bar %d: %v, on the bars up to it %v", m, got, want)
			}
			for i := range got {
				if got[i] != want[i] {
					t.Fatalf("bar %d: %v, on the bars up to it %v", m, got, want)
				}
			}
		}
		daily := len(got) > 0 && got[0].rank == majorRank["daily"]
		if daily {
			withDaily++
		}
		if ln := full.lines[0]; m >= 930 && m < 1499 && full.at[0] >= 0 && ln.open[full.at[0]] && !daily {
			gated++
		}
	}
	if withDaily < 200 || gated < 50 {
		t.Fatalf("%d bars in a daily base, %d kept out by the bad closes", withDaily, gated)
	}
}

// The support is at or below the close and the resistance above it; up ÷ down is their ratio.
func TestMajorLevelsSides(t *testing.T) {
	data := weekdays(basesSeries(1500, 4))
	s, _ := MajorSupportPct(data, nil)
	r, _ := MajorResistancePct(data, nil)
	u, _ := MajorUpDown(data, nil)
	both := 0
	for i := range s {
		if s[i] < 0 || r[i] <= 0 {
			t.Fatalf("bar %d: support %v%%, resistance %v%%", i, s[i], r[i])
		}
		if s[i] > 0 && !math.IsNaN(r[i]) {
			both++
			if u[i] != r[i]/s[i] {
				t.Fatalf("bar %d: up ÷ down %v, %v ÷ %v", i, u[i], r[i], s[i])
			}
		} else if !math.IsNaN(u[i]) {
			t.Fatalf("bar %d: up ÷ down %v without both sides", i, u[i])
		}
	}
	if both < 500 {
		t.Fatalf("both sides on %d bars of 1500", both)
	}
}

// viz's engine sends days, the server dates: the same reading. Bars without either, and intraday bars, are refused;
// weekly bars read as weekly (a smaller turn, a 52-bar year).
func TestMajorLevelsReadTheBarSizeFromTheDates(t *testing.T) {
	data := weekdays(basesSeries(1200, 2))
	byDates, err := MajorSupportPct(&OHLCV{Open: data.Open, High: data.High, Low: data.Low, Close: data.Close, Volume: data.Volume, Dates: data.Dates}, nil)
	if err != nil {
		t.Fatal(err)
	}
	byDays, err := MajorSupportPct(&OHLCV{Open: data.Open, High: data.High, Low: data.Low, Close: data.Close, Volume: data.Volume, Days: data.Days}, nil)
	if err != nil {
		t.Fatal(err)
	}
	if !sameReadings(byDates, byDays) {
		t.Fatal("the days and the dates give different readings")
	}
	if _, err := MajorSupportPct(&OHLCV{Open: data.Open, High: data.High, Low: data.Low, Close: data.Close, Volume: data.Volume}, nil); err == nil || !strings.Contains(err.Error(), "dates") {
		t.Fatalf("no dates: %v", err)
	}
	hours := make([]string, data.Len())
	for i := range hours {
		hours[i] = data.Dates[i/7] + "T14:30:00Z"
	}
	if _, err := MajorSupportPct(&OHLCV{Open: data.Open, High: data.High, Low: data.Low, Close: data.Close, Volume: data.Volume, Dates: hours}, nil); err == nil || !strings.Contains(err.Error(), "hourly") {
		t.Fatalf("intraday bars: %v", err)
	}
	for want, step := range map[string]int{"daily": 1, "weekly": 7, "monthly": 30} {
		dates := make([]string, 80)
		for i := range dates {
			dates[i] = time.Date(2010, 1, 4, 0, 0, 0, 0, time.UTC).AddDate(0, 0, i*step).Format("2006-01-02")
		}
		if got := majorFrequency(dates); got != want {
			t.Errorf("every %d days: %s, want %s", step, got, want)
		}
	}
}
