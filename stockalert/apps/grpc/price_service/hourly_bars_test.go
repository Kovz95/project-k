package main

import (
	"context"
	"errors"
	"math"
	"sort"
	"testing"
	"time"

	"stockalert/calendar"
)

// fakeMarket answers FMP's hourly endpoint for one exchange: a candle at each of opens (local "15:04") on every
// weekday from start, up to now (the newest one still forming), newest first, in the exchange's local time.
type fakeMarket struct {
	loc   *time.Location
	opens []string
	start time.Time
	now   *time.Time
	calls int
	err   error
	// A split at splitAt: FMP answers every earlier candle divided by ratio (its history adjusted).
	splitAt time.Time
	ratio   float64
}

func (m *fakeMarket) FetchHourlyRange(_ context.Context, _ string, from, to time.Time) ([]hourlyRow, error) {
	m.calls++
	if m.err != nil {
		return nil, m.err
	}
	var out []hourlyRow
	day := time.Date(from.Year(), from.Month(), from.Day(), 0, 0, 0, 0, m.loc).AddDate(0, 0, -1)
	last := time.Date(to.Year(), to.Month(), to.Day(), 0, 0, 0, 0, m.loc)
	for ; !day.After(last); day = day.AddDate(0, 0, 1) {
		if wd := day.Weekday(); wd == time.Saturday || wd == time.Sunday {
			continue
		}
		for _, hm := range m.opens {
			t, _ := time.ParseInLocation("2006-01-02 15:04", day.Format("2006-01-02")+" "+hm, m.loc)
			if t.Before(m.start) || t.After(*m.now) {
				continue
			}
			p := 100 + float64(t.Unix()%997)/100
			r := hourlyRow{Date: t.Format("2006-01-02 15:04:05"), Open: p, High: p + 1, Low: p - 1, Close: p + 0.5, Volume: 1000}
			if m.ratio > 0 && t.Before(m.splitAt) {
				r.Open, r.High, r.Low, r.Close = r.Open/m.ratio, r.High/m.ratio, r.Low/m.ratio, r.Close/m.ratio
			}
			out = append(out, r)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Date > out[j].Date })
	return out, nil
}

// memHourly is hourlyDB in memory.
type memHourly struct {
	exchanges map[string]string
	rows      map[string][]hourlyCandle
	fills     map[string]hourlyFill
}

func newMemHourly() *memHourly {
	return &memHourly{exchanges: map[string]string{}, rows: map[string][]hourlyCandle{}, fills: map[string]hourlyFill{}}
}

func (d *memHourly) exchangeOf(_ context.Context, t string) (string, error) {
	return d.exchanges[t], nil
}
func (d *memHourly) fill(_ context.Context, t string) (hourlyFill, bool, error) {
	f, ok := d.fills[t]
	return f, ok, nil
}
func (d *memHourly) saveFill(_ context.Context, t string, f hourlyFill) error {
	d.fills[t] = f
	return nil
}
func (d *memHourly) replace(_ context.Context, t string, from time.Time, rows []hourlyCandle) error {
	var keep []hourlyCandle
	for _, r := range d.rows[t] {
		if r.t.Before(from) {
			keep = append(keep, r)
		}
	}
	d.rows[t] = keep
	return d.upsert(context.Background(), t, rows)
}
func (d *memHourly) upsert(_ context.Context, t string, rows []hourlyCandle) error {
	by := map[int64]hourlyCandle{}
	for _, r := range d.rows[t] {
		by[r.t.Unix()] = r
	}
	for _, r := range rows {
		by[r.t.Unix()] = r
	}
	out := make([]hourlyCandle, 0, len(by))
	for _, r := range by {
		out = append(out, r)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].t.Before(out[j].t) })
	d.rows[t] = out
	return nil
}
func (d *memHourly) newestOpens(_ context.Context, t string, n int) ([]time.Time, error) {
	rs := d.rows[t]
	var out []time.Time
	for i := len(rs) - 1; i >= 0 && len(out) < n; i-- {
		out = append(out, rs[i].t)
	}
	return out, nil
}
func (d *memHourly) read(_ context.Context, t string, since time.Time) ([]hourlyCandle, error) {
	var out []hourlyCandle
	for _, r := range d.rows[t] {
		if !r.t.Before(since) {
			out = append(out, r)
		}
	}
	return out, nil
}

