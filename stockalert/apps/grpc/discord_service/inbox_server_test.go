package main

import (
	"reflect"
	"strings"
	"testing"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"stockalert/discord"
	inboxv1 "stockalert/gen/go/inbox/v1"
)

func TestParseTimeframes(t *testing.T) {
	cases := []struct {
		in      []string
		want    []string
		wantErr bool
	}{
		{nil, []string{}, false},
		{[]string{"Weekly", " daily ", "daily"}, []string{"daily", "weekly"}, false},
		{[]string{"monthly", "hourly", "weekly", "daily"}, []string{}, false}, // all four = no filter
		{[]string{"1d"}, nil, true},
		{[]string{""}, nil, true},
	}
	for _, c := range cases {
		got, err := parseTimeframes(c.in)
		if c.wantErr {
			if status.Code(err) != codes.InvalidArgument {
				t.Errorf("parseTimeframes(%q) error = %v, want InvalidArgument", c.in, err)
			}
			continue
		}
		if err != nil || got == nil || !reflect.DeepEqual(got, c.want) {
			t.Errorf("parseTimeframes(%q) = %#v, %v; want %#v (never nil)", c.in, got, err, c.want)
		}
	}
}

func TestParseColor(t *testing.T) {
	for _, ok := range []string{"", "#abc", "#A1B2C3", "emerald", "sky-500", " teal "} {
		if _, err := parseColor(ok); err != nil {
			t.Errorf("parseColor(%q): %v", ok, err)
		}
	}
	for _, bad := range []string{"#abcd", "red;background:url(x)", "Emerald", "#", "javascript:x", strings.Repeat("a", 40)} {
		if _, err := parseColor(bad); status.Code(err) != codes.InvalidArgument {
			t.Errorf("parseColor(%q) = %v, want InvalidArgument", bad, err)
		}
	}
}

func TestParseChannelID(t *testing.T) {
	got, err := parseChannelID(" 0A1B2C3D-0000-4000-8000-00000000000F ")
	if err != nil || got != "0a1b2c3d-0000-4000-8000-00000000000f" {
		t.Errorf("parseChannelID = %q, %v", got, err)
	}
	for _, bad := range []string{"", "x", "0a1b2c3d00004000800000000000000f"} {
		if _, err := parseChannelID(bad); status.Code(err) != codes.InvalidArgument {
			t.Errorf("parseChannelID(%q) = %v, want InvalidArgument", bad, err)
		}
	}
	if u := pgUUID("0a1b2c3d-0000-4000-8000-00000000000f"); !u.Valid {
		t.Error("pgUUID: not valid")
	}
}

