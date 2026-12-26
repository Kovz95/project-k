package main

import (
	"fmt"
	"reflect"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgtype"

	alertpkg "stockalert/alert"
	db "stockalert/database/generated"
	pricev1 "stockalert/gen/go/price/v1"
	"stockalert/indicator"
)

func text(s string) pgtype.Text { return pgtype.Text{String: s, Valid: s != ""} }

func testAlert(id byte, ticker, tf, logic, conditions string) db.Alert {
	return db.Alert{AlertID: pgtype.UUID{Bytes: [16]byte{15: id}, Valid: true}, Ticker: text(ticker), Timeframe: text(tf),
		CombinationLogic: text(logic), Conditions: []byte(conditions)}
}

const rsiEither = `["rsi(14)[-1] < 30", "rsi(14)[-1] > 70"]`

func TestActiveSignals(t *testing.T) {
	off := testAlert(9, "ZZZ", "1d", "OR", rsiEither)
	off.Action = text("off")
	pair := testAlert(5, "", "1wk", "", `["harsi_flip(14)[-1] > 0"]`)
	pair.IsRatio, pair.Ticker1, pair.Ticker2 = pgtype.Bool{Bool: true, Valid: true}, text("PLD"), text("BXP")
	got := activeSignals([]db.Alert{
		testAlert(1, "PLD", "1d", "OR", rsiEither), testAlert(2, "EQR", "1d", "OR", rsiEither),
		testAlert(3, "PLD", "1d", "", `["rsi(14)[-1] < 30"]`), // the same signal on the same stock
		testAlert(4, "PLD", "1h", "OR", rsiEither), pair, off,
	})
	var lines []string
	for _, a := range got {
		lines = append(lines, fmt.Sprintf("%s %s: %d alerts, %v", a.key.timeframe, a.key.condition, a.alerts, a.symbols))
	}
	want := []string{
		"daily rsi(14)[-1] < 30: 3 alerts, [PLD EQR]",
		"daily rsi(14)[-1] > 70: 2 alerts, [PLD EQR]",
		"hourly rsi(14)[-1] < 30: 1 alerts, [PLD]",
		"hourly rsi(14)[-1] > 70: 1 alerts, [PLD]",
		"weekly harsi_flip(14)[-1] == 1: 1 alerts, [PLD/BXP]",
		"weekly harsi_flip(14)[-1] == 2: 1 alerts, [PLD/BXP]",
	}
	if !reflect.DeepEqual(lines, want) {
		t.Errorf("got\n%q\nwant\n%q", lines, want)
	}
}

func TestSignalBookGroups(t *testing.T) {
	row := func(s, country, sector string) db.ListFullStockMetadataRow {
		return db.ListFullStockMetadataRow{Symbol: s, Country: text(country), RbicsSector: text(sector)}
	}
	b := newSignalBook([]db.ListFullStockMetadataRow{row("PLD", "US", "Real Estate"), row("EQR", "US", "Real Estate"), row("JPM", "US", "Banking"),
		row("LAND.L", "UK", "Real Estate"), row("VNQ", "US", "")})
	if got := b.tickersFor(map[signalSymbol]bool{{ticker: "PLD"}: true}); !reflect.DeepEqual(got, []string{"EQR", "PLD"}) {
		t.Errorf("PLD reads %v", got)
	}
	if got := b.tickersFor(map[signalSymbol]bool{{ticker: "VNQ"}: true}); !reflect.DeepEqual(got, []string{"VNQ"}) {
		t.Errorf("a fund reads %v", got)
	}
	if got := b.tickersFor(map[signalSymbol]bool{{"PLD", "JPM"}: true}); !reflect.DeepEqual(got, []string{"JPM", "PLD"}) {
		t.Errorf("a pair reads %v", got)
	}
}

func TestReplayFires(t *testing.T) {
	ny, _ := time.LoadLocation("America/New_York")
	hourly := replayFires(replayKey{signalKey{"hourly", "x"}, signalSymbol{ticker: "PLD"}}, []string{"2026-06-01T13:30:00Z", "2026-06-01T14:30:00Z"}, []int{1}, ny)
	if len(hourly) != 1 || hourly[0].firedAt.Format(time.RFC3339) != "2026-06-01T15:40:00Z" || dayString(hourly[0].firedDay) != "2026-06-01" || !hourly[0].replay {
		t.Errorf("hourly %+v", hourly)
	}
	weekly := replayFires(replayKey{signalKey{"weekly", "x"}, signalSymbol{ticker: "PLD"}}, []string{"2026-06-05"}, []int{0}, ny)
	if len(weekly) != 1 || !weekly[0].firedAt.IsZero() || dayString(weekly[0].firedDay) != "2026-06-05" {
		t.Errorf("weekly %+v", weekly)
	}
}

func TestJoinedReportsKeepTheirSignals(t *testing.T) {
	a := &pricev1.GetSignalFiresResponse{Signals: []*pricev1.SignalDef{{Condition: "a"}, {Condition: "b"}}, Fires: []*pricev1.SignalFire{{Signal: 1}}, Stocks: []*pricev1.SignalStock{{Ticker: "PLD"}}}
	b := &pricev1.GetSignalFiresResponse{Signals: []*pricev1.SignalDef{{Condition: "old"}}, Fires: []*pricev1.SignalFire{{Signal: 0, Ticker: "X"}}, Stocks: []*pricev1.SignalStock{{Ticker: "PLD"}, {Ticker: "X"}}}
	for i := 0; i < 2; i++ { // twice: the cached ones mustn't move
		j := joinSignalReports(a, b)
		if len(j.Signals) != 3 || j.Signals[j.Fires[1].Signal].Condition != "old" || j.Signals[j.Fires[0].Signal].Condition != "b" || len(j.Stocks) != 2 {
			t.Fatalf("pass %d: %v", i, j)
		}
	}
}

