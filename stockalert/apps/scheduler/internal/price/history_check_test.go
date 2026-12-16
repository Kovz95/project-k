package price

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"math"
	"sort"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"

	"stockalert/calendar"
	db "stockalert/database/generated"
)

// fakeStore keeps prices in maps keyed by ticker, then "2006-01-02".
type fakeStore struct {
	meta    []db.ListStockMetadataForAlertsRow
	daily   map[string]map[string]DailyRow
	weekly  map[string]map[string]float64 // closes
	monthly map[string]map[string]float64
	docs    map[string][]byte
	deleted int
}

func newFakeStore() *fakeStore {
	return &fakeStore{
		daily:   map[string]map[string]DailyRow{},
		weekly:  map[string]map[string]float64{},
		monthly: map[string]map[string]float64{},
		docs:    map[string][]byte{},
	}
}

func day(d pgtype.Date) string { return d.Time.Format("2006-01-02") }

func (s *fakeStore) GetDailyPricesBatch(_ context.Context, arg db.GetDailyPricesBatchParams) ([]db.GetDailyPricesBatchRow, error) {
	var out []db.GetDailyPricesBatchRow
	for _, t := range arg.Tickers {
		for d, r := range s.daily[t] {
			if d < day(arg.SinceDate) {
				continue
			}
			date, _ := time.Parse("2006-01-02", d)
			out = append(out, db.GetDailyPricesBatchRow{Ticker: t, Date: pgtype.Date{Time: date, Valid: true},
				Open: pgtype.Float8{Float64: r.Open, Valid: true}, High: pgtype.Float8{Float64: r.High, Valid: true},
				Low: pgtype.Float8{Float64: r.Low, Valid: true}, Close: r.Close, Volume: pgtype.Int8{Int64: r.Volume, Valid: true}})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Date.Time.Before(out[j].Date.Time) })
	return out, nil
}

func (s *fakeStore) GetWeeklyPricesBatch(_ context.Context, arg db.GetWeeklyPricesBatchParams) ([]db.GetWeeklyPricesBatchRow, error) {
	var out []db.GetWeeklyPricesBatchRow
	for _, t := range arg.Tickers {
		for d, c := range s.weekly[t] {
			date, _ := time.Parse("2006-01-02", d)
			out = append(out, db.GetWeeklyPricesBatchRow{Ticker: t, WeekEnding: pgtype.Date{Time: date, Valid: true}, Close: c})
		}
	}
	return out, nil
}

func (s *fakeStore) GetMonthlyPricesBatch(_ context.Context, arg db.GetMonthlyPricesBatchParams) ([]db.GetMonthlyPricesBatchRow, error) {
	var out []db.GetMonthlyPricesBatchRow
	for _, t := range arg.Tickers {
		for d, c := range s.monthly[t] {
			date, _ := time.Parse("2006-01-02", d)
			out = append(out, db.GetMonthlyPricesBatchRow{Ticker: t, MonthEnding: pgtype.Date{Time: date, Valid: true}, Close: c})
		}
	}
	return out, nil
}

func (s *fakeStore) UpsertDailyPrice(_ context.Context, arg db.UpsertDailyPriceParams) error {
	if s.daily[arg.Ticker] == nil {
		s.daily[arg.Ticker] = map[string]DailyRow{}
	}
	d := day(arg.Date)
	s.daily[arg.Ticker][d] = DailyRow{Date: d, Open: arg.Open.Float64, High: arg.High.Float64, Low: arg.Low.Float64, Close: arg.Close, Volume: arg.Volume.Int64}
	return nil
}

// Like the real query, a week's upsert replaces any other row of that week.
func (s *fakeStore) UpsertWeeklyPrice(_ context.Context, arg db.UpsertWeeklyPriceParams) error {
	if s.weekly[arg.Ticker] == nil {
		s.weekly[arg.Ticker] = map[string]float64{}
	}
	key := calendar.WeekEndingFriday(arg.WeekEnding.Time)
	for d := range s.weekly[arg.Ticker] {
		t, _ := time.Parse("2006-01-02", d)
		if calendar.WeekEndingFriday(t).Equal(key) {
			delete(s.weekly[arg.Ticker], d)
		}
	}
	s.weekly[arg.Ticker][day(arg.WeekEnding)] = arg.Close
	return nil
}

