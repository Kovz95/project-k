package alert

import (
	"context"
	"testing"

	"github.com/jackc/pgx/v5/pgtype"

	db "stockalert/database/generated"
	"stockalert/indicator"
)

// Production cache stamps (formatBarDate): uniform "YYYY-MM-DD HH:MM:SS" UTC.
// 2024-01-11 is a Thursday, 2024-01-12 a Friday.
const (
	fri1 = "2024-01-05 00:00:00"
	wed2 = "2024-01-10 00:00:00"
	thu2 = "2024-01-11 00:00:00"
	fri2 = "2024-01-12 00:00:00"
)

func TestPreviousBarView_TruncatesEverySeriesByDate(t *testing.T) {
	daily := ohlcvWithDates([]string{wed2, thu2, fri2}, []float64{1, 2, 3})
	// The week ending fri2 completed on the newest daily bar, so it must not
	// exist yet in the previous-bar view.
	weekly := ohlcvWithDates([]string{fri1, fri2}, []float64{10, 20})

	prev, ok := previousBarView(map[string]*indicator.OHLCV{"daily": daily, "weekly": weekly}, "daily")
	if !ok {
		t.Fatal("expected a previous-bar view")
	}
	if got := prev["daily"].Len(); got != 2 {
		t.Errorf("daily bars = %d, want 2 (newest dropped)", got)
	}
	if got := prev["weekly"].Len(); got != 1 || prev["weekly"].Close[0] != 10 {
		t.Errorf("weekly = %v, want only the fri1 bar", prev["weekly"].Close)
	}
	// The input must be left intact (Slice shares arrays but not lengths).
	if daily.Len() != 3 || weekly.Len() != 2 {
		t.Error("previousBarView mutated its input")
	}
}

func TestPreviousBarView_NoPreviousBar(t *testing.T) {
	one := ohlcvWithDates([]string{fri2}, []float64{1})
	if _, ok := previousBarView(map[string]*indicator.OHLCV{"daily": one}, "daily"); ok {
		t.Error("a single bar has no previous bar; want ok=false")
	}
}

func TestPreviousBarView_ClockFallsBackToFinestTimeframe(t *testing.T) {
	// Run timeframe "daily" isn't loaded (mixed alert with hourly + weekly
	// groups), so the hourly series defines the previous bar.
	hourly := ohlcvWithDates(
		[]string{"2024-01-12 14:30:00", "2024-01-12 15:30:00"}, []float64{1, 2})
	weekly := ohlcvWithDates([]string{fri1}, []float64{10})
	prev, ok := previousBarView(map[string]*indicator.OHLCV{"hourly": hourly, "weekly": weekly}, "daily")
	if !ok {
		t.Fatal("expected a previous-bar view")
	}
	if prev["hourly"].Len() != 1 || prev["weekly"].Len() != 1 {
		t.Errorf("hourly=%d weekly=%d, want 1 and 1", prev["hourly"].Len(), prev["weekly"].Len())
	}
}

// A daily alert reading hourly bars: the previous daily bar saw its whole
// session, so the previous-bar view keeps it (not just bars up to midnight).
func TestPreviousBarView_DailyClockKeepsPreviousSession(t *testing.T) {
	daily := ohlcvWithDates([]string{thu2, fri2}, []float64{1, 2})
	hourly := ohlcvWithDates([]string{
		"2024-01-11 14:30:00", "2024-01-11 20:30:00", // Thursday's session
		"2024-01-12 14:30:00", // Friday's
	}, []float64{10, 11, 12})
	prev, ok := previousBarView(map[string]*indicator.OHLCV{"daily": daily, "hourly": hourly}, "daily")
	if !ok {
		t.Fatal("expected a previous-bar view")
	}
	if got := prev["hourly"].Len(); got != 2 {
		t.Errorf("hourly bars = %d, want 2 (Thursday's whole session)", got)
	}
}

// An hourly alert: today's daily bar (stored by a mid-session manual run, or
// in history) wasn't complete on either hourly bar, so neither view has it.
func TestPreviousBarView_HourlyClockHidesTodaysDaily(t *testing.T) {
	hourly := ohlcvWithDates([]string{"2024-01-12 14:30:00", "2024-01-12 15:30:00"}, []float64{1, 2})
	daily := ohlcvWithDates([]string{thu2, fri2}, []float64{10, 20})
	prev, ok := previousBarView(map[string]*indicator.OHLCV{"hourly": hourly, "daily": daily}, "hourly")
	if !ok {
		t.Fatal("expected a previous-bar view")
	}
	if got := prev["daily"].Len(); got != 1 || prev["daily"].Close[0] != 10 {
		t.Errorf("daily = %v, want only Thursday's bar", prev["daily"].Close)
	}
}

