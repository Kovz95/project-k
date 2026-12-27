package price

// Reference series and listing currencies (reit-viz/docs/one-price-source-plan.md
// step 5 part 3).
//
// viz reads a few price series that aren't listings: US indices (^GSPC, ^VIX,
// ^TNX), the VXX note, bitcoin and ether, and the FX rates it converts a
// listing's turnover to dollars by. They were Yahoo's. The worker keeps them
// beside the listings' bars (daily, weekly and monthly), so viz's copy of the
// store (reit-viz/server/bars) holds them too. No alert job runs for them: this
// loop refreshes each group once a session, after its daily bar is final
// (calendar.LastFinalSession: the indices on NYSE's calendar, FX and crypto on
// the series in calendar/series.go), through the refresh the jobs use
// (Updater.UpdateTickers: a 15-bar tail, or the whole history since 2003 for a
// new series or one FMP has adjusted). A group whose session bar FMP hasn't
// published is asked again every cycle, for those series only, until
// referenceLateFor after the bar should have been final.
//
// The FX rates are each currency's market-convention quote against the dollar
// (fxPair: EURUSD, GBPUSD, AUDUSD, NZDUSD; USDJPY, USDARS and so on for the
// rest) for every currency the listings are quoted in, and the ones viz
// converted by before any listing's currency was known. FMP's other direction
// is rounded to six decimal places (IDRUSD 0.000054: 2 significant figures)
// and was wrong for a while (ARSUSD 0.0007 in June 2024, when USDARS was 905);
// viz inverts the stored quote for the other direction. The same
// loop reads the listings' currencies from FMP's company profiles once a week
// (stock_metadata.currency, migration 027), 200 a request. A rate FMP has no
// bars for is listed as missing in the loop's document; viz then asks Yahoo
// for it.
//
// Its own FMP client at one request a second. Progress and counts are the
// app_documents document reference_prices. REFERENCE_PRICES=0 turns it off.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"stockalert/calendar"
	db "stockalert/database/generated"
	"stockalert/discord"
)

const (
	referenceDoc        = "reference_prices"
	referenceEvery      = 15 * time.Minute
	referenceStartDelay = 3 * time.Minute
	// referenceLateFor is how long after a session's bar should be final the
	// loop keeps asking FMP for the series that lack it.
	referenceLateFor = 3 * time.Hour
	// referencePause is how long the loop leaves FMP alone after every series it
	// asked for failed (FMP refusing the account, or down).
	referencePause = time.Hour
	currencyEvery  = 7 * 24 * time.Hour
	profileBatch   = 200
)

// referenceFixed are the series that aren't FX rates, by calendar
// (calendar.ReferenceSeries, which price_service's hourly answers read too).
var referenceFixed = calendar.ReferenceSeries

// baseFXCurrencies are the rates kept before any listing's currency is known:
// the ones viz's ADV asked Yahoo for.
var baseFXCurrencies = []string{"AUD", "BRL", "CAD", "CHF", "CNY", "DKK", "EUR", "GBP", "HKD", "INR", "JPY", "KRW", "SEK", "TRY", "TWD"}

// currencyMajor is the currency a quote currency is a unit of: FMP writes
// London's pence "GBp", Johannesburg's cents "ZAc" and Tel Aviv's agorot "ILA".
// "" for one it can't read.
func currencyMajor(c string) string {
	c = strings.TrimSpace(c)
	switch c {
	case "GBp", "GBX", "GBx":
		return "GBP"
	case "ZAc", "ZAC":
		return "ZAR"
	case "ILA":
		return "ILS"
	case "USX": // US cents: grain, livestock and soft futures
		return "USD"
	}
	u := strings.ToUpper(c)
	if len(u) != 3 {
		return ""
	}
	for _, r := range u {
		if r < 'A' || r > 'Z' {
			return ""
		}
	}
	return u
}

// referenceGroups are the series to keep, by calendar, for the listings'
// quote currencies; each list sorted.
// usdQuoted are the currencies the market quotes as dollars per unit (EURUSD);
// every other is quoted as units per dollar (USDJPY).
var usdQuoted = map[string]bool{"EUR": true, "GBP": true, "AUD": true, "NZD": true}

