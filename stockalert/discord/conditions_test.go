package discord

import (
	"encoding/json"
	"strings"
	"testing"
	"unicode/utf8"
)

// The default "Pullback in trend" preset legs (pullbackPreset.ts), Weekly→Daily long.
var weeklyDailyLong = []string{
	"Close[-1] > ema(20)_weekly[-1]",
	"ema(10)_weekly[-1] > ema(20)_weekly[-1]",
	"rsi(14)[-1] < 40",
}

func TestIsMultiTimeframe(t *testing.T) {
	cases := []struct {
		name  string
		conds []string
		want  bool
	}{
		{"preset weekly legs", weeklyDailyLong, true},
		{"daily suffix (hourly alert)", []string{"Close[-1] > ema(20)_daily[-1]"}, true},
		{"bare column suffix", []string{"Close_weekly[-1] > 100"}, true},
		{"supertrend suffix", []string{"supertrend(period=10, multiplier=3, use_hl2=True, use_builtin_atr=True)_weekly[-1] == 1"}, true},
		{"upper case suffix", []string{"EMA(20)_WEEKLY[-1] < Close[-1]"}, true},
		{"mixed-group tag", []string{TagTimeframe("1wk", "rsi(14)[-1] < 30")}, true},
		{"custom setup N-bars-ago row (weekly)", []string{"change(ema(20), 1)_weekly[-1] < 0"}, true},
		{"custom setup N-bars-ago row (daily, hourly alert)", []string{"change(ema(20), 1)_daily[-1] < 0"}, true},
		{"single timeframe", []string{"rsi(14)[-1] < 30", "Close[-1] > sma(50)[-1]"}, false},
		{"word inside a name is not a suffix", []string{"my_weekly_thing(5)[-1] > 1"}, false},
		{"price keyword", []string{"price_above: 150"}, false},
		{"no conditions", nil, false},
	}
	for _, tc := range cases {
		if got := IsMultiTimeframe(tc.conds); got != tc.want {
			t.Errorf("%s: IsMultiTimeframe(%q) = %v, want %v", tc.name, tc.conds, got, tc.want)
		}
	}
}

func TestTagTimeframeRoundTrip(t *testing.T) {
	tagged := TagTimeframe("1wk", "rsi(14)[-1] < 30")
	if tagged != "[1wk] rsi(14)[-1] < 30" {
		t.Fatalf("TagTimeframe = %q", tagged)
	}
	tf, rest, ok := splitTimeframeTag(tagged)
	if !ok || tf != "1wk" || rest != "rsi(14)[-1] < 30" {
		t.Fatalf("splitTimeframeTag(%q) = %q, %q, %v", tagged, tf, rest, ok)
	}
	if got := TagTimeframe("", "x > 1"); got != "[?] x > 1" {
		t.Errorf("blank timeframe tag = %q", got)
	}
	if _, _, ok := splitTimeframeTag("Close[-1] > 1"); ok {
		t.Error("an untagged condition must not split")
	}
}