func TestPreviousBarView_UndatedClockDropsNewestBar(t *testing.T) {
	undated := &indicator.OHLCV{
		Open: []float64{1, 2}, High: []float64{1, 2}, Low: []float64{1, 2}, Close: []float64{1, 2},
	}
	prev, ok := previousBarView(map[string]*indicator.OHLCV{"daily": undated}, "daily")
	if !ok || prev["daily"].Len() != 1 || prev["daily"].Close[0] != 1 {
		t.Fatalf("want the first bar only, got ok=%v %+v", ok, prev["daily"])
	}
}

// --- End to end through checkSingleAlert -----------------------------------

type onceCase struct {
	name      string
	alert     db.Alert
	runTF     string
	series    map[string]*indicator.OHLCV // normalized timeframe → bars for "TST"
	wantFire  bool
	wantStill bool // audit records trigger_reason=conditions_still_met
}

func runOnceCase(t *testing.T, c onceCase) {
	t.Helper()
	ch := NewChecker(nil, indicator.NewDefaultRegistry())
	for tf, d := range c.series {
		ch.cache.Set("TST", tf, d)
	}
	c.alert.Ticker = pgtype.Text{String: "TST", Valid: true}

	res := ch.checkSingleAlert(context.Background(), &c.alert, c.runTF)
	if res.Error != nil {
		t.Fatalf("%s: unexpected error %v", c.name, res.Error)
	}
	if res.Triggered != c.wantFire {
		t.Errorf("%s: triggered=%v, want %v", c.name, res.Triggered, c.wantFire)
	}
	audit := ch.deferredAudits[len(ch.deferredAudits)-1]
	if audit.AlertTriggered != c.wantFire {
		t.Errorf("%s: audit.AlertTriggered=%v, want %v", c.name, audit.AlertTriggered, c.wantFire)
	}
	if still := audit.TriggerReason == "conditions_still_met"; still != c.wantStill {
		t.Errorf("%s: trigger_reason=%q, wantStill=%v", c.name, audit.TriggerReason, c.wantStill)
	}
}

func singleAlert(tf, conditions string, once bool) db.Alert {
	return db.Alert{
		Timeframe:       pgtype.Text{String: tf, Valid: true},
		Conditions:      []byte(conditions),
		TriggerOnChange: once,
	}
}

func TestTriggerOnChange_SingleTimeframe(t *testing.T) {
	cond := `["Close[-1] > 100"]`
	for _, c := range []onceCase{
		{
			name:     "becomes true on the newest bar: fires",
			alert:    singleAlert("1d", cond, true),
			runTF:    "daily",
			series:   map[string]*indicator.OHLCV{"daily": ohlcvWithDates([]string{wed2, thu2, fri2}, []float64{90, 95, 105})},
			wantFire: true,
		},
		{
			name:      "already true on the previous bar: suppressed",
			alert:     singleAlert("1d", cond, true),
			runTF:     "daily",
			series:    map[string]*indicator.OHLCV{"daily": ohlcvWithDates([]string{wed2, thu2, fri2}, []float64{90, 105, 110})},
			wantFire:  false,
			wantStill: true,
		},
		{
			name:     "flag off keeps level behaviour: fires every run",
			alert:    singleAlert("1d", cond, false),
			runTF:    "daily",
			series:   map[string]*indicator.OHLCV{"daily": ohlcvWithDates([]string{wed2, thu2, fri2}, []float64{90, 105, 110})},
			wantFire: true,
		},
		{
			name:     "false now: no fire, no suppression note",
			alert:    singleAlert("1d", cond, true),
			runTF:    "daily",
			series:   map[string]*indicator.OHLCV{"daily": ohlcvWithDates([]string{wed2, thu2, fri2}, []float64{105, 110, 90})},
			wantFire: false,
		},
		{
			name:     "only one bar of history: treated as new, fires",
			alert:    singleAlert("1d", cond, true),
			runTF:    "daily",
			series:   map[string]*indicator.OHLCV{"daily": ohlcvWithDates([]string{fri2}, []float64{105})},
			wantFire: true,
		},
	} {
		runOnceCase(t, c)
	}
}