func mustLoc(t *testing.T, name string) *time.Location {
	t.Helper()
	loc, err := time.LoadLocation(name)
	if err != nil {
		t.Fatal(err)
	}
	return loc
}

func at(loc *time.Location, s string) time.Time {
	v, err := time.ParseInLocation("2006-01-02 15:04", s, loc)
	if err != nil {
		panic(err)
	}
	return v
}

var nyseOpens = []string{"09:30", "10:30", "11:30", "12:30", "13:30", "14:30", "15:30"}

// setup: one NYSE listing AAA with candles since start; now is a pointer the test moves.
func setup(t *testing.T, start, now time.Time) (*hourlyFiller, *fakeMarket, *memHourly, *time.Time) {
	t.Helper()
	ny := mustLoc(t, "America/New_York")
	clock := now
	m := &fakeMarket{loc: ny, opens: nyseOpens, start: start, now: &clock}
	db := newMemHourly()
	db.exchanges["AAA"] = calendar.ExchangeNYSE
	f := newHourlyFiller(m, db, func() time.Time { return clock })
	return f, m, db, &clock
}

func TestHourlyFirstAskFillsClosedCandlesAndReplaces(t *testing.T) {
	ny := mustLoc(t, "America/New_York")
	now := at(ny, "2026-12-17 11:45") // a Thursday: the 11:30 candle is forming
	f, m, db, _ := setup(t, at(ny, "2026-06-01 09:30"), now)
	// Stored before: a candle in another zone inside the history FMP has (gone after the fill), and one older than
	// anything FMP has (kept).
	db.rows["AAA"] = []hourlyCandle{
		{t: at(ny, "2026-03-02 15:30").UTC(), o: 1, h: 1, l: 1, c: 1},
		{t: time.Date(2026, 9, 1, 3, 0, 0, 0, time.UTC), o: 2, h: 2, l: 2, c: 2},
	}
	resp, err := f.answer(context.Background(), "aaa", time.Time{}, time.Time{}, true)
	if err != nil {
		t.Fatal(err)
	}
	if !resp.Held || resp.Exchange != calendar.ExchangeNYSE || resp.NoHistory || resp.FetchError != "" {
		t.Fatalf("held %v exchange %q no_history %v error %q", resp.Held, resp.Exchange, resp.NoHistory, resp.FetchError)
	}
	// Five years asked for in 60-day windows, stopping after two empty ones before June.
	if m.calls < 4 || m.calls > 6 {
		t.Errorf("FMP calls = %d, want 4 to 6 (about 200 days, then two empty windows)", m.calls)
	}
	n := len(resp.Times)
	if n == 0 || resp.Times[0] != at(ny, "2026-03-02 15:30").Unix() {
		t.Fatalf("the older stored candle isn't kept first: %d candles", n)
	}
	for _, tt := range resp.Times {
		if tt == time.Date(2026, 9, 1, 3, 0, 0, 0, time.UTC).Unix() {
			t.Fatal("the stored candle in another zone survived the fill")
		}
	}
	if got := time.Unix(resp.Times[n-1], 0).In(ny).Format("15:04"); got != "10:30" {
		t.Errorf("newest stored candle opens %s, want 10:30 (11:30 is forming)", got)
	}
	if last := db.rows["AAA"][len(db.rows["AAA"])-1].t; !last.Equal(at(ny, "2026-12-17 10:30")) {
		t.Errorf("the forming candle was stored: newest %v", last.In(ny))
	}
	if resp.Forming == nil || resp.Forming.Time != at(ny, "2026-12-17 11:30").Unix() || resp.Forming.Day != "2026-12-17" {
		t.Errorf("forming = %+v, want the 11:30 candle on 2026-12-17", resp.Forming)
	}
	if resp.Days[n-1] != "2026-12-17" || len(resp.Days) != n || len(resp.Close) != n || len(resp.Volume) != n {
		t.Errorf("columns: days %d close %d volume %d for %d candles; newest day %q", len(resp.Days), len(resp.Close), len(resp.Volume), n, resp.Days[n-1])
	}
	fl := db.fills["AAA"]
	if fl.filledAt.IsZero() || !fl.tailAt.Equal(now) || !fl.filledFrom.Equal(at(ny, "2026-06-01 09:30")) {
		t.Errorf("fill row = %+v", fl)
	}
	// Without forming asked for, no forming candle.
	resp, _ = f.answer(context.Background(), "AAA", time.Time{}, time.Time{}, false)
	if resp.Forming != nil {
		t.Error("a forming candle answered unasked")
	}
}