func TestFormatConditions(t *testing.T) {
	cases := []struct {
		name      string
		conds     []string
		primary   string
		alertName string
		want      string
	}{
		{
			name:    "single timeframe stays a flat list",
			conds:   []string{"rsi(14)[-1] < 30", "", "Close[-1] > sma(50)[-1]"},
			primary: "daily",
			want:    "• rsi(14)[-1] < 30\n• Close[-1] > sma(50)[-1]",
		},
		{
			name:    "no conditions",
			conds:   []string{"", "  "},
			primary: "daily",
			want:    "—",
		},
		{
			name:      "pullback preset, weekly to daily",
			conds:     weeklyDailyLong,
			primary:   "daily",
			alertName: "Pullback in uptrend · Weekly→Daily",
			want: "**Trend (Weekly)**\n• Close[-1] > ema(20)_weekly[-1]\n• ema(10)_weekly[-1] > ema(20)_weekly[-1]" +
				"\n\n**Pullback (Daily)**\n• rsi(14)[-1] < 40",
		},
		{
			name: "short mirror, daily to hourly, bulk-created name",
			conds: []string{
				"Close[-1] < ema(20)_daily[-1]",
				"ema(10)_daily[-1] < ema(20)_daily[-1]",
				"rsi(14)[-1] > 60",
			},
			primary:   "hourly",
			alertName: "AAPL - Bounce in downtrend · Daily→Hourly",
			want: "**Trend (Daily)**\n• Close[-1] < ema(20)_daily[-1]\n• ema(10)_daily[-1] < ema(20)_daily[-1]" +
				"\n\n**Bounce (Hourly)**\n• rsi(14)[-1] > 60",
		},
		{
			name:      "other cross-timeframe alert gets plain timeframe headers",
			conds:     weeklyDailyLong,
			primary:   "1d",
			alertName: "My weekly filter",
			want: "**Weekly**\n• Close[-1] > ema(20)_weekly[-1]\n• ema(10)_weekly[-1] > ema(20)_weekly[-1]" +
				"\n\n**Daily**\n• rsi(14)[-1] < 40",
		},
		{
			// A setup with custom rows (docs/CUSTOM_TREND_SETUP_PLAN.md D6): its
			// own name, so plain headers; change(...)_weekly sits under Weekly.
			name: "custom setup, weekly to daily",
			conds: []string{
				"rsi(14)_weekly[-1] < 50", "Close[-1] < sma(50)[-1]", "rsi(14)[-1] < 30",
				"change(ema(20), 1)_weekly[-1] < 0",
			},
			primary:   "1d",
			alertName: "Weak weekly, oversold daily · Weekly→Daily",
			want: "**Weekly**\n• rsi(14)_weekly[-1] < 50\n• change(ema(20), 1)_weekly[-1] < 0" +
				"\n\n**Daily**\n• Close[-1] < sma(50)[-1]\n• rsi(14)[-1] < 30",
		},
		{
			name: "custom setup, daily to hourly",
			conds: []string{
				"rsi(14)_daily[-1] < 50", "Close[-1] < sma(50)[-1]", "rsi(14)[-1] < 30",
				"change(ema(20), 1)_daily[-1] < 0",
			},
			primary:   "1h",
			alertName: "NVDA - Weak daily, oversold hourly · Daily→Hourly",
			want: "**Daily**\n• rsi(14)_daily[-1] < 50\n• change(ema(20), 1)_daily[-1] < 0" +
				"\n\n**Hourly**\n• Close[-1] < sma(50)[-1]\n• rsi(14)[-1] < 30",
		},
		{
			name: "mixed groups: tags become headers, highest timeframe first",
			conds: []string{
				TagTimeframe("1d", "rsi(14)[-1] < 40"),
				TagTimeframe("1wk", "ema(10)[-1] > ema(20)[-1]"),
			},
			primary: "daily",
			want:    "**Weekly**\n• ema(10)[-1] > ema(20)[-1]\n\n**Daily**\n• rsi(14)[-1] < 40",
		},
		{
			name:    "mixed groups all on the alert's timeframe stay flat, tags dropped",
			conds:   []string{TagTimeframe("1d", "rsi(14)[-1] < 40"), TagTimeframe("daily", "Close[-1] > 5")},
			primary: "daily",
			want:    "• rsi(14)[-1] < 40\n• Close[-1] > 5",
		},
		{
			name:    "a single group on another timeframe still shows its header",
			conds:   []string{TagTimeframe("1wk", "rsi(14)[-1] < 30")},
			primary: "daily",
			want:    "**Weekly**\n• rsi(14)[-1] < 30",
		},
		{
			name:    "a suffix below the base timeframe does not move the condition down",
			conds:   []string{"Close[-1] > ema(20)_weekly[-1]", "rsi(14)_daily[-1] < 40"},
			primary: "weekly",
			want:    "• Close[-1] > ema(20)_weekly[-1]\n• rsi(14)_daily[-1] < 40",
		},
	}
	for _, tc := range cases {
		if got := formatConditions(tc.conds, nil, tc.primary, tc.alertName); got != tc.want {
			t.Errorf("%s:\n got: %q\nwant: %q", tc.name, got, tc.want)
		}
	}
}