func (s *fakeStore) UpsertMonthlyPrice(_ context.Context, arg db.UpsertMonthlyPriceParams) error {
	if s.monthly[arg.Ticker] == nil {
		s.monthly[arg.Ticker] = map[string]float64{}
	}
	for d := range s.monthly[arg.Ticker] {
		if d[:7] == day(arg.MonthEnding)[:7] {
			delete(s.monthly[arg.Ticker], d)
		}
	}
	s.monthly[arg.Ticker][day(arg.MonthEnding)] = arg.Close
	return nil
}

func (s *fakeStore) DeleteDailyPricesOnDates(_ context.Context, arg db.DeleteDailyPricesOnDatesParams) (int64, error) {
	n := int64(0)
	for _, d := range arg.Dates {
		if _, ok := s.daily[arg.Ticker][day(d)]; ok {
			delete(s.daily[arg.Ticker], day(d))
			n++
		}
	}
	s.deleted += int(n)
	return n, nil
}

func (s *fakeStore) ListStockMetadataForAlerts(context.Context) ([]db.ListStockMetadataForAlertsRow, error) {
	return s.meta, nil
}

func (s *fakeStore) GetAppDocument(_ context.Context, key string) (db.AppDocument, error) {
	p, ok := s.docs[key]
	if !ok {
		return db.AppDocument{}, pgx.ErrNoRows
	}
	return db.AppDocument{DocumentKey: key, Payload: p}, nil
}

func (s *fakeStore) UpsertAppDocument(_ context.Context, arg db.UpsertAppDocumentParams) error {
	s.docs[arg.DocumentKey] = arg.Payload
	return nil
}

func (s *fakeStore) list(t string) {
	s.meta = append(s.meta, db.ListStockMetadataForAlertsRow{Symbol: t, Exchange: pgtype.Text{String: calendar.ExchangeNYSE, Valid: true}})
}

// put stores dailies and the weekly and monthly bars built from them (as the
// jobs would have).
func (s *fakeStore) put(t string, rows []DailyRow) {
	for _, r := range rows {
		_ = s.UpsertDailyPrice(context.Background(), db.UpsertDailyPriceParams{Ticker: t, Date: pgDate(r.Date),
			Open: f8(r.Open), High: f8(r.High), Low: f8(r.Low), Close: r.Close, Volume: pgtype.Int8{Int64: r.Volume, Valid: true}})
	}
	for _, w := range resampleDailyToWeekly(rows) {
		_ = s.UpsertWeeklyPrice(context.Background(), db.UpsertWeeklyPriceParams{Ticker: t, WeekEnding: pgtype.Date{Time: w.WeekEnding, Valid: true}, Close: w.Close})
	}
	for _, mo := range resampleDailyToMonthly(rows) {
		_ = s.UpsertMonthlyPrice(context.Background(), db.UpsertMonthlyPriceParams{Ticker: t, MonthEnding: pgtype.Date{Time: mo.MonthEnding, Valid: true}, Close: mo.Close})
	}
}

func pgDate(d string) pgtype.Date {
	t, _ := time.Parse("2006-01-02", d)
	return pgtype.Date{Time: t, Valid: true}
}

func f8(v float64) pgtype.Float8 { return pgtype.Float8{Float64: v, Valid: true} }

// bars makes one bar per weekday from..to, closing at price(date).
func bars(from, to string, price func(d string) float64) []DailyRow {
	start, _ := time.Parse("2006-01-02", from)
	end, _ := time.Parse("2006-01-02", to)
	var out []DailyRow
	for d := start; !d.After(end); d = d.AddDate(0, 0, 1) {
		if wd := d.Weekday(); wd == time.Saturday || wd == time.Sunday {
			continue
		}
		s := d.Format("2006-01-02")
		p := price(s)
		out = append(out, DailyRow{Date: s, Open: p, High: p * 1.01, Low: p * 0.99, Close: p, Volume: 1000})
	}
	return out
}

func newestFirst(rows []DailyRow) []DailyRow {
	out := append([]DailyRow(nil), rows...)
	sort.Slice(out, func(i, j int) bool { return out[i].Date > out[j].Date })
	return out
}

func testCheck(store *fakeStore, fmp FMPFetcher) *HistoryCheck {
	h := NewHistoryCheck(store, fmp, slog.New(slog.NewTextHandler(io.Discard, nil)))
	h.now = func() time.Time { return time.Date(2026, 12, 16, 23, 0, 0, 0, time.UTC) }
	return h
}