func TestHourlyTailOnlyWhenACandleCanHaveClosed(t *testing.T) {
	ny := mustLoc(t, "America/New_York")
	f, m, db, clock := setup(t, at(ny, "2026-11-02 09:30"), at(ny, "2026-12-17 11:45"))
	ask := func(when string, freshFrom string, forming bool) int {
		t.Helper()
		*clock = at(ny, when)
		var ff time.Time
		if freshFrom != "" {
			ff = at(ny, freshFrom)
		}
		before := m.calls
		if _, err := f.answer(context.Background(), "AAA", time.Time{}, ff, forming); err != nil {
			t.Fatal(err)
		}
		return m.calls - before
	}
	ask("2026-12-17 11:45", "", false) // the fill
	if n := ask("2026-12-17 11:50", "", false); n != 0 {
		t.Errorf("within ten minutes: %d calls", n)
	}
	if n := ask("2026-12-17 12:20", "", false); n != 0 {
		t.Errorf("before the 11:30 candle closes: %d calls", n)
	}
	if n := ask("2026-12-17 12:31", "", false); n != 1 {
		t.Errorf("after the 11:30 candle closed: %d calls, want 1", n)
	}
	if got := db.rows["AAA"][len(db.rows["AAA"])-1].t; !got.Equal(at(ny, "2026-12-17 11:30")) {
		t.Errorf("newest stored %v, want 11:30", got.In(ny))
	}
	if n := ask("2026-12-17 12:31", "2026-12-17 12:31", false); n != 0 {
		t.Errorf("fresh_from within a minute of the last fetch: %d calls", n)
	}
	if n := ask("2026-12-17 12:33", "2026-12-17 12:32", false); n != 1 {
		t.Errorf("fresh_from after the last fetch: %d calls, want 1", n)
	}
	if n := ask("2026-12-17 12:39", "", true); n != 1 {
		t.Errorf("the forming candle asked for, six minutes on: %d calls, want 1", n)
	}
	// The 15:30 candle closes at the session close, 16:00.
	ask("2026-12-17 15:35", "", false)
	if n := ask("2026-12-17 15:44", "", false); n != 0 {
		t.Errorf("at 15:44, within ten minutes of 15:35's fetch: %d calls", n)
	}
	if n := ask("2026-12-17 16:01", "", false); n != 1 {
		t.Errorf("at 16:01, the 15:30 candle closed at 16:00: %d calls, want 1", n)
	}
	if got := db.rows["AAA"][len(db.rows["AAA"])-1].t; !got.Equal(at(ny, "2026-12-17 15:30")) {
		t.Errorf("newest stored %v, want 15:30", got.In(ny))
	}
	if n := ask("2026-12-17 16:12", "", false); n != 0 {
		t.Errorf("after the close, nothing traded since 16:01: %d calls", n)
	}
	// Nothing trades until Friday's open.
	for _, when := range []string{"2026-12-17 18:00", "2026-12-17 23:30", "2026-12-18 09:00"} {
		if n := ask(when, "", true); n != 0 {
			t.Errorf("%s, market shut since the last fetch: %d calls", when, n)
		}
	}
	if n := ask("2026-12-18 10:31", "", false); n != 1 {
		t.Errorf("Friday after the first candle: %d calls, want 1", n)
	}
	// Friday's session closes; then the weekend.
	ask("2026-12-18 16:15", "", false)
	for _, when := range []string{"2026-12-19 12:00", "2026-12-20 20:00", "2026-12-21 09:15"} {
		if n := ask(when, "", false); n != 0 {
			t.Errorf("%s: %d calls over the weekend", when, n)
		}
	}
	if n := ask("2026-12-21 10:31", "", false); n != 1 {
		t.Errorf("Monday after the first candle: %d calls, want 1", n)
	}
}

