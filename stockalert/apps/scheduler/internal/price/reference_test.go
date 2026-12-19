package price

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"stockalert/calendar"
	db "stockalert/database/generated"
	"stockalert/discord"
)

func TestCurrencyMajor(t *testing.T) {
	for in, want := range map[string]string{
		"USD": "USD", "JPY": "JPY", "GBp": "GBP", "GBX": "GBP", "ZAc": "ZAR", "ILA": "ILS",
		"eur": "EUR", " CHF ": "CHF", "": "", "US$": "", "EURO": "",
	} {
		if got := currencyMajor(in); got != want {
			t.Errorf("currencyMajor(%q) = %q, want %q", in, got, want)
		}
	}
}

// Every listing currency gets its dollar rate, besides the ones viz used, and
// never USDUSD; each calendar's list is sorted.
func TestReferenceGroups(t *testing.T) {
	g := referenceGroups([]string{"GBp", "NOK", "USD", "ZAc", "ILA", "bad1"})
	fx := strings.Join(g[calendar.ExchangeFX], " ")
	// Each currency's market-convention quote: FMP's other direction is
	// rounded to six decimals (IDRUSD 0.000054).
	for _, s := range []string{"GBPUSD", "USDNOK", "USDZAR", "USDILS", "EURUSD", "USDTWD", "AUDUSD", "USDJPY"} {
		if !strings.Contains(fx, s) {
			t.Errorf("FX lacks %s: %s", s, fx)
		}
	}
	for _, s := range []string{"USDUSD", "BAD", "JPYUSD", "ZARUSD", "USDGBP", "USDEUR"} {
		if strings.Contains(fx, s) {
			t.Errorf("FX has %s: %s", s, fx)
		}
	}
	if got := strings.Join(g[calendar.ExchangeNYSE], " "); got != "VXX ^GSPC ^TNX ^VIX" {
		t.Errorf("NYSE: %s", got)
	}
	if got := strings.Join(g[calendar.ExchangeCrypto], " "); got != "BTCUSD ETHUSD" {
		t.Errorf("CRYPTO: %s", got)
	}
	if n := len(referenceGroups(nil)[calendar.ExchangeFX]); n != len(baseFXCurrencies) {
		t.Errorf("before any currency is known: %d FX rates, want %d", n, len(baseFXCurrencies))
	}
}

func TestProfileCurrencies(t *testing.T) {
	got, err := profileCurrencies(json.RawMessage(`[{"symbol":"VOD.L","currency":"GBp"},{"symbol":"7203.T","currency":"JPY"},{"symbol":"X","currency":""}]`))
	if err != nil || got["VOD.L"] != "GBp" || got["7203.T"] != "JPY" || len(got) != 2 {
		t.Fatalf("profiles: %v %v", got, err)
	}
	if _, err := profileCurrencies(json.RawMessage(`{"Error Message":"Limit Reach"}`)); !errors.Is(err, ErrFMPRefused) {
		t.Errorf("a refusal: %v, want ErrFMPRefused", err)
	}
	if got, err := profileCurrencies(json.RawMessage(`[]`)); err != nil || len(got) != 0 {
		t.Errorf("no profiles: %v %v", got, err)
	}
}

type refFakeStore struct {
	listings map[string]string // symbol -> currency ("" = NULL)
	doc      []byte
	sets     int
}

func (s *refFakeStore) ListListingCurrencies(context.Context) ([]db.ListListingCurrenciesRow, error) {
	var out []db.ListListingCurrenciesRow
	syms := make([]string, 0, len(s.listings))
	for sym := range s.listings {
		syms = append(syms, sym)
	}
	sort.Strings(syms)
	for _, sym := range syms {
		c := s.listings[sym]
		out = append(out, db.ListListingCurrenciesRow{Symbol: sym, Currency: pgtype.Text{String: c, Valid: c != ""}})
	}
	return out, nil
}

func (s *refFakeStore) SetListingCurrencies(_ context.Context, arg db.SetListingCurrenciesParams) (int64, error) {
	s.sets++
	n := int64(0)
	for i, sym := range arg.Symbols {
		if s.listings[sym] != arg.Currencies[i] {
			s.listings[sym] = arg.Currencies[i]
			n++
		}
	}
	return n, nil
}

func (s *refFakeStore) GetAppDocument(_ context.Context, key string) (db.AppDocument, error) {
	if key != referenceDoc || s.doc == nil {
		return db.AppDocument{}, pgx.ErrNoRows
	}
	return db.AppDocument{DocumentKey: key, Payload: s.doc}, nil
}

func (s *refFakeStore) UpsertAppDocument(_ context.Context, arg db.UpsertAppDocumentParams) error {
	s.doc = arg.Payload
	return nil
}

func (s *refFakeStore) state(t *testing.T) referenceState {
	t.Helper()
	var st referenceState
	if err := json.Unmarshal(s.doc, &st); err != nil {
		t.Fatal(err)
	}
	return st
}