func TestCompareStart(t *testing.T) {
	stored := bars("2021-03-01", "2021-03-31", func(string) float64 { return 100 })
	same := bars("2021-03-01", "2021-03-31", func(string) float64 { return 100.02 })
	half := bars("2021-03-01", "2021-03-31", func(string) float64 { return 50 }) // a 2:1 split since
	if got := compareStart(stored, newestFirst(same)); got != startAgrees {
		t.Fatalf("same level: %v", got)
	}
	if got := compareStart(stored, half); got != startDiffers {
		t.Fatalf("split since: %v", got)
	}
	if got := compareStart(stored, half[:2]); got != startUnclear {
		t.Fatalf("two days in common: %v", got)
	}
	if got := compareStart(stored, bars("2021-06-01", "2021-06-30", func(string) float64 { return 50 })); got != startUnclear {
		t.Fatalf("no days in common: %v", got)
	}
	// One odd day, even the first, doesn't make a different level: the median decides.
	odd := append([]DailyRow(nil), stored...)
	odd[0].Close = 300
	if got := compareStart(odd, stored); got != startAgrees {
		t.Fatalf("one odd day: %v", got)
	}
}

func TestOrphanDays(t *testing.T) {
	fetched := bars("2021-03-01", "2021-12-31", func(string) float64 { return 1 })
	stored := []string{"2021-02-26", "2021-03-01", "2021-03-06", "2021-07-04", "2022-01-03"}
	days, keep := orphanDays(stored, fetched)
	if keep || len(days) != 2 || days[0] != "2021-03-06" || days[1] != "2021-07-04" {
		t.Fatalf("got %v keep=%v; want the weekend and holiday days inside the span", days, keep)
	}
	var many []string
	for i := 1; i <= 9; i++ {
		many = append(many, time.Date(2021, 3, 6, 0, 0, 0, 0, time.UTC).AddDate(0, 0, 7*i).Format("2006-01-02"))
	}
	if _, keep := orphanDays(many, fetched); !keep {
		t.Fatal("nine missing days in 217 should look like an incomplete download, and be kept")
	}
}

func TestHistoryCheckRewritesTheOldLevel(t *testing.T) {
	store := newFakeStore()
	fmp := &MockFMP{Daily: map[string][]DailyRow{}}

	// A: a 2:1 split FMP has adjusted for; only the bars since 2021-05-03 were
	// written again, so the older ones are twice FMP's. 2021-04-05 is stored but
	// no longer in FMP's history.
	var fmpA, storedA []DailyRow
	for _, r := range bars("2021-03-01", "2026-12-16", func(string) float64 { return 100 }) {
		if r.Date != "2021-04-05" {
			fmpA = append(fmpA, r)
		}
		if r.Date < "2021-05-03" {
			r.Close, r.Open, r.High, r.Low = r.Close*2, r.Open*2, r.High*2, r.Low*2
		}
		storedA = append(storedA, r)
	}
	store.put("A", storedA)
	fmp.Daily["A"] = newestFirst(fmpA)

	// B: dailies agree with FMP, but one weekly close is from before an adjustment.
	fmpB := bars("2021-03-01", "2026-12-16", func(d string) float64 { return 40 })
	store.put("B", fmpB)
	store.weekly["B"]["2024-05-10"] = 80
	fmp.Daily["B"] = newestFirst(fmpB)

	// C: FMP no longer has its first bars.
	store.put("C", bars("2021-03-01", "2026-12-16", func(string) float64 { return 7 }))
	fmp.Daily["C"] = newestFirst(bars("2023-01-02", "2026-12-16", func(string) float64 { return 7 }))

	for _, t := range []string{"C", "A", "B"} {
		store.list(t)
	}
	store.meta = append(store.meta, db.ListStockMetadataForAlertsRow{Symbol: "Z"}) // no exchange: skipped

	h := testCheck(store, fmp)
	st, err := h.load(context.Background())
	if err != nil || !st.due(h.now()) {
		t.Fatalf("a first pass should be due: %v", err)
	}
	h.runPass(context.Background(), st)

	for d, r := range store.daily["A"] {
		if math.Abs(r.Close-100) > 1e-9 {
			t.Fatalf("A %s close %v after the rewrite, want 100", d, r.Close)
		}
	}
	if _, ok := store.daily["A"]["2021-04-05"]; ok || store.deleted != 1 {
		t.Fatalf("the day FMP no longer has should be deleted (deleted %d)", store.deleted)
	}
	for d, c := range store.weekly["A"] {
		if math.Abs(c-100) > 1e-9 {
			t.Fatalf("A week %s close %v, want 100", d, c)
		}
	}
	for d, c := range store.monthly["A"] {
		if math.Abs(c-100) > 1e-9 {
			t.Fatalf("A month %s close %v, want 100", d, c)
		}
	}
	if c := store.weekly["B"]["2024-05-10"]; c != 40 {
		t.Fatalf("B's stale week close %v, want it rebuilt to 40", c)
	}

	var saved historyCheckState
	if err := json.Unmarshal(store.docs[historyCheckDoc], &saved); err != nil {
		t.Fatal(err)
	}
	p := saved.Last
	if saved.Current != nil || p == nil || p.Finished == nil {
		t.Fatalf("the pass should be finished: %+v", saved)
	}
	want := historyPass{Checked: 3, Agreed: 1, Rewritten: 1, Unclear: 1, DaysDeleted: 1, WeeksRebuilt: 1}
	got := *p
	got.Started, got.Finished, got.After = time.Time{}, nil, ""
	if got != want {
		t.Fatalf("counts %+v, want %+v", got, want)
	}
	if p.After != "C" {
		t.Fatalf("after %q, want the last symbol checked", p.After)
	}
	if saved.due(h.now()) || !saved.due(h.now().Add(historyCheckEvery)) {
		t.Fatal("the next pass should be due a month after this one started")
	}
}