func TestDisplayAlertName(t *testing.T) {
	cases := []struct{ name, ticker, stock, want string }{
		{"Pullback in uptrend · Weekly→Daily", "AAPL", "Apple Inc.", "Pullback in uptrend · Weekly→Daily"},
		{"AAPL - Pullback in uptrend · Weekly→Daily", "AAPL", "Apple Inc.", "Pullback in uptrend · Weekly→Daily"},
		{"aapl — breakout", "AAPL", "", "breakout"},
		{"Apple Inc. Alert", "AAPL", "Apple Inc.", ""},
		{"AAPL Alert", "AAPL", "Apple Inc.", ""},
		{"AAPL", "AAPL", "Apple Inc.", ""},
		{"  ", "AAPL", "Apple Inc.", ""},
		{"New Alert", "AAPL", "", ""},
		{"AAPL - ", "AAPL", "", "AAPL -"}, // nothing after the prefix: keep what was typed
		{"AAPLX setup", "AAPL", "", "AAPLX setup"},
	}
	for _, tc := range cases {
		if got := displayAlertName(tc.name, tc.ticker, tc.stock); got != tc.want {
			t.Errorf("displayAlertName(%q, %q, %q) = %q, want %q", tc.name, tc.ticker, tc.stock, got, tc.want)
		}
	}
}

func TestFormatAlertEmbed_NameAndGroups(t *testing.T) {
	e := FormatAlertEmbed(AlertInfo{
		Name:       "AAPL - Pullback in uptrend · Weekly→Daily",
		Ticker:     "AAPL",
		StockName:  "Apple Inc.",
		Timeframe:  "daily",
		Conditions: weeklyDailyLong,
	})
	if !strings.HasPrefix(e.Description, "**Pullback in uptrend · Weekly→Daily**\n\n**Trend (Weekly)**\n") {
		t.Errorf("description should open with the name then the trend group:\n%s", e.Description)
	}
	if !strings.Contains(e.Description, "**Pullback (Daily)**\n• rsi(14)[-1] < 40") {
		t.Errorf("description missing the pullback group:\n%s", e.Description)
	}
}

// Every alert's action has been empty since migration 006 dropped Buy/Sell; the
// embed leaves out fields with no value rather than showing a blank "Action".
func TestFormatAlertEmbed_NoEmptyFields(t *testing.T) {
	e := FormatAlertEmbed(AlertInfo{Ticker: "AAPL", Timeframe: "daily", Conditions: []string{"rsi(14)[-1] < 30"}})
	for _, f := range e.Fields {
		if strings.TrimSpace(f.Value) == "" {
			t.Errorf("field %q has an empty value", f.Name)
		}
		if f.Name == "Action" {
			t.Error("an empty action should not produce an Action field")
		}
	}
	if len(e.Fields) != 1 || e.Fields[0].Name != "Timeframe" {
		t.Errorf("fields = %+v, want just Timeframe", e.Fields)
	}

	withAction := FormatAlertEmbed(AlertInfo{Ticker: "AAPL", Action: "Buy", Timeframe: "daily"})
	if len(withAction.Fields) < 1 || withAction.Fields[0].Name != "Action" || withAction.Fields[0].Value != "Buy" {
		t.Errorf("a set action should still be the first field, got %+v", withAction.Fields)
	}
}

func TestFormatAlertEmbed_TruncatesByCharacter(t *testing.T) {
	long := strings.Repeat("→", 5000) // 3 bytes each
	e := FormatAlertEmbed(AlertInfo{Ticker: "AAPL", Timeframe: "daily", Conditions: []string{long}})
	if n := utf8.RuneCountInString(e.Description); n != 4096 {
		t.Errorf("description is %d characters, want 4096", n)
	}
	if !utf8.ValidString(e.Description) || !strings.HasSuffix(e.Description, "...") {
		t.Error("truncated description must be valid UTF-8 ending in ...")
	}
	if _, err := json.Marshal(e); err != nil {
		t.Fatal(err)
	}
}