type refFakeProfiles struct {
	currency map[string]string
	batches  []int
	refuse   bool
}

func (p *refFakeProfiles) FetchProfileCurrencies(_ context.Context, symbols []string) (map[string]string, error) {
	if p.refuse {
		return nil, fmt.Errorf("%w: limit", ErrFMPRefused)
	}
	p.batches = append(p.batches, len(symbols))
	out := map[string]string{}
	for _, s := range symbols {
		if c, ok := p.currency[s]; ok {
			out[s] = c
		}
	}
	return out, nil
}

// refFakeUpdater stores a session's bar for each ticker it is asked for, except
// the ones FMP hasn't published (late) or fails on (fail).
type refFakeUpdater struct {
	newest map[string]string
	bar    string // the date a refresh stores
	late   map[string]bool
	fail   bool
	asked  []string // "exchange timeframe ticker,ticker"
}

func (u *refFakeUpdater) UpdateTickers(_ context.Context, ex, tf string, tickers []string) (*discord.PriceStats, error) {
	u.asked = append(u.asked, ex+" "+tf+" "+strings.Join(tickers, ","))
	st := &discord.PriceStats{Total: len(tickers)}
	for _, tk := range tickers {
		if u.fail {
			st.Failed++
			continue
		}
		if !u.late[tk] {
			u.newest[tk] = u.bar
		}
		st.Updated++
	}
	return st, nil
}

func (u *refFakeUpdater) NewestDaily(_ context.Context, tickers []string) (map[string]string, error) {
	out := map[string]string{}
	for _, tk := range tickers {
		if d, ok := u.newest[tk]; ok {
			out[tk] = d
		}
	}
	return out, nil
}

func refLoop(store *refFakeStore, prof *refFakeProfiles, upd *refFakeUpdater, now *time.Time) *ReferencePrices {
	r := NewReferencePrices(store, prof, upd, slog.New(slog.NewTextHandler(io.Discard, nil)))
	r.now = func() time.Time { return *now }
	return r
}

func nyTime(t *testing.T, s string) time.Time {
	t.Helper()
	loc, err := time.LoadLocation("America/New_York")
	if err != nil {
		t.Fatal(err)
	}
	v, err := time.ParseInLocation("2006-01-02 15:04", s, loc)
	if err != nil {
		t.Fatal(err)
	}
	return v
}

// The first cycle reads the currencies (200 a request) and refreshes every
// group for its last final session; the next finds nothing to do.
func TestReferenceCycleOncePerSession(t *testing.T) {
	listings := map[string]string{}
	prof := &refFakeProfiles{currency: map[string]string{}}
	for i := 0; i < 450; i++ {
		s := fmt.Sprintf("L%03d", i)
		listings[s] = ""
		if i%3 == 0 {
			prof.currency[s] = "NOK"
		}
	}
	store := &refFakeStore{listings: listings}
	upd := &refFakeUpdater{newest: map[string]string{}, bar: "2026-12-21"}
	now := nyTime(t, "2026-12-21 18:00") // Monday: NYSE's and FX's bars final, crypto's last is Sunday's
	r := refLoop(store, prof, upd, &now)
	r.cycle(context.Background())

	if fmt.Sprint(prof.batches) != "[200 200 50]" {
		t.Errorf("profile requests: %v", prof.batches)
	}
	st := store.state(t)
	if st.Currencies == nil || st.Currencies.Listings != 450 || st.Currencies.Found != 150 || st.Currencies.Changed != 150 || st.Currencies.Counts["NOK"] != 150 {
		t.Fatalf("currency pass: %+v", st.Currencies)
	}
	fx := st.Groups[calendar.ExchangeFX]
	if fx == nil || fx.Session != "2026-12-21" || !strings.Contains(strings.Join(fx.Symbols, " "), "USDNOK") || !fx.Done {
		t.Fatalf("FX group: %+v", fx)
	}
	if c := st.Groups[calendar.ExchangeCrypto]; c == nil || c.Session != "2026-12-20" {
		t.Fatalf("crypto group: %+v", c)
	}
	// Crypto's refresh stored 12-21's bar (the fake's), so it isn't behind 12-20.
	if n := len(upd.asked); n != 6 {
		t.Errorf("asked %d times, want weekly and monthly for each of 3 calendars: %v", n, upd.asked)
	}

	upd.asked = nil
	now = now.Add(15 * time.Minute)
	r.cycle(context.Background())
	if len(upd.asked) != 0 || len(prof.batches) != 3 {
		t.Errorf("a second cycle in the same session asked %v, profiles %v", upd.asked, prof.batches)
	}

	// The next session: asked again, currencies not (a week hasn't passed).
	now = nyTime(t, "2026-12-22 18:00")
	upd.bar = "2026-12-22"
	r.cycle(context.Background())
	if len(upd.asked) != 6 || len(prof.batches) != 3 {
		t.Errorf("the next session asked %v, profiles %v", upd.asked, prof.batches)
	}
}