// After a split FMP answers the older candles on the new level: the tail sees the stored ones disagree and fills the
// whole history again.
func TestHourlySplitFillsAgain(t *testing.T) {
	ny := mustLoc(t, "America/New_York")
	f, m, db, clock := setup(t, at(ny, "2026-11-02 09:30"), at(ny, "2026-12-16 16:30"))
	if _, err := f.answer(context.Background(), "AAA", time.Time{}, time.Time{}, false); err != nil {
		t.Fatal(err)
	}
	before := db.rows["AAA"][0].c
	m.splitAt, m.ratio = at(ny, "2026-12-17 09:30"), 8
	*clock = at(ny, "2026-12-17 10:31")
	calls := m.calls
	resp, err := f.answer(context.Background(), "AAA", time.Time{}, time.Time{}, false)
	if err != nil || resp.FetchError != "" {
		t.Fatalf("err %v fetch_error %q", err, resp.FetchError)
	}
	if m.calls-calls < 3 {
		t.Errorf("%d FMP calls after the split, want the tail and a whole fill", m.calls-calls)
	}
	if got := db.rows["AAA"][0].c; math.Abs(got*8-before) > 1e-9 {
		t.Errorf("the first stored close is %v, want %v ÷ 8", got, before)
	}
	if got := resp.Close[len(resp.Close)-1]; got < 50 {
		t.Errorf("the candle after the split is %v, on the new level (about 100)", got)
	}
	// A revised print (under 2%) is no split: the tail stores it, nothing more.
	calls = m.calls
	*clock = at(ny, "2026-12-17 11:31")
	f.answer(context.Background(), "AAA", time.Time{}, time.Time{}, false)
	if m.calls-calls != 1 {
		t.Errorf("%d FMP calls for an ordinary tail, want 1", m.calls-calls)
	}
}

func TestLevelMoved(t *testing.T) {
	c := func(sec int64, v float64) hourlyCandle { return hourlyCandle{t: time.Unix(sec, 0), c: v} }
	stored := []hourlyCandle{c(1, 100), c(2, 101), c(3, 102), c(4, 103)}
	if levelMoved(stored, []hourlyCandle{c(1, 100), c(2, 101.5), c(3, 102), c(4, 103), c(5, 104)}) {
		t.Error("one revised print is no level move")
	}
	if !levelMoved(stored, []hourlyCandle{c(1, 50), c(2, 50.5), c(3, 51), c(5, 52)}) {
		t.Error("a 2:1 split is a level move")
	}
	if levelMoved(stored, []hourlyCandle{c(1, 50), c(2, 50.5), c(9, 51)}) {
		t.Error("two shared candles decide nothing")
	}
}

func TestHourlyMissIsRememberedForAWeek(t *testing.T) {
	ny := mustLoc(t, "America/New_York")
	now := at(ny, "2026-12-17 11:45")
	f, m, _, clock := setup(t, at(ny, "2030-01-01 09:30"), now) // FMP has nothing
	resp, err := f.answer(context.Background(), "AAA", time.Time{}, time.Time{}, false)
	if err != nil || !resp.NoHistory || len(resp.Times) != 0 || m.calls != 2 {
		t.Fatalf("first ask: err %v no_history %v candles %d calls %d", err, resp.NoHistory, len(resp.Times), m.calls)
	}
	*clock = now.Add(48 * time.Hour)
	resp, _ = f.answer(context.Background(), "AAA", time.Time{}, time.Time{}, false)
	if !resp.NoHistory || m.calls != 2 {
		t.Errorf("two days on: no_history %v, calls %d (want none)", resp.NoHistory, m.calls)
	}
	*clock = now.Add(8 * 24 * time.Hour)
	f.answer(context.Background(), "AAA", time.Time{}, time.Time{}, false)
	if m.calls != 4 {
		t.Errorf("eight days on: calls %d, want 4 (asked again)", m.calls)
	}
}

func TestHourlyNotHeldAndSeries(t *testing.T) {
	ny := mustLoc(t, "America/New_York")
	f, m, _, _ := setup(t, at(ny, "2026-12-01 09:30"), at(ny, "2026-12-17 11:45"))
	resp, err := f.answer(context.Background(), "ZZZ", time.Time{}, time.Time{}, false)
	if err != nil || resp.Held || m.calls != 0 {
		t.Fatalf("an unknown name: err %v held %v calls %d", err, resp.Held, m.calls)
	}
	resp, err = f.answer(context.Background(), "^GSPC", time.Time{}, time.Time{}, false)
	if err != nil || !resp.Held || resp.Exchange != calendar.ExchangeNYSE || len(resp.Times) == 0 {
		t.Fatalf("^GSPC: err %v held %v exchange %q candles %d", err, resp.Held, resp.Exchange, len(resp.Times))
	}
	if _, err := f.answer(context.Background(), " ", time.Time{}, time.Time{}, false); err == nil {
		t.Error("an empty ticker answered")
	}
}