// fxPair is FMP's symbol for a currency's market-convention quote against the
// dollar: GBP → GBPUSD, JPY → USDJPY.
func fxPair(major string) string {
	if usdQuoted[major] {
		return major + "USD"
	}
	return "USD" + major
}

func referenceGroups(currencies []string) map[string][]string {
	majors := map[string]bool{}
	for _, c := range baseFXCurrencies {
		majors[c] = true
	}
	for _, c := range currencies {
		if m := currencyMajor(c); m != "" {
			majors[m] = true
		}
	}
	delete(majors, "USD")
	fx := make([]string, 0, len(majors))
	for m := range majors {
		fx = append(fx, fxPair(m))
	}
	sort.Strings(fx)
	out := map[string][]string{calendar.ExchangeFX: fx}
	for ex, syms := range referenceFixed {
		s := append([]string(nil), syms...)
		sort.Strings(s)
		out[ex] = s
	}
	return out
}

// referenceStore is what the loop reads and writes (*db.Queries; a fake in tests).
type referenceStore interface {
	ListListingCurrencies(ctx context.Context) ([]db.ListListingCurrenciesRow, error)
	SetListingCurrencies(ctx context.Context, arg db.SetListingCurrenciesParams) (int64, error)
	GetAppDocument(ctx context.Context, documentKey string) (db.AppDocument, error)
	UpsertAppDocument(ctx context.Context, arg db.UpsertAppDocumentParams) error
}

// profileFetcher reads quote currencies from FMP's company profiles (*FMPClient).
type profileFetcher interface {
	FetchProfileCurrencies(ctx context.Context, symbols []string) (map[string]string, error)
}

// referenceUpdater refreshes bars as the jobs do (*Updater).
type referenceUpdater interface {
	UpdateTickers(ctx context.Context, exchange, timeframe string, tickers []string) (*discord.PriceStats, error)
	NewestDaily(ctx context.Context, tickers []string) (map[string]string, error)
}

// referenceState is the document reference_prices.
type referenceState struct {
	Groups     map[string]*referenceGroup `json:"groups,omitempty"` // by calendar
	Currencies *currencyPass              `json:"currencies,omitempty"`
}

// referenceGroup is one calendar's series and its last refresh.
type referenceGroup struct {
	Session string    `json:"session"` // the session refreshed for ("2006-01-02")
	At      time.Time `json:"at"`
	Symbols []string  `json:"symbols"`
	Updated int       `json:"updated"`
	Failed  int       `json:"failed"`
	// Missing: no bars stored at all (FMP has none). Behind: stored, without the
	// session's bar. Done: nothing behind, or referenceLateFor has passed.
	Missing []string `json:"missing,omitempty"`
	Behind  []string `json:"behind,omitempty"`
	Done    bool     `json:"done"`
}

// currencyPass counts the last reading of the listings' quote currencies.
type currencyPass struct {
	At       time.Time      `json:"at"`
	Listings int            `json:"listings"`
	Found    int            `json:"found"`   // listings FMP gave a currency for
	Changed  int            `json:"changed"` // rows written
	Failed   int            `json:"failed"`  // requests that failed
	Counts   map[string]int `json:"counts"`  // listings by currency, as FMP writes it
}

// ReferencePrices is the loop.
type ReferencePrices struct {
	store       referenceStore
	fmp         profileFetcher
	upd         referenceUpdater
	logger      *slog.Logger
	now         func() time.Time
	pausedUntil time.Time
}

// NewReferencePrices makes the loop; upd should have an FMP client of its own.
func NewReferencePrices(store referenceStore, fmp profileFetcher, upd referenceUpdater, logger *slog.Logger) *ReferencePrices {
	if logger == nil {
		logger = slog.Default()
	}
	return &ReferencePrices{store: store, fmp: fmp, upd: upd, logger: logger, now: time.Now}
}

// Run refreshes until ctx ends.
func (r *ReferencePrices) Run(ctx context.Context) {
	wait := func(d time.Duration) bool {
		t := time.NewTimer(d)
		defer t.Stop()
		select {
		case <-ctx.Done():
			return false
		case <-t.C:
			return true
		}
	}
	if !wait(referenceStartDelay) {
		return
	}
	for {
		r.cycle(ctx)
		if !wait(referenceEvery) {
			return
		}
	}
}