// A series FMP hasn't published the session's bar for is asked again alone,
// each cycle, until referenceLateFor after the bar was due. One it has never
// had bars for is missing, and waits for the next session.
func TestReferenceBehindAskedAgainUntilLate(t *testing.T) {
	store := &refFakeStore{listings: map[string]string{}}
	prof := &refFakeProfiles{}
	upd := &refFakeUpdater{newest: map[string]string{"EURUSD": "2026-12-18"}, bar: "2026-12-21", late: map[string]bool{"EURUSD": true, "USDTWD": true}}
	now := nyTime(t, "2026-12-21 17:45")
	r := refLoop(store, prof, upd, &now)
	r.cycle(context.Background())
	fx := store.state(t).Groups[calendar.ExchangeFX]
	if fx.Done || strings.Join(fx.Behind, ",") != "EURUSD" || strings.Join(fx.Missing, ",") != "USDTWD" {
		t.Fatalf("behind and missing: %+v", fx)
	}

	upd.asked = nil
	now = now.Add(15 * time.Minute)
	r.cycle(context.Background())
	fx = store.state(t).Groups[calendar.ExchangeFX]
	if fx.Done || strings.Join(fx.Behind, ",") != "EURUSD" {
		t.Fatalf("still behind: %+v", fx)
	}
	if strings.Join(upd.asked, "|") != "FX weekly EURUSD|FX monthly EURUSD" {
		t.Errorf("asked %v, want EURUSD only", upd.asked)
	}

	upd.asked = nil
	now = nyTime(t, "2026-12-21 20:41") // the bar was due at 17:40; three hours later
	r.cycle(context.Background())
	fx = store.state(t).Groups[calendar.ExchangeFX]
	if !fx.Done || strings.Join(fx.Behind, ",") != "EURUSD" {
		t.Fatalf("given up on: %+v", fx)
	}
	upd.asked = nil
	now = now.Add(15 * time.Minute)
	r.cycle(context.Background())
	if len(upd.asked) != 0 {
		t.Errorf("asked again after giving up: %v", upd.asked)
	}
}

// A currency new to the listings changes FX's list: the group runs again in the
// same session.
func TestReferenceNewCurrencyRunsTheGroupAgain(t *testing.T) {
	store := &refFakeStore{listings: map[string]string{"A": "USD"}}
	prof := &refFakeProfiles{currency: map[string]string{"A": "USD"}}
	upd := &refFakeUpdater{newest: map[string]string{}, bar: "2026-12-21"}
	now := nyTime(t, "2026-12-21 18:00")
	r := refLoop(store, prof, upd, &now)
	r.cycle(context.Background())
	store.listings["B"] = "PLN"
	upd.asked = nil
	now = now.Add(15 * time.Minute)
	r.cycle(context.Background())
	if len(upd.asked) != 2 || !strings.HasPrefix(upd.asked[0], "FX weekly") || !strings.Contains(upd.asked[0], "USDPLN") {
		t.Errorf("asked %v, want FX again with USDPLN", upd.asked)
	}
}

// Every series failing (FMP refusing, or down) leaves FMP alone for an hour;
// so does a refused profile request.
func TestReferencePausesWhenEverythingFails(t *testing.T) {
	store := &refFakeStore{listings: map[string]string{}}
	upd := &refFakeUpdater{newest: map[string]string{}, bar: "2026-12-21", fail: true}
	now := nyTime(t, "2026-12-21 18:00")
	r := refLoop(store, &refFakeProfiles{}, upd, &now)
	r.cycle(context.Background())
	if n := len(upd.asked); n != 2 {
		t.Fatalf("asked %d times before pausing, want one calendar's weekly and monthly: %v", n, upd.asked)
	}
	upd.asked = nil
	now = now.Add(30 * time.Minute)
	r.cycle(context.Background())
	if len(upd.asked) != 0 {
		t.Errorf("asked during the pause: %v", upd.asked)
	}
	now = now.Add(31 * time.Minute)
	upd.fail = false
	r.cycle(context.Background())
	if len(upd.asked) == 0 {
		t.Error("not asked after the pause")
	}

	refused := &refFakeProfiles{refuse: true}
	store2 := &refFakeStore{listings: map[string]string{"A": ""}}
	upd2 := &refFakeUpdater{newest: map[string]string{}, bar: "2026-12-21"}
	r2 := refLoop(store2, refused, upd2, &now)
	r2.cycle(context.Background())
	if len(upd2.asked) != 0 || store2.sets != 0 {
		t.Errorf("a refused profile request went on: asked %v, sets %d", upd2.asked, store2.sets)
	}
}
