package main

import (
	"reflect"
	"strings"
	"testing"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	alertv1 "stockalert/gen/go/alert/v1"
)

func TestValidateListReadsAWholeList(t *testing.T) {
	got, reason := validateList(&alertv1.ListCopy{
		Id: " 3f2c-uuid ", Name: " Net lease ", Enabled: true, Digest: "abc",
		Tickers: []string{"o", " NNN ", "O", "bbox.l"},
		Pairs:   []*alertv1.ListCopyPair{{A: "nnn", B: "o"}, {A: "O", B: "NNN"}, {A: "NNN", B: "O"}},
	})
	if reason != "" {
		t.Fatalf("refused: %s", reason)
	}
	want := copiedList{
		ID: "3f2c-uuid", Name: "Net lease", Enabled: true, Kind: "list", Digest: "abc",
		Tickers: []string{"O", "NNN", "BBOX.L"},
		// Leg for leg, in the order given: (NNN, O) and (O, NNN) are two pairs.
		Pairs: [][2]string{{"NNN", "O"}, {"O", "NNN"}},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v\nwant %+v", got, want)
	}
	if got, _ := validateList(&alertv1.ListCopy{Id: "book:all", Name: "Book", Kind: "book"}); got.Kind != "book" || got.Tickers != nil {
		t.Fatalf("a book list with no members: %+v", got)
	}
	// An auto basket: its id names the value, longer than a UUID.
	autoID := "auto:subindustry:Specialized REITs - Health Care Facilities:country:United States"
	if got, why := validateList(&alertv1.ListCopy{Id: autoID, Name: "Auto Sub: Health Care (United States)", Kind: "auto", Tickers: []string{"well", "VTR"}}); why != "" || got.Kind != "auto" || got.ID != autoID || !reflect.DeepEqual(got.Tickers, []string{"WELL", "VTR"}) {
		t.Fatalf("an auto basket: %+v (%s)", got, why)
	}
}

func TestValidateListRefusals(t *testing.T) {
	long := strings.Repeat("x", listIDMaxLen+1)
	for _, c := range []struct {
		l    *alertv1.ListCopy
		want string
	}{
		{&alertv1.ListCopy{Id: " ", Name: "n"}, "the id is empty"},
		{&alertv1.ListCopy{Id: long, Name: "n"}, "the id is longer than 200 characters"},
		{&alertv1.ListCopy{Id: strings.Repeat("x", listIDMaxLen), Name: " "}, "the name is empty"},
		{&alertv1.ListCopy{Id: "a", Name: "n", Kind: "basket"}, "kind must be list, book or auto"},
		{&alertv1.ListCopy{Id: "a", Name: "n", Kind: "auto"}, "an auto basket's id starts auto:, and only an auto basket's does"},
		{&alertv1.ListCopy{Id: "auto:sector:Office", Name: "n"}, "an auto basket's id starts auto:, and only an auto basket's does"},
		{&alertv1.ListCopy{Id: "a", Name: "n", Tickers: []string{"O", " "}}, "member 2 has no symbol"},
		{&alertv1.ListCopy{Id: "a", Name: "n", Pairs: []*alertv1.ListCopyPair{{A: "O", B: "NNN"}, {A: "o", B: "O"}}}, "pair 2 needs two different legs"},
		{&alertv1.ListCopy{Id: "a", Name: "n", Pairs: []*alertv1.ListCopyPair{{A: "O"}}}, "pair 1 needs two different legs"},
	} {
		if _, reason := validateList(c.l); reason != c.want {
			t.Errorf("%+v: reason %q, want %q", c.l, reason, c.want)
		}
	}
}

