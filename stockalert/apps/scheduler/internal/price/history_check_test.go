package price

import (
	"context"
	"encoding/json"
	"errors"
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
	// The rest of each weekly and monthly bar, by the same keys; a row's close
	// is weekly's or monthly's, so a test can set a stale close alone.
	weeklyRest  map[string]map[string]periodRest
	monthlyRest map[string]map[string]periodRest
	docs        map[string][]byte
	deleted     int
	// dividends: ticker -> ex-date -> amount
	dividends map[string]map[string]float64
	// statements: bulk daily writes made, rows removed by DeleteWeekly/MonthlyPricesNotIn
	dailyStatements int
	periodsRemoved  int
}

type periodRest struct {
	Open, High, Low float64
	Volume          int64
}

func setRest(m map[string]map[string]periodRest, ticker, d string, r periodRest) {
	if m[ticker] == nil {
		m[ticker] = map[string]periodRest{}
	}
	m[ticker][d] = r
}

func newFakeStore() *fakeStore {
	return &fakeStore{
		daily:       map[string]map[string]DailyRow{},
		weekly:      map[string]map[string]float64{},
		monthly:     map[string]map[string]float64{},
		weeklyRest:  map[string]map[string]periodRest{},
		monthlyRest: map[string]map[string]periodRest{},
		docs:        map[string][]byte{},
		dividends:   map[string]map[string]float64{},
	}
}

func (s *fakeStore) BulkUpsertDailyPrices(_ context.Context, arg db.BulkUpsertDailyPricesParams) (int64, error) {
	if s.daily[arg.Ticker] == nil {
		s.daily[arg.Ticker] = map[string]DailyRow{}
	}
	seen := map[string]bool{}
	for i, d := range arg.Dates {
		k := day(d)
		if seen[k] {
			return 0, errors.New("ON CONFLICT DO UPDATE command cannot affect row a second time")
		}
		seen[k] = true
		s.daily[arg.Ticker][k] = DailyRow{Date: k, Open: arg.Opens[i], High: arg.Highs[i], Low: arg.Lows[i], Close: arg.Closes[i], Volume: arg.Volumes[i]}
	}
	s.dailyStatements++
	return int64(len(arg.Dates)), nil
}

func (s *fakeStore) BulkUpsertWeeklyPrices(_ context.Context, arg db.BulkUpsertWeeklyPricesParams) (int64, error) {
	if s.weekly[arg.Ticker] == nil {
		s.weekly[arg.Ticker] = map[string]float64{}
	}
	for i, d := range arg.WeekEndings {
		s.weekly[arg.Ticker][day(d)] = arg.Closes[i]
		setRest(s.weeklyRest, arg.Ticker, day(d), periodRest{arg.Opens[i], arg.Highs[i], arg.Lows[i], arg.Volumes[i]})
	}
	return int64(len(arg.WeekEndings)), nil
}

func (s *fakeStore) BulkUpsertMonthlyPrices(_ context.Context, arg db.BulkUpsertMonthlyPricesParams) (int64, error) {
	if s.monthly[arg.Ticker] == nil {
		s.monthly[arg.Ticker] = map[string]float64{}
	}
	for i, d := range arg.MonthEndings {
		s.monthly[arg.Ticker][day(d)] = arg.Closes[i]
		setRest(s.monthlyRest, arg.Ticker, day(d), periodRest{arg.Opens[i], arg.Highs[i], arg.Lows[i], arg.Volumes[i]})
	}
	return int64(len(arg.MonthEndings)), nil
}

func deleteNotIn(rows map[string]float64, from, to pgtype.Date, keep []pgtype.Date) int64 {
	k := map[string]bool{}
	for _, d := range keep {
		k[day(d)] = true
	}
	n := int64(0)
	for d := range rows {
		if d >= day(from) && d <= day(to) && !k[d] {
			delete(rows, d)
			n++
		}
	}
	return n
}

func (s *fakeStore) DeleteWeeklyPricesNotIn(_ context.Context, arg db.DeleteWeeklyPricesNotInParams) (int64, error) {
	n := deleteNotIn(s.weekly[arg.Ticker], arg.FromDate, arg.ToDate, arg.Keep)
	s.periodsRemoved += int(n)
	return n, nil
}