func (r *ReferencePrices) load(ctx context.Context) (*referenceState, error) {
	st := &referenceState{}
	doc, err := r.store.GetAppDocument(ctx, referenceDoc)
	if errors.Is(err, pgx.ErrNoRows) {
		return st, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(doc.Payload, st); err != nil {
		return nil, err
	}
	return st, nil
}

func (r *ReferencePrices) save(st *referenceState) {
	payload, err := json.Marshal(st)
	if err != nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := r.store.UpsertAppDocument(ctx, db.UpsertAppDocumentParams{DocumentKey: referenceDoc, Payload: payload}); err != nil {
		r.logger.Warn("reference prices: saving the document failed", "error", err)
	}
}

// cycle reads the listings' currencies when due, then refreshes each group
// whose session has moved on, or whose list changed, or that is still behind.
func (r *ReferencePrices) cycle(ctx context.Context) {
	now := r.now()
	if now.Before(r.pausedUntil) {
		return
	}
	st, err := r.load(ctx)
	if err != nil {
		r.logger.Warn("reference prices: reading the document failed", "error", err)
		return
	}
	if st.Groups == nil {
		st.Groups = map[string]*referenceGroup{}
	}
	if st.Currencies == nil || now.Sub(st.Currencies.At) >= currencyEvery {
		cp, err := r.readCurrencies(ctx)
		if err != nil {
			r.logger.Warn("listing currencies: reading FMP's profiles failed", "error", err)
			if errors.Is(err, ErrFMPRefused) {
				r.pausedUntil = now.Add(referencePause)
				return
			}
		} else {
			st.Currencies = cp
			r.save(st)
			r.logger.Info("listing currencies", "listings", cp.Listings, "found", cp.Found, "changed", cp.Changed, "failed", cp.Failed)
		}
	}
	rows, err := r.store.ListListingCurrencies(ctx)
	if err != nil {
		r.logger.Warn("reference prices: listing currencies failed", "error", err)
		return
	}
	currencies := make([]string, 0, len(rows))
	for _, row := range rows {
		if row.Currency.Valid {
			currencies = append(currencies, row.Currency.String)
		}
	}
	groups := referenceGroups(currencies)
	exchanges := make([]string, 0, len(groups))
	for ex := range groups {
		exchanges = append(exchanges, ex)
	}
	sort.Strings(exchanges)
	for _, ex := range exchanges {
		if ctx.Err() != nil {
			return
		}
		syms := groups[ex]
		last, ok := calendar.LastFinalSession(ex, now)
		if !ok {
			continue
		}
		session := last.Format("2006-01-02")
		g := st.Groups[ex]
		ask := syms
		switch {
		case g == nil || g.Session < session || !sameStrings(g.Symbols, syms):
		case g.Done:
			continue
		default:
			ask = g.Behind // the same session: only what FMP hadn't published
		}
		next, allFailed := refreshGroup(ctx, r.upd, r.logger, "reference prices", ex, syms, ask, last, now)
		st.Groups[ex] = next
		r.save(st)
		if allFailed {
			r.pausedUntil = now.Add(referencePause)
			return
		}
	}
}

// refreshGroup asks FMP for ask (of the group's syms) and judges the whole
// group against session. The reference loop and the kept series' (kept.go) both
// refresh this way; label names the loop in the log.
func refreshGroup(ctx context.Context, upd referenceUpdater, logger *slog.Logger, label, ex string, syms, ask []string, session, now time.Time) (*referenceGroup, bool) {
	g := &referenceGroup{Session: session.Format("2006-01-02"), At: now.UTC(), Symbols: syms}
	if len(ask) > 0 {
		w, err := upd.UpdateTickers(ctx, ex, "weekly", ask)
		if err == nil && w != nil {
			g.Updated, g.Failed = w.Updated, w.Failed
		}
		if m, err := upd.UpdateTickers(ctx, ex, "monthly", ask); err == nil && m != nil && m.Failed > g.Failed {
			g.Failed = m.Failed
		}
	}
	newest, err := upd.NewestDaily(ctx, syms)
	if err != nil {
		logger.Warn(label+": reading the newest bars failed", "calendar", ex, "error", err)
		newest = map[string]string{}
	}
	for _, s := range syms {
		switch d, ok := newest[s]; {
		case !ok:
			g.Missing = append(g.Missing, s)
		case d < g.Session:
			g.Behind = append(g.Behind, s)
		}
	}
	finalAt, _ := calendar.DailyBarFinalAt(ex, session)
	g.Done = len(g.Behind) == 0 || !now.Before(finalAt.Add(referenceLateFor))
	logger.Info(label, "calendar", ex, "session", g.Session, "asked", len(ask), "updated", g.Updated,
		"failed", g.Failed, "missing", len(g.Missing), "behind", len(g.Behind), "done", g.Done)
	return g, len(ask) > 0 && g.Failed >= len(ask)
}

// readCurrencies reads every listing's quote currency from FMP's profiles and
// stores the ones that changed.
func (r *ReferencePrices) readCurrencies(ctx context.Context) (*currencyPass, error) {
	rows, err := r.store.ListListingCurrencies(ctx)
	if err != nil {
		return nil, err
	}
	cp := &currencyPass{At: r.now().UTC(), Listings: len(rows), Counts: map[string]int{}}
	var symbols, currencies []string
	for i := 0; i < len(rows); i += profileBatch {
		j := min(i+profileBatch, len(rows))
		batch := make([]string, 0, j-i)
		for _, row := range rows[i:j] {
			batch = append(batch, row.Symbol)
		}
		got, err := r.fmp.FetchProfileCurrencies(ctx, batch)
		if err != nil {
			if errors.Is(err, ErrFMPRefused) || ctx.Err() != nil {
				return nil, err
			}
			cp.Failed++
			continue
		}
		for _, s := range batch {
			if c := strings.TrimSpace(got[s]); c != "" {
				symbols = append(symbols, s)
				currencies = append(currencies, c)
				cp.Counts[c]++
			}
		}
	}
	cp.Found = len(symbols)
	if len(symbols) > 0 {
		n, err := r.store.SetListingCurrencies(ctx, db.SetListingCurrenciesParams{Symbols: symbols, Currencies: currencies})
		if err != nil {
			return nil, err
		}
		cp.Changed = int(n)
	}
	return cp, nil
}

func sameStrings(a, b []string) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

// NewestDaily returns the newest stored daily date ("2006-01-02") of each of
// tickers that has any.
func (u *Updater) NewestDaily(ctx context.Context, tickers []string) (map[string]string, error) {
	return u.newestStored(ctx, tickers)
}

// FetchProfileCurrencies returns each symbol's quote currency from FMP's
// company profiles (up to 200 symbols a request); a symbol FMP has no profile
// for is left out.
func (c *FMPClient) FetchProfileCurrencies(ctx context.Context, symbols []string) (map[string]string, error) {
	out := map[string]string{}
	if len(symbols) == 0 {
		return out, nil
	}
	parts := make([]string, len(symbols))
	for i, s := range symbols {
		parts[i] = url.PathEscape(s)
	}
	var raw json.RawMessage
	if err := c.getJSON(ctx, "/profile/"+strings.Join(parts, ","), url.Values{}, &raw); err != nil {
		return nil, err
	}
	return profileCurrencies(raw)
}

// profileCurrencies reads FMP's profile answer: a list of profiles, or an
// object naming why the account was refused.
func profileCurrencies(raw json.RawMessage) (map[string]string, error) {
	out := map[string]string{}
	var refused struct {
		ErrorMessage string `json:"Error Message"`
	}
	if t := strings.TrimSpace(string(raw)); strings.HasPrefix(t, "{") {
		if err := json.Unmarshal(raw, &refused); err == nil && refused.ErrorMessage != "" {
			return nil, fmt.Errorf("%w: %s", ErrFMPRefused, refused.ErrorMessage)
		}
		return nil, fmt.Errorf("FMP profiles: unexpected answer")
	}
	var list []struct {
		Symbol   string `json:"symbol"`
		Currency string `json:"currency"`
	}
	if err := json.Unmarshal(raw, &list); err != nil {
		return nil, err
	}
	for _, p := range list {
		if p.Symbol != "" && p.Currency != "" {
			out[p.Symbol] = p.Currency
		}
	}
	return out, nil
}