func TestHistoryCheckResumesAfterTheLastTicker(t *testing.T) {
	store := newFakeStore()
	fmp := &MockFMP{Daily: map[string][]DailyRow{}}
	for _, t := range []string{"A", "B", "C"} {
		rows := bars("2021-03-01", "2021-12-31", func(string) float64 { return 10 })
		store.put(t, rows)
		store.list(t)
		fmp.Daily[t] = rows
	}
	st := &historyCheckState{Current: &historyPass{Started: time.Date(2026, 12, 16, 0, 0, 0, 0, time.UTC), After: "B", Checked: 2, Agreed: 2}}
	h := testCheck(store, fmp)
	h.runPass(context.Background(), st)
	if st.Last == nil || st.Last.Checked != 3 || st.Last.Agreed != 3 {
		t.Fatalf("resumed pass should check only C on top of its counts: %+v", st.Last)
	}
}

// recordingFMP records which daily fetches were made.
type recordingFMP struct {
	MockFMP
	calls []string
}

func (r *recordingFMP) FetchDaily(ctx context.Context, t string, limit int) ([]DailyRow, error) {
	if limit == dailyTailLimit {
		r.calls = append(r.calls, "tail")
	} else {
		r.calls = append(r.calls, "limit")
	}
	return r.MockFMP.FetchDaily(ctx, t, limit)
}

func (r *recordingFMP) FetchDailyRange(ctx context.Context, t, from, to string) ([]DailyRow, error) {
	r.calls = append(r.calls, "range "+from)
	return r.MockFMP.FetchDailyRange(ctx, t, from, to)
}

func TestFetchOneDownloadsTheWholeHistoryWhenTheTailDisagrees(t *testing.T) {
	stored := rec("2026-12-15", map[string]float64{"2026-12-10": 100, "2026-12-11": 101, "2026-12-14": 102, "2026-12-15": 103})
	cases := []struct {
		name  string
		tail  []DailyRow
		rec   *recentDB
		calls string
		whole bool
	}{
		{"agrees", []DailyRow{{Date: "2026-12-16", Close: 104}, {Date: "2026-12-14", Close: 102}, {Date: "2026-12-11", Close: 101}}, stored, "tail", false},
		{"split", []DailyRow{{Date: "2026-12-16", Close: 52}, {Date: "2026-12-14", Close: 51}, {Date: "2026-12-11", Close: 50.5}}, stored, "tail,range " + historyStart, true},
		{"too little overlap", []DailyRow{{Date: "2026-12-16", Close: 104}, {Date: "2026-12-14", Close: 102}}, stored, "tail,limit", false},
		{"nothing stored lately", nil, nil, "limit", false},
	}
	for _, c := range cases {
		fmp := &recordingFMP{MockFMP: MockFMP{Daily: map[string][]DailyRow{"X": c.tail}}}
		u := &Updater{fmp: fmp}
		got := u.fetchOne(context.Background(), "X", c.rec)
		calls := ""
		for i, s := range fmp.calls {
			if i > 0 {
				calls += ","
			}
			calls += s
		}
		if calls != c.calls || got.whole != c.whole {
			t.Errorf("%s: fetches %q whole=%v, want %q whole=%v", c.name, calls, got.whole, c.calls, c.whole)
		}
	}
}