func TestHourlyFetchErrorAnswersStored(t *testing.T) {
	ny := mustLoc(t, "America/New_York")
	f, m, _, clock := setup(t, at(ny, "2026-11-02 09:30"), at(ny, "2026-12-17 11:45"))
	if _, err := f.answer(context.Background(), "AAA", time.Time{}, time.Time{}, false); err != nil {
		t.Fatal(err)
	}
	m.err = errors.New("FMP API 429 Too Many Requests")
	*clock = at(ny, "2026-12-17 13:35")
	resp, err := f.answer(context.Background(), "AAA", time.Time{}, time.Time{}, false)
	if err != nil || resp.FetchError == "" || len(resp.Times) == 0 {
		t.Fatalf("err %v fetch_error %q candles %d", err, resp.FetchError, len(resp.Times))
	}
	calls := m.calls
	*clock = at(ny, "2026-12-17 13:41")
	resp, _ = f.answer(context.Background(), "AAA", time.Time{}, time.Time{}, false)
	if m.calls != calls || resp.FetchError == "" {
		t.Errorf("within the pause: %d more calls, fetch_error %q", m.calls-calls, resp.FetchError)
	}
}

// An ASX listing's candles are Sydney's: the first opens at 10:00 Sydney, 23:00 UTC the day before, and its session day
// is the Sydney day.
func TestHourlyASXTimesAndDays(t *testing.T) {
	syd := mustLoc(t, "Australia/Sydney")
	clock := at(syd, "2026-12-17 16:30")
	m := &fakeMarket{loc: syd, opens: []string{"10:00", "11:00", "12:00", "13:00", "14:00", "15:00"}, start: at(syd, "2026-12-01 10:00"), now: &clock}
	db := newMemHourly()
	db.exchanges["BHP.AX"] = calendar.ExchangeASX
	f := newHourlyFiller(m, db, func() time.Time { return clock })
	resp, err := f.answer(context.Background(), "BHP.AX", time.Time{}, time.Time{}, false)
	if err != nil {
		t.Fatal(err)
	}
	n := len(resp.Times)
	if n < 6 {
		t.Fatalf("%d candles", n)
	}
	first := time.Unix(resp.Times[n-6], 0)
	if first.UTC().Format("2006-01-02 15:04") != "2026-12-16 23:00" || resp.Days[n-6] != "2026-12-17" {
		t.Errorf("the session's first candle at %s UTC, day %s; want 2026-12-16 23:00 UTC, day 2026-12-17", first.UTC().Format("2006-01-02 15:04"), resp.Days[n-6])
	}
	if resp.Days[n-1] != "2026-12-17" || time.Unix(resp.Times[n-1], 0).In(syd).Format("15:04") != "15:00" {
		t.Errorf("newest candle %s day %s", time.Unix(resp.Times[n-1], 0).In(syd).Format("15:04"), resp.Days[n-1])
	}
}

func TestTradedSince(t *testing.T) {
	ny := mustLoc(t, "America/New_York")
	for _, c := range []struct {
		from, now string
		want      bool
	}{
		{"2026-12-17 11:00", "2026-12-17 11:30", true},  // open now
		{"2026-12-17 08:00", "2026-12-17 20:00", true},  // a whole session in between
		{"2026-12-17 16:30", "2026-12-18 08:00", false}, // overnight
		{"2026-12-18 16:30", "2026-12-21 09:00", false}, // the weekend
		{"2026-12-18 16:30", "2026-12-21 17:00", true},  // Monday's session
		{"2026-12-24 13:30", "2026-12-26 12:00", false}, // Christmas Eve closes 13:00; Christmas shut
	} {
		if got := tradedSince(calendar.ExchangeNYSE, at(ny, c.from), at(ny, c.now)); got != c.want {
			t.Errorf("tradedSince(%s, %s) = %v, want %v", c.from, c.now, got, c.want)
		}
	}
	if !tradedSince(calendar.ExchangeCrypto, at(ny, "2026-12-19 12:00"), at(ny, "2026-12-19 12:30")) {
		t.Error("crypto never shuts")
	}
}