func (s *fakeStore) DeleteMonthlyPricesNotIn(_ context.Context, arg db.DeleteMonthlyPricesNotInParams) (int64, error) {
	n := deleteNotIn(s.monthly[arg.Ticker], arg.FromDate, arg.ToDate, arg.Keep)
	s.periodsRemoved += int(n)
	return n, nil
}

func (s *fakeStore) BulkUpsertDividends(_ context.Context, arg db.BulkUpsertDividendsParams) (int64, error) {
	seen := map[string]bool{}
	for i, t := range arg.Tickers {
		k := t + " " + day(arg.ExDates[i])
		if seen[k] {
			return 0, errors.New("ON CONFLICT DO UPDATE command cannot affect row a second time")
		}
		seen[k] = true
		if s.dividends[t] == nil {
			s.dividends[t] = map[string]float64{}
		}
		s.dividends[t][day(arg.ExDates[i])] = arg.Amounts[i]
	}
	return int64(len(arg.Tickers)), nil
}

func (s *fakeStore) DeleteDividendsNotIn(_ context.Context, arg db.DeleteDividendsNotInParams) (int64, error) {
	k := map[string]bool{}
	for _, d := range arg.Keep {
		k[day(d)] = true
	}
	n := int64(0)
	for d := range s.dividends[arg.Ticker] {
		if !k[d] {
			delete(s.dividends[arg.Ticker], d)
			n++
		}
	}
	return n, nil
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
			if d < day(arg.SinceDate) {
				continue
			}
			r := s.weeklyRest[t][d]
			out = append(out, db.GetWeeklyPricesBatchRow{Ticker: t, WeekEnding: pgtype.Date{Time: date, Valid: true}, Close: c,
				Open: f8(r.Open), High: f8(r.High), Low: f8(r.Low), Volume: pgtype.Int8{Int64: r.Volume, Valid: true}})
		}
	}
	return out, nil
}