// Weekly → daily: "weekly intact AND daily pulled back". The weekly leg is a
// cross-timeframe operand on a daily alert, as the pullback preset emits.
func TestTriggerOnChange_WeeklyToDaily(t *testing.T) {
	cond := `["Close_weekly[-1] > 150", "Close[-1] < 200"]`
	daily := ohlcvWithDates([]string{thu2, fri2}, []float64{190, 190})
	for _, c := range []onceCase{
		{
			// The week ending fri2 (160) completed on the newest daily bar. Before
			// it existed the weekly leg read the fri1 week (100), so the setup is new.
			name:  "weekly leg turns on with the newly completed week: fires",
			alert: singleAlert("1d", cond, true),
			runTF: "daily",
			series: map[string]*indicator.OHLCV{
				"daily":  daily,
				"weekly": ohlcvWithDates([]string{fri1, fri2}, []float64{100, 160}),
			},
			wantFire: true,
		},
		{
			name:  "weekly intact all along and daily already pulled back: suppressed",
			alert: singleAlert("1d", cond, true),
			runTF: "daily",
			series: map[string]*indicator.OHLCV{
				"daily":  daily,
				"weekly": ohlcvWithDates([]string{fri1, fri2}, []float64{160, 170}),
			},
			wantFire:  false,
			wantStill: true,
		},
		{
			name:  "daily pullback starts on the newest bar: fires",
			alert: singleAlert("1d", cond, true),
			runTF: "daily",
			series: map[string]*indicator.OHLCV{
				"daily":  ohlcvWithDates([]string{thu2, fri2}, []float64{210, 190}),
				"weekly": ohlcvWithDates([]string{fri1, fri2}, []float64{160, 170}),
			},
			wantFire: true,
		},
	} {
		runOnceCase(t, c)
	}
}

// Daily → hourly: an hourly alert reading the daily trend. Today's daily bar
// isn't stored until after the close, so the hourly bars align to yesterday's.
func TestTriggerOnChange_DailyToHourly(t *testing.T) {
	cond := `["Close[-1] > Close_daily[-1]"]`
	dailyBars := ohlcvWithDates([]string{wed2, thu2}, []float64{90, 100})
	hours := []string{"2024-01-12 14:30:00", "2024-01-12 15:30:00"}
	for _, c := range []onceCase{
		{
			name:     "hourly crosses above yesterday's daily close on the newest bar: fires",
			alert:    singleAlert("1h", cond, true),
			runTF:    "hourly",
			series:   map[string]*indicator.OHLCV{"hourly": ohlcvWithDates(hours, []float64{99, 105}), "daily": dailyBars},
			wantFire: true,
		},
		{
			name:      "already above on the previous hourly bar: suppressed",
			alert:     singleAlert("1h", cond, true),
			runTF:     "hourly",
			series:    map[string]*indicator.OHLCV{"hourly": ohlcvWithDates(hours, []float64{101, 105}), "daily": dailyBars},
			wantFire:  false,
			wantStill: true,
		},
		{
			// Today's daily bar (110) is already stored, e.g. by a mid-session
			// manual run. It isn't complete during the session, so the hourly
			// bars still compare with yesterday's 100 (plan P2).
			name:  "today's stored daily bar is ignored intraday: fires",
			alert: singleAlert("1h", cond, true),
			runTF: "hourly",
			series: map[string]*indicator.OHLCV{
				"hourly": ohlcvWithDates(hours, []float64{99, 105}),
				"daily":  ohlcvWithDates([]string{wed2, thu2, fri2}, []float64{90, 100, 110}),
			},
			wantFire: true,
		},
	} {
		runOnceCase(t, c)
	}
}

func TestTriggerOnChange_MixedTimeframeGroups(t *testing.T) {
	mixed := []byte(`{"timeframe_groups":[` +
		`{"timeframe":"1d","combination_logic":"AND","conditions":["Close[-1] > 100"]},` +
		`{"timeframe":"1wk","combination_logic":"AND","conditions":["Close[-1] > 50"]}` +
		`],"inter_group_logic":"AND"}`)
	weekly := ohlcvWithDates([]string{fri1}, []float64{60})
	mk := func() db.Alert {
		a := singleAlert("1d", `[]`, true)
		a.MixedTimeframeParams = mixed
		return a
	}
	for _, c := range []onceCase{
		{
			name:     "daily group turns on: fires",
			alert:    mk(),
			runTF:    "daily",
			series:   map[string]*indicator.OHLCV{"daily": ohlcvWithDates([]string{thu2, fri2}, []float64{90, 105}), "weekly": weekly},
			wantFire: true,
		},
		{
			name:      "both groups already on: suppressed",
			alert:     mk(),
			runTF:     "daily",
			series:    map[string]*indicator.OHLCV{"daily": ohlcvWithDates([]string{thu2, fri2}, []float64{105, 110}), "weekly": weekly},
			wantFire:  false,
			wantStill: true,
		},
	} {
		runOnceCase(t, c)
	}
}