func TestPlanReplaceLists(t *testing.T) {
	existing := map[string]string{
		"viz-kept":    listSourceViz, // named in keep_ids
		"viz-changed": listSourceViz, // sent
		"viz-gone":    listSourceViz, // viz no longer has it
		"viz-bad":     listSourceViz, // sent, refused: its last copy stays
		"a1b2c3d4":    listSourceAlert,
	}
	req := &alertv1.ReplaceListsRequest{
		Complete: true,
		KeepIds:  []string{"viz-kept"},
		Lists: []*alertv1.ListCopy{
			{Id: "viz-changed", Name: "Changed", Tickers: []string{"O"}},
			{Id: "viz-new", Name: "New"},
			{Id: "viz-new", Name: "Again"},
			{Id: "viz-bad", Name: ""},
			{Id: "a1b2c3d4", Name: "Clash"},
		},
	}
	plan := planReplaceLists(req, existing)
	var written []string
	for _, l := range plan.Write {
		written = append(written, l.ID)
	}
	if !reflect.DeepEqual(written, []string{"viz-changed", "viz-new"}) {
		t.Fatalf("written %v", written)
	}
	if !reflect.DeepEqual(plan.Create, map[string]bool{"viz-new": true}) {
		t.Fatalf("created %v", plan.Create)
	}
	if !reflect.DeepEqual(plan.Delete, []string{"viz-gone"}) {
		t.Fatalf("deleted %v (an alert row, a kept id and a refused id must stay)", plan.Delete)
	}
	refused := map[string]string{}
	for _, r := range plan.Refused {
		refused[r.Id+"|"+r.Reason] = r.Reason
	}
	for _, k := range []string{
		"viz-new|sent twice in one call",
		"viz-bad|the name is empty",
		"a1b2c3d4|an alert-app portfolio has this id: the import converts it",
	} {
		if _, ok := refused[k]; !ok {
			t.Errorf("not refused: %s (got %v)", k, refused)
		}
	}
	if len(plan.Refused) != 3 {
		t.Fatalf("refused %d, want 3", len(plan.Refused))
	}

	// Without complete nothing is deleted.
	req.Complete = false
	if plan := planReplaceLists(req, existing); len(plan.Delete) != 0 {
		t.Fatalf("deleted without complete: %v", plan.Delete)
	}
	// complete with nothing sent deletes every viz row and no alert row.
	plan = planReplaceLists(&alertv1.ReplaceListsRequest{Complete: true}, existing)
	if !reflect.DeepEqual(plan.Delete, []string{"viz-bad", "viz-changed", "viz-gone", "viz-kept"}) {
		t.Fatalf("deleted %v", plan.Delete)
	}
}

func TestIsDiscordWebhookURL(t *testing.T) {
	for raw, want := range map[string]bool{
		"https://discord.com/api/webhooks/123/abc":         true,
		" https://discordapp.com/api/webhooks/1/x ":        true,
		"https://ptb.discord.com/api/v10/webhooks/1/x":     true,
		"https://canary.discord.com/api/webhooks/1/x":      true,
		"https://DISCORD.com/api/webhooks/1/x":             true,
		"http://discord.com/api/webhooks/1/x":              false,
		"https://discord.com/api/webhooks/abc/x":           false,
		"https://discord.com/api/webhooks/1":               false,
		"https://evil.example/api/webhooks/1/x":            false,
		"https://discord.com.evil.example/api/webhooks/1/": false,
		"not a url": false,
	} {
		if got := isDiscordWebhookURL(raw); got != want {
			t.Errorf("isDiscordWebhookURL(%q) = %v, want %v", raw, got, want)
		}
	}
}

func TestPortfolioWritesSwitch(t *testing.T) {
	for payload, want := range map[string]bool{"": false, `{"refused": false}`: false, `{"refused": true}`: true, `{}`: false} {
		got, err := parsePortfolioWrites([]byte(payload))
		if err != nil || got != want {
			t.Errorf("parsePortfolioWrites(%q) = %v, %v; want %v", payload, got, err, want)
		}
	}
	if _, err := parsePortfolioWrites([]byte("{")); err == nil {
		t.Error("a broken document read as a switch")
	}
	if err := portfolioWriteRefusal(false, listSourceAlert); err != nil {
		t.Fatalf("an alert portfolio with the switch off: %v", err)
	}
	if err := portfolioWriteRefusal(false, ""); err != nil {
		t.Fatalf("no row with the switch off: %v", err)
	}
	for _, c := range []struct {
		on     bool
		source string
		msg    string
	}{
		{true, listSourceAlert, portfolioWritesRefusedMessage},
		{true, "", portfolioWritesRefusedMessage},
		{false, listSourceViz, vizListWriteMessage},
	} {
		err := portfolioWriteRefusal(c.on, c.source)
		if status.Code(err) != codes.FailedPrecondition || status.Convert(err).Message() != c.msg {
			t.Errorf("on=%v source=%q: %v", c.on, c.source, err)
		}
	}
}

func TestPlanAdopt(t *testing.T) {
	existing := map[string]string{
		"a1b2c3d4": listSourceAlert, // to adopt
		"e5f6a7b8": listSourceAlert, // to adopt, sent twice and with spaces
		"c0ffee00": listSourceViz,   // adopted by an earlier run
	}
	got := planAdopt([]string{"e5f6a7b8", " a1b2c3d4 ", "c0ffee00", "gone0000", "", " e5f6a7b8"}, existing)
	want := adoptPlan{Adopt: []string{"a1b2c3d4", "e5f6a7b8"}, Already: 1, Missing: 1}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v\nwant %+v", got, want)
	}
	// Nothing sent: nothing to do (the call still reports the switch and what's left).
	if got := planAdopt(nil, existing); len(got.Adopt) != 0 || got.Already != 0 || got.Missing != 0 {
		t.Fatalf("an empty call: %+v", got)
	}
}