func TestLikePattern(t *testing.T) {
	cases := map[string]string{"": "", "  ": "", "aapl": "%aapl%", `a_b%c\`: `%a\_b\%c\\%`}
	for in, want := range cases {
		if got := likePattern(in); got != want {
			t.Errorf("likePattern(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestRuleNormalize(t *testing.T) {
	n := &ruleNormalizer{} // no portfolio rules here, so no queries
	cases := []struct {
		kind      inboxv1.RuleKind
		value     string
		tfs       []string
		wantValue string
		wantTFs   []string
	}{
		{inboxv1.RuleKind_RULE_KIND_TICKER, " aapl ", nil, "AAPL", []string{}},
		{inboxv1.RuleKind_RULE_KIND_PAIR, "msft / aapl", []string{"weekly"}, "MSFT/AAPL", []string{"weekly"}},
		{inboxv1.RuleKind_RULE_KIND_CONDITION, "PRICE_LEVEL", nil, "price_level", []string{}},
		{inboxv1.RuleKind_RULE_KIND_CONDITION, "rsi(14)[-1] < 30", nil, "rsi(14)[-1] < 30", []string{}},
		{inboxv1.RuleKind_RULE_KIND_ALL, "ignored", []string{"hourly", "daily", "weekly", "monthly"}, "", []string{}},
		{inboxv1.RuleKind_RULE_KIND_SYSTEM, "", nil, "info", []string{}},
		{inboxv1.RuleKind_RULE_KIND_SYSTEM, " Warning ", []string{"daily"}, "warning", []string{"daily"}},
	}
	for _, c := range cases {
		got, err := n.normalize(&inboxv1.ChannelRule{Kind: c.kind, Value: c.value, Timeframes: c.tfs})
		if err != nil {
			t.Errorf("%v %q: %v", c.kind, c.value, err)
			continue
		}
		if got.value != c.wantValue || !reflect.DeepEqual(got.timeframes, c.wantTFs) {
			t.Errorf("%v %q = %+v, want value %q tfs %v", c.kind, c.value, got, c.wantValue, c.wantTFs)
		}
	}
	bad := []*inboxv1.ChannelRule{
		{Kind: inboxv1.RuleKind_RULE_KIND_UNSPECIFIED, Value: "AAPL"},
		{Kind: inboxv1.RuleKind_RULE_KIND_TICKER, Value: ""},
		{Kind: inboxv1.RuleKind_RULE_KIND_TICKER, Value: "AAPL/MSFT"},
		{Kind: inboxv1.RuleKind_RULE_KIND_PAIR, Value: "AAPL"},
		{Kind: inboxv1.RuleKind_RULE_KIND_CONDITION, Value: ""},
		{Kind: inboxv1.RuleKind_RULE_KIND_CONDITION, Value: "close >"},
		{Kind: inboxv1.RuleKind_RULE_KIND_TICKER, Value: "AAPL", Timeframes: []string{"1d"}},
		{Kind: inboxv1.RuleKind_RULE_KIND_SYSTEM, Value: "verbose"},
	}
	for _, r := range bad {
		if _, err := n.normalize(r); status.Code(err) != codes.InvalidArgument {
			t.Errorf("normalize(%v %q %v) = %v, want InvalidArgument", r.Kind, r.Value, r.Timeframes, err)
		}
	}
}

func TestPlanRouted(t *testing.T) {
	tgt := func(key string) discord.RouteTarget {
		return discord.RouteTarget{ConfigKey: key, ChannelName: "#" + key, WebhookURL: "https://x/" + key}
	}
	targets := map[string]map[string]discord.RouteTarget{
		"hourly":  {"Technology": tgt("Technology")},
		"daily":   {"Technology": tgt("Technology"), "Finance": tgt("Finance"), discord.RouteKeyDefault: tgt("General"), discord.RouteKeyETFs: tgt("ETFs")},
		"weekly":  {"Technology": tgt("Technology"), discord.RouteKeyDefault: tgt("General")},
		"monthly": {},
	}
	newPlanner := func() *importPlanner {
		return &importPlanner{taken: map[string]bool{}, assigned: map[string]bool{}, norm: &ruleNormalizer{}}
	}
	summary := func(items []*importItem) []string {
		var out []string
		for _, it := range items {
			s := it.pb.Name + ":"
			for _, c := range it.routes {
				s += " " + c.RouteKey + "/" + c.Timeframe
			}
			if it.pb.Skipped {
				s += " [skipped: " + it.pb.SkipReason + "]"
			}
			out = append(out, s)
		}
		return out
	}

	p := newPlanner()
	planRouted(p, targets, false)
	want := []string{
		"Finance: Finance/daily",
		"Technology: Technology/hourly Technology/daily Technology/weekly",
		"ETFs: ETFs/daily",
		"General: General/daily General/weekly",
	}
	if got := summary(p.items); !reflect.DeepEqual(got, want) {
		t.Errorf("one channel per key:\n got %q\nwant %q", got, want)
	}

	p = newPlanner()
	planRouted(p, targets, true)
	want = []string{
		"Finance (daily): Finance/daily",
		"Technology (hourly): Technology/hourly",
		"Technology (daily): Technology/daily",
		"Technology (weekly): Technology/weekly",
		"ETFs (daily): ETFs/daily",
		"General (daily): General/daily",
		"General (weekly): General/weekly",
	}
	if got := summary(p.items); !reflect.DeepEqual(got, want) {
		t.Errorf("split by timeframe:\n got %q\nwant %q", got, want)
	}

	// An existing name is skipped; assigned cells are left alone, and a channel
	// whose cells are all assigned isn't created (nor does it take its name).
	p = newPlanner()
	p.taken["finance"] = true
	p.assigned["Technology\x00daily"] = true
	p.assigned["ETFs\x00daily"] = true
	planRouted(p, targets, false)
	want = []string{
		"Finance: [skipped: a channel with this name already exists]",
		"Technology: Technology/hourly Technology/weekly",
		"ETFs: [skipped: its routing cells are already assigned to other channels]",
		"General: General/daily General/weekly",
	}
	if got := summary(p.items); !reflect.DeepEqual(got, want) {
		t.Errorf("existing state:\n got %q\nwant %q", got, want)
	}
	if p.taken["etfs"] {
		t.Error("a skipped channel kept its name reserved")
	}
}

func TestImportPlannerNames(t *testing.T) {
	p := &importPlanner{taken: map[string]bool{"general": true}, assigned: map[string]bool{}, norm: &ruleNormalizer{}}
	a := p.add("Watchlist", importCategoryTickers, "ticker", "", true)
	b := p.add("watchlist", importCategoryConditions, "custom", "", true)
	c := p.add("GENERAL", importCategoryPortfolios, "portfolio", "", true)
	d := p.add(strings.Repeat("x", maxInboxNameLen+1), importCategoryTickers, "ticker", "", true)
	e := p.add(" Price levels  ", importCategoryConditions, "custom", "", true)
	f := p.add("price levels", importCategoryConditions, "custom", "", true)
	if a.pb.Skipped || !b.pb.Skipped || !c.pb.Skipped || !d.pb.Skipped || e.pb.Skipped || !f.pb.Skipped {
		t.Errorf("skips = %v %v %v %v %v %v, want false true true true false true",
			a.pb.Skipped, b.pb.Skipped, c.pb.Skipped, d.pb.Skipped, e.pb.Skipped, f.pb.Skipped)
	}
	if e.pb.Name != "Price levels" {
		t.Errorf("name = %q, want it trimmed", e.pb.Name)
	}
	p.rule(a, inboxv1.RuleKind_RULE_KIND_TICKER, "aapl", []string{"daily"})
	if len(a.rules) != 1 || a.rules[0].value != "AAPL" || a.pb.Rules[0].GetKind() != inboxv1.RuleKind_RULE_KIND_TICKER {
		t.Errorf("rule = %+v / %+v", a.rules, a.pb.Rules)
	}
	p.rule(a, inboxv1.RuleKind_RULE_KIND_CONDITION, "close >", nil)
	if !a.pb.Skipped || !strings.Contains(a.pb.SkipReason, "close >") {
		t.Errorf("bad rule: skipped=%v reason=%q", a.pb.Skipped, a.pb.SkipReason)
	}
}