func TestArchivedSignal(t *testing.T) {
	if len(archivedAlerts) != 4*8597*8 {
		t.Fatalf("%d bytes", len(archivedAlerts))
	}
	// The first id of each block finds its own block.
	block := len(archivedAlerts) / 4
	for i, want := range archiveOrder {
		b := archivedAlerts[i*block : i*block+8]
		id := fmt.Sprintf("%x-%x-%x-0000-000000000000", b[:4], b[4:6], b[6:8])
		if got, ok := archivedSignal(id); !ok || got != want {
			t.Errorf("%s: %v %v, want %v", id, got, ok, want)
		}
	}
	for _, id := range []string{"00000000-0000-0000-0000-000000000000", "ffffffff-ffff-ffff-ffff-ffffffffffff", "", "nope"} {
		if got, ok := archivedSignal(id); ok {
			t.Errorf("%q found %v", id, got)
		}
	}
}

func TestCrossSide(t *testing.T) {
	d := func(s string) int32 { x, _ := time.Parse("2006-01-02", s); return civilDay(x) }
	// Friday 12 June to Friday 19 June 2026.
	closes := []dayClose{{d("2026-06-12"), 100}, {d("2026-06-15"), 90}, {d("2026-06-16"), 91}, {d("2026-06-17"), 92}, {d("2026-06-18"), 93}, {d("2026-06-19"), 95}}
	sides := alertpkg.SplitSides(archivedCross)
	if len(sides) != 2 {
		t.Fatal(sides)
	}
	if got := crossSide(closes, d("2026-06-19"), "daily"); got != sides[0] {
		t.Errorf("up on the day: %s", got)
	}
	if got := crossSide(closes, d("2026-06-19"), "weekly"); got != sides[1] {
		t.Errorf("down on the week: %s", got)
	}
	if got := crossSide(closes, d("2026-06-21"), "weekly"); got != sides[1] {
		t.Errorf("a Sunday run reads the week that ended: %s", got)
	}
	if got := crossSide(closes, d("2026-08-01"), "daily"); got != archivedCross {
		t.Errorf("no price near that day, yet %s", got)
	}
	if got := crossSide(nil, d("2026-06-19"), "daily"); got != archivedCross {
		t.Errorf("no prices: %s", got)
	}
}

func TestBackfillSeesOnlyWhatTheAlertSaw(t *testing.T) {
	a := testAlert(1, "PLD", "1h", "OR", rsiEither)
	hourly := &indicator.OHLCV{}
	start := time.Date(2026, 12, 7, 14, 30, 0, 0, time.UTC)
	for h := 0; h < 7; h++ {
		hourly.Dates = append(hourly.Dates, start.Add(time.Duration(h)*time.Hour).Format(time.RFC3339))
		for _, c := range []*[]float64{&hourly.Open, &hourly.High, &hourly.Low, &hourly.Close, &hourly.Volume} {
			*c = append(*c, float64(h))
		}
	}
	load := func(string) *indicator.OHLCV { return hourly }
	// 15:40 UTC: the 14:30 candle has closed, the 15:30 one is ten minutes old.
	v := backfillView(&a, "hourly", start.Add(70*time.Minute), civilDay(start), load)
	if v["hourly"].Len() != 1 {
		t.Errorf("at 10:40 it saw %d candles", v["hourly"].Len())
	}
	// 21:10 UTC: the half-hour candle of 20:30 is done.
	v = backfillView(&a, "hourly", start.Add(6*time.Hour+40*time.Minute), civilDay(start), load)
	if v["hourly"].Len() != 7 {
		t.Errorf("after the close it saw %d candles", v["hourly"].Len())
	}
}

func TestInboxFires(t *testing.T) {
	a := testAlert(1, "PLD", "1d", "OR", rsiEither)
	at := time.Date(2026, 12, 8, 21, 40, 0, 0, time.UTC)
	v := 28.2
	answer := inboxAnswer{at: at.Add(3 * time.Minute), conditions: []inboxCondition{{Text: "rsi(14)[-1]  < 30", Met: true}, {Text: "rsi(14)[-1] > 70"}}}
	answer.conditions[0].Readings = append(answer.conditions[0].Readings, struct {
		Left        *float64 `json:"left"`
		LeftLiteral bool     `json:"left_literal"`
	}{Left: &v})
	got := inboxFires(&a, "daily", []inboxAnswer{answer}, at, []alertpkg.SignalFire{{Condition: "rsi(14)[-1] < 30", Held: true}})
	if len(got) != 1 || got[0].Condition != "rsi(14)[-1] < 30" || got[0].Reading != 28.2 || !got[0].Held || got[0].Ticker != "PLD" {
		t.Errorf("got %+v", got)
	}
	answer.at = at.Add(24 * time.Hour)
	if got := inboxFires(&a, "daily", []inboxAnswer{answer}, at, nil); got != nil {
		t.Errorf("the next day's card answered for this one: %+v", got)
	}
	// A two-sided condition's card doesn't say which side: prices have to.
	flip := testAlert(2, "PLD", "1wk", "", `["harsi_flip(14)[-1] > 0"]`)
	card := inboxAnswer{at: at, conditions: []inboxCondition{{Text: "harsi_flip(14)[-1] > 0", Met: true}}}
	if got := inboxFires(&flip, "weekly", []inboxAnswer{card}, at, nil); len(got) != 0 {
		t.Errorf("got %+v", got)
	}
}