func (s *fakeStore) GetMonthlyPricesBatch(_ context.Context, arg db.GetMonthlyPricesBatchParams) ([]db.GetMonthlyPricesBatchRow, error) {
	var out []db.GetMonthlyPricesBatchRow
	for _, t := range arg.Tickers {
		for d, c := range s.monthly[t] {
			date, _ := time.Parse("2006-01-02", d)
			if d < day(arg.SinceDate) {
				continue
			}
			r := s.monthlyRest[t][d]
			out = append(out, db.GetMonthlyPricesBatchRow{Ticker: t, MonthEnding: pgtype.Date{Time: date, Valid: true}, Close: c,
				Open: f8(r.Open), High: f8(r.High), Low: f8(r.Low), Volume: pgtype.Int8{Int64: r.Volume, Valid: true}})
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
	setRest(s.weeklyRest, arg.Ticker, day(arg.WeekEnding), periodRest{arg.Open.Float64, arg.High.Float64, arg.Low.Float64, arg.Volume.Int64})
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
	setRest(s.monthlyRest, arg.Ticker, day(arg.MonthEnding), periodRest{arg.Open.Float64, arg.High.Float64, arg.Low.Float64, arg.Volume.Int64})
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

// LastDailyPerTicker: every ticker with daily bars, its exchange where it is listed.
func (s *fakeStore) LastDailyPerTicker(context.Context) ([]db.LastDailyPerTickerRow, error) {
	ex := map[string]pgtype.Text{}
	for _, m := range s.meta {
		ex[m.Symbol] = m.Exchange
	}
	var out []db.LastDailyPerTickerRow
	for t, rows := range s.daily {
		last := ""
		for d := range rows {
			if d > last {
				last = d
			}
		}
		if last != "" {
			out = append(out, db.LastDailyPerTickerRow{Ticker: t, LastDate: pgDay(last), Exchange: ex[t]})
		}
	}
	return out, nil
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
		_ = s.UpsertDailyPrice(context.Background(), db.UpsertDailyPriceParams{Ticker: t, Date: pgDay(r.Date),
			Open: f8(r.Open), High: f8(r.High), Low: f8(r.Low), Close: r.Close, Volume: pgtype.Int8{Int64: r.Volume, Valid: true}})
	}
	for _, w := range resampleDailyToWeekly(rows) {
		_ = s.UpsertWeeklyPrice(context.Background(), db.UpsertWeeklyPriceParams{Ticker: t, WeekEnding: pgtype.Date{Time: w.WeekEnding, Valid: true},
			Open: f8(w.Open), High: f8(w.High), Low: f8(w.Low), Close: w.Close, Volume: pgtype.Int8{Int64: w.Volume, Valid: true}})
	}
	for _, mo := range resampleDailyToMonthly(rows) {
		_ = s.UpsertMonthlyPrice(context.Background(), db.UpsertMonthlyPriceParams{Ticker: t, MonthEnding: pgtype.Date{Time: mo.MonthEnding, Valid: true},
			Open: f8(mo.Open), High: f8(mo.High), Low: f8(mo.Low), Close: mo.Close, Volume: pgtype.Int8{Int64: mo.Volume, Valid: true}})
	}
}

func pgDay(d string) pgtype.Date {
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
	if _, keep := orphanDays(many, fetched); keep {
		t.Fatal("nine missing days in 217 should be deleted: under a tenth")
	}
	var lots []string
	for i := 1; i <= 25; i++ {
		lots = append(lots, time.Date(2021, 3, 6, 0, 0, 0, 0, time.UTC).AddDate(0, 0, 7*i).Format("2006-01-02"))
	}
	if _, keep := orphanDays(lots, fetched); !keep {
		t.Fatal("25 missing days in 217 should look like an incomplete download, and be kept")
	}
	// The four Taiwanese names of 2026-12-16: about 30 days FMP dropped from ~1,400.
	long := bars("2021-03-01", "2026-12-16", func(string) float64 { return 1 })
	var thirty []string
	for i := 0; i < 30; i++ {
		thirty = append(thirty, time.Date(2021, 3, 7, 0, 0, 0, 0, time.UTC).AddDate(0, 0, 49*i).Format("2006-01-02"))
	}
	if days, keep := orphanDays(thirty, long); keep || len(days) != 30 {
		t.Fatalf("30 of %d: %d days keep=%v, want all 30 deleted", len(long), len(days), keep)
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
	st, err := h.load(context.Background(), historyCheckDoc)
	if err != nil || !st.due(h.now()) {
		t.Fatalf("a first pass should be due: %v", err)
	}
	h.runPass(context.Background(), st, checkPass)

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
	want := historyPass{Checked: 3, Agreed: 1, Rewritten: 1, Unclear: 1, DaysDeleted: 1, WeeksRebuilt: 1, WeeksDiffer: 1}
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
	h.runPass(context.Background(), st, checkPass)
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
	whole := "range " + historyFrom
	cases := []struct {
		name    string
		tail    []DailyRow
		rec     *recentDB
		newest  string
		calls   string
		whole   bool
		stopped bool
	}{
		{"agrees", []DailyRow{{Date: "2026-12-16", Close: 104}, {Date: "2026-12-14", Close: 102}, {Date: "2026-12-11", Close: 101}}, stored, "", "tail", false, false},
		{"split", []DailyRow{{Date: "2026-12-16", Close: 52}, {Date: "2026-12-14", Close: 51}, {Date: "2026-12-11", Close: 50.5}}, stored, "", "tail," + whole, true, false},
		{"too little overlap", []DailyRow{{Date: "2026-12-16", Close: 104}, {Date: "2026-12-14", Close: 102}}, stored, "", "tail," + whole, true, false},
		{"new", nil, nil, "", whole, true, false},
		{"stopped", []DailyRow{{Date: "2026-10-30", Close: 9}, {Date: "2026-10-29", Close: 9}}, nil, "2026-10-30", "tail", false, true},
		{"back after a gap", []DailyRow{{Date: "2026-12-16", Close: 9}, {Date: "2026-10-30", Close: 9}}, nil, "2026-10-30", "tail," + whole, true, false},
	}
	for _, c := range cases {
		fmp := &recordingFMP{MockFMP: MockFMP{Daily: map[string][]DailyRow{"X": c.tail}}}
		u := &Updater{fmp: fmp}
		got := u.fetchOne(context.Background(), "X", c.rec, c.newest, nil)
		calls := ""
		for i, s := range fmp.calls {
			if i > 0 {
				calls += ","
			}
			calls += s
		}
		if calls != c.calls || got.whole != c.whole || got.full != c.whole || got.stopped != c.stopped {
			t.Errorf("%s: fetches %q whole=%v full=%v stopped=%v, want %q whole=%v stopped=%v",
				c.name, calls, got.whole, got.full, got.stopped, c.calls, c.whole, c.stopped)
		}
	}
}

func TestFetchOneIgnoresADayTheWritersDrop(t *testing.T) {
	// A ticker that stopped on Friday 2026-10-30; FMP's tail also holds a
	// Saturday copy of that bar, which storableDailyRows drops on the ASX.
	tail := []DailyRow{{Date: "2026-10-31", Close: 9}, {Date: "2026-10-30", Close: 9}, {Date: "2026-10-29", Close: 9}}
	fmp := &recordingFMP{MockFMP: MockFMP{Daily: map[string][]DailyRow{"X": tail}}}
	u := &Updater{fmp: fmp}
	keep := func(rows []DailyRow) []DailyRow {
		return storableDailyRows(calendar.ExchangeASX, rows, time.Date(2026, 12, 16, 12, 0, 0, 0, time.UTC))
	}
	got := u.fetchOne(context.Background(), "X", nil, "2026-10-30", keep)
	if got.whole || !got.stopped || len(fmp.calls) != 1 {
		t.Fatalf("whole=%v stopped=%v calls=%v: a dropped weekend copy isn't a gap", got.whole, got.stopped, fmp.calls)
	}
}

func TestWriteDailyRowsIsOneStatementAndTheLastRowOfADayWins(t *testing.T) {
	store := newFakeStore()
	rows := []DailyRow{{Date: "2026-12-14", Close: 1}, {Date: "2026-12-15", Close: 2}, {Date: "2026-12-14", Close: 3}, {Date: "bad", Close: 4}}
	if err := writeDailyRows(context.Background(), store, "X", rows); err != nil {
		t.Fatal(err)
	}
	if store.dailyStatements != 1 || len(store.daily["X"]) != 2 || store.daily["X"]["2026-12-14"].Close != 3 {
		t.Fatalf("statements %d, rows %v", store.dailyStatements, store.daily["X"])
	}
	if err := writeDailyRows(context.Background(), store, "X", nil); err != nil || store.dailyStatements != 1 {
		t.Fatalf("no rows: no statement (%d, %v)", store.dailyStatements, err)
	}
}

func TestRewriteRemovesPeriodsWhoseDaysAreGone(t *testing.T) {
	store := newFakeStore()
	all := bars("2024-01-01", "2024-03-29", func(string) float64 { return 10 })
	store.put("X", all)
	// A second row in one week (a legacy Thursday stamp), which the rebuild must not keep.
	store.weekly["X"]["2024-02-01"] = 10
	// FMP no longer has the week of 2024-02-12 (a whole week, five days: under a
	// tenth of the history, so they are deleted).
	var fmpRows []DailyRow
	for _, r := range all {
		if r.Date < "2024-02-12" || r.Date > "2024-02-16" {
			fmpRows = append(fmpRows, r)
		}
	}
	now := time.Date(2026, 12, 16, 23, 0, 0, 0, time.UTC)
	res, err := rewriteHistory(context.Background(), store, calendar.ExchangeNYSE, "X", fmpRows, now)
	if err != nil {
		t.Fatal(err)
	}
	if res.DaysDeleted != 5 || res.DaysKept != 0 {
		t.Fatalf("days deleted %d kept %d, want 5 and 0", res.DaysDeleted, res.DaysKept)
	}
	if _, ok := store.weekly["X"]["2024-02-16"]; ok {
		t.Fatal("the week whose days FMP no longer has should be removed")
	}
	if _, ok := store.weekly["X"]["2024-02-01"]; ok {
		t.Fatal("a second row in a week should be removed")
	}
	if res.WeeksRemoved != 2 || len(store.weekly["X"]) != res.Weeks {
		t.Fatalf("weeks removed %d, weeks %d stored %d", res.WeeksRemoved, res.Weeks, len(store.weekly["X"]))
	}
	if res.Months != 3 || res.MonthsRemoved != 0 || len(store.monthly["X"]) != 3 {
		t.Fatalf("months %d removed %d stored %d", res.Months, res.MonthsRemoved, len(store.monthly["X"]))
	}
}

func TestReplaceDividends(t *testing.T) {
	store := newFakeStore()
	ctx := context.Background()
	store.dividends["X"] = map[string]float64{"2020-01-02": 1, "2021-06-01": 0.5}
	// FMP answering none changes nothing.
	if n, summed, err := replaceDividends(ctx, store, "X", nil); n != 0 || summed != 0 || err != nil || len(store.dividends["X"]) != 2 {
		t.Fatalf("empty: %d %d %v %v", n, summed, err, store.dividends["X"])
	}
	rows := []DividendRow{
		{Date: "2021-06-01", AdjDividend: 0.25, Dividend: 0.5}, // split 2:1 since
		{Date: "2022-06-01", AdjDividend: 0, Dividend: 0.3},    // two on one day: summed
		{Date: "2022-06-01", AdjDividend: 0.25, Dividend: 0.25},
		{Date: "2023-06-01", AdjDividend: 0, Dividend: 0.4}, // no adjusted amount: the declared one
		{Date: "", AdjDividend: 1},                          // no date: skipped
		{Date: "2023-01-03"},                                // no amount: skipped
	}
	n, summed, err := replaceDividends(ctx, store, "X", rows)
	if err != nil || n != 3 || summed != 1 {
		t.Fatalf("stored %d, summed %d, %v", n, summed, err)
	}
	want := map[string]float64{"2021-06-01": 0.25, "2022-06-01": 0.55, "2023-06-01": 0.4}
	if len(store.dividends["X"]) != 3 || store.dividends["X"]["2021-06-01"] != want["2021-06-01"] ||
		store.dividends["X"]["2022-06-01"] != want["2022-06-01"] || store.dividends["X"]["2023-06-01"] != want["2023-06-01"] {
		t.Fatalf("dividends %v, want %v (2020-01-02 no longer listed: deleted)", store.dividends["X"], want)
	}
}

// FMP lists a regular and a special dividend going ex on one day as two rows:
// the day stores their sum (Toyota on 2020-09-29: ¥100 and ¥5, 20 and 1 after
// its 5:1 split), also when the two are the same size.
func TestDividendArgsSumsADaysDividends(t *testing.T) {
	rows := []DividendRow{
		{Date: "2024-03-28", AdjDividend: 10, Dividend: 10, RecordDate: "2024-03-31", PaymentDate: "2024-06-28"},
		{Date: "2024-03-28", AdjDividend: 10, Dividend: 10, RecordDate: "2024-03-31", PaymentDate: "2024-06-28"},
		{Date: "2024-03-28", AdjDividend: 2, Dividend: 2},
		{Date: "2021-03-30", AdjDividend: 24, Dividend: 120, RecordDate: "2021-03-31"},
		{Date: "2020-09-29", AdjDividend: 1, Dividend: 5},
		{Date: "2020-09-29", AdjDividend: 20, Dividend: 100, RecordDate: "2020-09-30", PaymentDate: "2020-11-27"},
	}
	arg, summed := dividendArgs(rows, func(DividendRow) string { return "T" })
	if len(arg.Tickers) != 3 || summed != 2 {
		t.Fatalf("%d days, %d summed; want 3 days, 2 summed", len(arg.Tickers), summed)
	}
	type stored struct {
		amount, declared float64
		record, payment  string
	}
	want := map[string]stored{
		"2024-03-28": {22, 22, "2024-03-31", "2024-06-28"},
		"2021-03-30": {24, 120, "2021-03-31", ""},
		"2020-09-29": {21, 105, "2020-09-30", "2020-11-27"}, // the dates of the first row that has them
	}
	opt := func(d pgtype.Date) string {
		if !d.Valid {
			return ""
		}
		return day(d)
	}
	for i := range arg.Tickers {
		got := stored{arg.Amounts[i], arg.Declared[i], opt(arg.RecordDates[i]), opt(arg.PaymentDates[i])}
		if w := want[day(arg.ExDates[i])]; got != w {
			t.Fatalf("%s: %+v, want %+v", day(arg.ExDates[i]), got, w)
		}
	}
}

// countingFMP counts the calendar and per-ticker dividend requests.
type countingFMP struct {
	MockFMP
	calendarCalls, dividendCalls int
}

func (c *countingFMP) FetchDividendCalendar(ctx context.Context, from, to string) ([]DividendRow, error) {
	c.calendarCalls++
	return c.MockFMP.FetchDividendCalendar(ctx, from, to)
}

func (c *countingFMP) FetchDividends(ctx context.Context, t string) ([]DividendRow, error) {
	c.dividendCalls++
	return c.MockFMP.FetchDividends(ctx, t)
}

func TestDividendCalendarStoresListedTickersOnceADay(t *testing.T) {
	store := newFakeStore()
	store.list("A")
	fmp := &countingFMP{MockFMP: MockFMP{Calendar: []DividendRow{
		{Symbol: "A", Date: "2026-12-10", AdjDividend: 0.2, Dividend: 0.2},
		{Symbol: "NOT.LISTED", Date: "2026-12-10", AdjDividend: 0.4, Dividend: 0.4},
		{Symbol: "A", Date: "2027-01-12", AdjDividend: 0.2, Dividend: 0.2}, // declared, still to go ex
		{Symbol: "A", Date: "2026-01-12", AdjDividend: 0.2, Dividend: 0.2}, // outside the window
	}}}
	h := testCheck(store, fmp)
	ctx := context.Background()
	h.dividendCalendar(ctx)
	if fmp.calendarCalls != 1 || len(store.dividends) != 1 || len(store.dividends["A"]) != 2 {
		t.Fatalf("calls %d, dividends %v", fmp.calendarCalls, store.dividends)
	}
	h.dividendCalendar(ctx)
	if fmp.calendarCalls != 1 {
		t.Fatal("read again within a day")
	}
	later := h.now().Add(dividendCalendarEvery)
	h.now = func() time.Time { return later }
	h.dividendCalendar(ctx)
	if fmp.calendarCalls != 2 {
		t.Fatal("not read again after a day")
	}
}

func TestBackfillDeepensEveryTickerOnceThenTheCheckRuns(t *testing.T) {
	store := newFakeStore()
	fmp := &countingFMP{MockFMP: MockFMP{Daily: map[string][]DailyRow{}, Dividends: map[string][]DividendRow{}}}
	// A: stored from 2021-03-01, FMP has it from 2018. B: listed, nothing stored, FMP
	// has it. C: FMP has nothing.
	fmpA := bars("2018-01-01", "2026-12-16", func(string) float64 { return 20 })
	store.put("A", bars("2021-03-01", "2026-12-16", func(string) float64 { return 20 }))
	fmp.Daily["A"] = newestFirst(fmpA)
	fmp.Dividends["A"] = []DividendRow{{Date: "2019-03-01", AdjDividend: 0.5, Dividend: 0.5}, {Date: "2024-03-01", AdjDividend: 0.5, Dividend: 0.5}}
	fmp.Daily["B"] = newestFirst(bars("2026-01-05", "2026-12-16", func(string) float64 { return 3 }))
	for _, t := range []string{"C", "B", "A"} {
		store.list(t)
	}

	h := testCheck(store, fmp).WithBackfill(true)
	waits := 0
	h.wait = func(context.Context, time.Duration) bool { waits++; return waits < 2 } // the start delay, then stop
	h.Run(context.Background())

	var bf historyCheckState
	if err := json.Unmarshal(store.docs[backfillDoc], &bf); err != nil || bf.Last == nil || bf.Current != nil {
		t.Fatalf("the backfill should have finished: %v %+v", err, bf)
	}
	p := bf.Last
	addedA := len(fmpA) - len(bars("2021-03-01", "2026-12-16", func(string) float64 { return 20 }))
	addedB := len(fmp.Daily["B"])
	if p.Checked != 3 || p.Deepened != 2 || p.Empty != 1 || p.Failed != 0 || p.DaysAdded != addedA+addedB || p.Dividends != 2 {
		t.Fatalf("backfill counts %+v, want 3 checked, 2 deepened, 1 empty, %d days added, 2 dividends", *p, addedA+addedB)
	}
	if _, ok := store.daily["A"]["2018-01-02"]; !ok {
		t.Fatal("A's history before 2021 should be stored")
	}
	if _, ok := store.weekly["A"]["2018-01-05"]; !ok {
		t.Fatal("A's weeks before 2021 should be built")
	}
	if _, ok := store.monthly["A"]["2018-01-31"]; !ok {
		t.Fatal("A's months before 2021 should be built")
	}
	if _, ok := store.docs[historyCheckDoc]; !ok {
		t.Fatal("the check should run once the backfill has finished")
	}
	if fmp.calendarCalls != 1 {
		t.Fatalf("dividend calendar read %d times, want once", fmp.calendarCalls)
	}

	// Never again.
	calls := fmp.dividendCalls
	if !h.backfillDone(context.Background()) || fmp.dividendCalls != calls {
		t.Fatal("a finished backfill should not run again")
	}
}

// The dividend refresh reads every listed ticker's dividends once for its
// version, writes them over the stored ones, and the check runs after it.
func TestDividendRefreshReadsEveryTickerOnceThenTheCheckRuns(t *testing.T) {
	store := newFakeStore()
	// Stored as the backfill left it: one of A's two dividends that day.
	store.dividends["A"] = map[string]float64{"2020-09-29": 20, "2021-03-30": 24}
	fmp := &countingFMP{MockFMP: MockFMP{Daily: map[string][]DailyRow{}, Dividends: map[string][]DividendRow{
		"A": {
			{Date: "2021-03-30", AdjDividend: 24, Dividend: 120},
			{Date: "2020-09-29", AdjDividend: 1, Dividend: 5},
			{Date: "2020-09-29", AdjDividend: 20, Dividend: 100},
		},
	}}}
	for _, ticker := range []string{"B", "A"} { // B pays none
		store.list(ticker)
	}
	h := testCheck(store, fmp)
	waits := 0
	h.wait = func(context.Context, time.Duration) bool { waits++; return waits < 2 } // the start delay, then stop
	h.Run(context.Background())

	var st historyCheckState
	if err := json.Unmarshal(store.docs[dividendRefreshDoc], &st); err != nil || st.Last == nil || st.Current != nil {
		t.Fatalf("the refresh should have finished: %v %+v", err, st)
	}
	if p := st.Last; p.Version != dividendRefreshVersion || p.Checked != 2 || p.Dividends != 2 || p.Summed != 1 || p.Failed != 0 {
		t.Fatalf("counts %+v, want version %d, 2 checked, 2 dividends, 1 summed", *p, dividendRefreshVersion)
	}
	if got := store.dividends["A"]["2020-09-29"]; got != 21 {
		t.Fatalf("A's 2020-09-29 dividend %v, want 21 (20 + 1)", got)
	}
	if _, ok := store.docs[historyCheckDoc]; !ok {
		t.Fatal("the check should run once the refresh has finished")
	}

	// Never again for this version.
	calls := fmp.dividendCalls
	if !h.dividendsRefreshed(context.Background()) || fmp.dividendCalls != calls {
		t.Fatal("a finished refresh should not run again")
	}
	// A pass finished for an older version runs again.
	st.Last.Version = dividendRefreshVersion - 1
	store.docs[dividendRefreshDoc], _ = json.Marshal(st)
	if !h.dividendsRefreshed(context.Background()) || fmp.dividendCalls != calls+2 {
		t.Fatalf("an older version's pass should run again: %d requests, want %d", fmp.dividendCalls-calls, 2)
	}
}

func TestNoCheckWhileTheDividendRefreshIsUnfinished(t *testing.T) {
	store := newFakeStore()
	store.list("A")
	store.list("B")
	fmp := &countingFMP{MockFMP: MockFMP{Dividends: map[string][]DividendRow{}}}
	h := testCheck(store, fmp)
	// A pass under way for an older version starts again from the first ticker.
	old, _ := json.Marshal(historyCheckState{Current: &historyPass{Started: h.now(), After: "A", Checked: 1}})
	store.docs[dividendRefreshDoc] = old
	waits := 0
	h.wait = func(context.Context, time.Duration) bool { waits++; return waits < 2 }
	ctx, cancel := context.WithCancel(context.Background())
	cancel() // the worker stops during the refresh
	h.Run(ctx)
	if _, ok := store.docs[historyCheckDoc]; ok {
		t.Fatal("no check while the refresh is unfinished")
	}
	var st historyCheckState
	if err := json.Unmarshal(store.docs[dividendRefreshDoc], &st); err != nil || st.Current == nil || st.Current.Version != dividendRefreshVersion || st.Current.After != "" {
		t.Fatalf("a new pass should be saved under way, from the start: %v %+v", err, st.Current)
	}
	if !h.dividendsRefreshed(context.Background()) || fmp.dividendCalls != 2 {
		t.Fatalf("resumed: %d requests, want 2", fmp.dividendCalls)
	}
}

func TestNoCheckWhileTheBackfillIsUnfinished(t *testing.T) {
	store := newFakeStore()
	store.list("A")
	store.put("A", bars("2021-03-01", "2021-12-31", func(string) float64 { return 20 }))
	fmp := &MockFMP{Daily: map[string][]DailyRow{"A": bars("2021-03-01", "2021-12-31", func(string) float64 { return 20 })}}
	h := testCheck(store, fmp).WithBackfill(true)
	ctx, cancel := context.WithCancel(context.Background())
	cancel() // the worker stops during the backfill's pass
	if h.backfillDone(ctx) {
		t.Fatal("a stopped backfill isn't done")
	}
	var bf historyCheckState
	if err := json.Unmarshal(store.docs[backfillDoc], &bf); err != nil || bf.Current == nil || bf.Last != nil {
		t.Fatalf("the pass should be saved under way, to resume: %v %+v", err, bf)
	}
	if _, ok := store.docs[historyCheckDoc]; ok {
		t.Fatal("no check while the backfill is under way")
	}
}

func TestHistoryCheckDeepensAHistoryStoredShort(t *testing.T) {
	store := newFakeStore()
	// Stored from 2023 at FMP's level (the Price Database's manual update writes 750
	// bars); FMP has it from 2018.
	store.put("S", bars("2023-01-02", "2026-12-16", func(string) float64 { return 5 }))
	fmpS := bars("2018-01-01", "2026-12-16", func(string) float64 { return 5 })
	// Stored whole: FMP has nothing before it.
	store.put("W", bars("2018-01-01", "2026-12-16", func(string) float64 { return 5 }))
	fmp := &MockFMP{Daily: map[string][]DailyRow{"S": newestFirst(fmpS), "W": newestFirst(fmpS)}}
	store.list("S")
	store.list("W")
	stored := len(store.daily["S"])
	// Before the backfill is switched on: counted, not deepened.
	st := &historyCheckState{}
	testCheck(store, fmp).runPass(context.Background(), st, checkPass)
	if p := st.Last; p == nil || p.Checked != 2 || p.Agreed != 2 || p.Short != 1 || p.Deepened != 0 || len(store.daily["S"]) != stored {
		t.Fatalf("backfill off: counts %+v, S has %d days (was %d)", p, len(store.daily["S"]), stored)
	}
	h := testCheck(store, fmp).WithBackfill(true)
	st = &historyCheckState{}
	h.runPass(context.Background(), st, checkPass)
	p := st.Last
	if p == nil || p.Checked != 2 || p.Agreed != 1 || p.Short != 1 || p.Deepened != 1 || p.Rewritten != 0 || p.Failed != 0 {
		t.Fatalf("counts %+v, want S deepened and W agreed", p)
	}
	if len(store.daily["S"]) != len(fmpS) {
		t.Fatalf("S has %d days, want FMP's %d", len(store.daily["S"]), len(fmpS))
	}
}

func TestRunWaitsForAnUnfinishedBackfill(t *testing.T) {
	store := newFakeStore()
	store.list("A")
	store.put("A", bars("2021-03-01", "2021-12-31", func(string) float64 { return 20 }))
	fmp := &MockFMP{Daily: map[string][]DailyRow{"A": bars("2021-03-01", "2021-12-31", func(string) float64 { return 20 })}}
	h := testCheck(store, fmp).WithBackfill(true)
	waits := 0
	h.wait = func(context.Context, time.Duration) bool { waits++; return waits < 2 }
	ctx, cancel := context.WithCancel(context.Background())
	cancel() // the worker stops during the backfill
	h.Run(ctx)
	if _, ok := store.docs[backfillDoc]; !ok {
		t.Fatal("the backfill should have started")
	}
	if _, ok := store.docs[historyCheckDoc]; ok {
		t.Fatal("no check while the backfill is unfinished")
	}
}
