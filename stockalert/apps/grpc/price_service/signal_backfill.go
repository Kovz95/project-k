package main

// Names the triggers from before migration 023, when the trigger log only said
// "conditions met". Runs once, when the service starts; what it can't name it
// leaves alone. Three sources, best first:
//
//   1. the Inbox, which has kept each condition's answer since December 2026;
//   2. the stored prices, for an alert that still exists: the same conditions on
//      the bars it saw;
//   3. the June 2026 snapshot, which says what the alerts deleted since were
//      watching for (archive/alerts_2026_06.bin).

import (
	"context"
	_ "embed"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strings"
	"time"

	alertpkg "stockalert/alert"
	db "stockalert/database/generated"
	"stockalert/indicator"
)

const (
	// signalBackfillDoc in app_documents marks the job done, with its counts.
	signalBackfillDoc = "signal_fires_backfill"
	// An hourly run looks at candles that opened at least this long before it: the
	// session's last one is half an hour long and runs ten minutes after it ends.
	backfillCandleAge = 35 * time.Minute
)

// archivedAlerts: the first 8 bytes of every alert id in the June 2026 snapshot,
// sorted, in four equal blocks in archiveOrder.
//
//go:embed archive/alerts_2026_06.bin
var archivedAlerts []byte

const (
	archivedNewLine = "auto_trendline_new(length=10)[-1] == 1"
	archivedCross   = "auto_trendline_cross_any(length=10)[-1] == 1"
)

var archiveOrder = []signalKey{{"daily", archivedNewLine}, {"daily", archivedCross}, {"weekly", archivedNewLine}, {"weekly", archivedCross}}

// archivedSignal is what a deleted alert was watching for.
func archivedSignal(alertID string) (signalKey, bool) {
	raw, err := hex.DecodeString(strings.ReplaceAll(alertID, "-", ""))
	if err != nil || len(raw) < 8 {
		return signalKey{}, false
	}
	want := binary.BigEndian.Uint64(raw)
	block := len(archivedAlerts) / len(archiveOrder)
	for i, key := range archiveOrder {
		part := archivedAlerts[i*block : (i+1)*block]
		n := len(part) / 8
		at := func(k int) uint64 { return binary.BigEndian.Uint64(part[k*8:]) }
		if k := sort.Search(n, func(k int) bool { return at(k) >= want }); k < n && at(k) == want {
			return key, true
		}
	}
	return signalKey{}, false
}

type backfillCounts struct {
	Triggers int    `json:"triggers"`
	Inbox    int    `json:"inbox"`
	Prices   int    `json:"prices"`
	Archive  int    `json:"archive"`
	Unnamed  int    `json:"unnamed"`
	At       string `json:"at"`
}

func (s *Server) backfillSignals(ctx context.Context) error {
	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return err
	}
	defer conn.Release()
	var done bool
	if err := conn.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM app_documents WHERE document_key = $1)`, signalBackfillDoc).Scan(&done); err != nil || done {
		return err
	}
	q := db.New(conn)
	triggers, err := q.ListUnsignedTriggers(ctx)
	if err != nil {
		return err
	}
	alerts, err := q.ListAlerts(ctx)
	if err != nil {
		return err
	}
	meta, err := q.ListFullStockMetadata(ctx)
	if err != nil {
		return err
	}
	inbox, err := s.inboxAnswers(ctx)
	if err != nil {
		return err
	}
	book := newSignalBook(meta)
	byID := make(map[string]*db.Alert, len(alerts))
	for i := range alerts {
		byID[alertpkg.AlertID(&alerts[i])] = &alerts[i]
	}

	counts := backfillCounts{Triggers: len(triggers)}
	var stored, archived []alertpkg.SignalFire
	eval := alertpkg.NewEvaluator(indicator.NewDefaultRegistry())
	all := context.WithValue(ctx, scanSinceKey{}, time.Date(1990, 1, 1, 0, 0, 0, 0, time.UTC))
	series := map[string]*indicator.OHLCV{}
	load := func(a *db.Alert, tf string) *indicator.OHLCV {
		t1, t2 := alertpkg.SignalTickers(a)
		key := t1 + "|" + t2 + "|" + tf
		if d, ok := series[key]; ok {
			return d
		}
		var d *indicator.OHLCV
		if t2 != "" {
			d = s.loadRatioOHLCVForKey(all, q, t1, t2, tf)
		} else {
			d = s.loadOHLCVForKey(all, q, t1, tf)
		}
		series[key] = d
		return d
	}
	closes := map[string][]dayClose{}
	var crossed []string
	for _, t := range triggers {
		if key, ok := archivedSignal(t.AlertID); ok && byID[t.AlertID] == nil && key.condition == archivedCross {
			crossed = append(crossed, t.Ticker)
		}
	}
	if len(crossed) > 0 {
		if closes, err = s.loadDayCloses(ctx, crossed); err != nil {
			return err
		}
	}

	for _, t := range triggers {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		at := t.Timestamp.Time.UTC()
		a := byID[t.AlertID]
		if a == nil {
			key, ok := archivedSignal(t.AlertID)
			if !ok {
				counts.Unnamed++
				continue
			}
			condition := key.condition
			if condition == archivedCross {
				condition = crossSide(closes[t.Ticker], civilDay(at), key.timeframe)
			}
			archived = append(archived, alertpkg.SignalFire{FiredAt: at, AlertID: t.AlertID, Ticker: t.Ticker, Timeframe: key.timeframe, Condition: condition, Reading: math.NaN()})
			counts.Archive++
			continue
		}
		day := civilDay(at.In(book.location(t.Ticker)))
		view := backfillView(a, t.EvaluationType, at, day, func(tf string) *indicator.OHLCV { return load(a, tf) })
		fires := eval.FiredSignals(a, view, t.EvaluationType)
		if told := inboxFires(a, t.EvaluationType, inbox[t.AlertID], at, fires); len(told) > 0 {
			fires = told
			counts.Inbox++
		} else if len(fires) > 0 {
			counts.Prices++
		} else {
			counts.Unnamed++
		}
		for i := range fires {
			fires[i].FiredAt = at
		}
		stored = append(stored, fires...)
	}
	if _, err := alertpkg.InsertSignalFires(ctx, q, stored, "stored"); err != nil {
		return err
	}
	if _, err := alertpkg.InsertSignalFires(ctx, q, archived, "archive"); err != nil {
		return err
	}
	counts.At = time.Now().UTC().Format(time.RFC3339)
	payload, _ := json.Marshal(counts)
	if _, err := conn.Exec(ctx, `INSERT INTO app_documents (document_key, payload) VALUES ($1, $2::jsonb) ON CONFLICT (document_key) DO NOTHING`, signalBackfillDoc, string(payload)); err != nil {
		return err
	}
	s.logger.Info("signals: named old triggers", "triggers", counts.Triggers, "inbox", counts.Inbox, "prices", counts.Prices, "archive", counts.Archive, "unnamed", counts.Unnamed)
	return nil
}

// backfillView is every series an alert reads as it stood when it fired.
func backfillView(a *db.Alert, runTF string, at time.Time, day int32, load func(tf string) *indicator.OHLCV) map[string]*indicator.OHLCV {
	tfs := append([]string{runTF}, alertpkg.ReferencedTimeframes(a.Conditions, runTF)...)
	if params, err := alertpkg.ParseMixedTimeframeParams(a.MixedTimeframeParams); err == nil && params != nil {
		for _, g := range params.TimeframeGroups {
			tf := alertpkg.NormalizeTimeframe(g.Timeframe)
			tfs = append(append(tfs, tf), alertpkg.ReferencedTimeframesFromStrings(g.Conditions, tf)...)
		}
	}
	view := map[string]*indicator.OHLCV{}
	for _, tf := range tfs {
		if _, ok := view[tf]; ok {
			continue
		}
		d := load(tf)
		if d == nil {
			continue
		}
		n := sort.Search(len(d.Dates), func(i int) bool {
			bar, err := barTime(d.Dates[i])
			if err != nil {
				return false
			}
			if tf == "hourly" {
				return bar.After(at.Add(-backfillCandleAge))
			}
			return civilDay(bar) > day
		})
		if n > 0 {
			view[tf] = d.Slice(n)
		}
	}
	return view
}

// inboxAnswer is one alert as the Inbox stored it.
type inboxAnswer struct {
	at         time.Time
	conditions []inboxCondition
}

type inboxCondition struct {
	Text     string `json:"text"`
	Met      bool   `json:"met"`
	Readings []struct {
		Left        *float64 `json:"left"`
		LeftLiteral bool     `json:"left_literal"`
	} `json:"readings"`
}

func (s *Server) inboxAnswers(ctx context.Context) (map[string][]inboxAnswer, error) {
	rows, err := s.pool.Query(ctx, `SELECT alert_id, created_at, conditions FROM inbox_notifications WHERE COALESCE(alert_id, '') <> ''`)
	if err != nil {
		return nil, fmt.Errorf("inbox: %w", err)
	}
	defer rows.Close()
	out := map[string][]inboxAnswer{}
	for rows.Next() {
		var id string
		var a inboxAnswer
		var raw []byte
		if err := rows.Scan(&id, &a.at, &raw); err != nil {
			return nil, fmt.Errorf("inbox: %w", err)
		}
		if json.Unmarshal(raw, &a.conditions) == nil {
			out[id] = append(out[id], a)
		}
	}
	return out, rows.Err()
}

// inboxFires is what the Inbox says was met, when that settles it: every signal
// of the alert stored under its own text. worked is the same trigger worked out
// from prices, which still says whether each was already true the bar before.
func inboxFires(a *db.Alert, runTF string, answers []inboxAnswer, at time.Time, worked []alertpkg.SignalFire) []alertpkg.SignalFire {
	signals, err := alertpkg.AlertSignals(a)
	if err != nil {
		return nil
	}
	held := map[string]bool{}
	for _, f := range worked {
		held[f.Condition] = f.Held
	}
	for _, ans := range answers {
		// The card is written when the run ends, minutes after the trigger.
		if late := ans.at.Sub(at); late < -time.Minute || late > 45*time.Minute {
			continue
		}
		var out []alertpkg.SignalFire
		for _, sig := range signals {
			for _, c := range ans.conditions {
				if !c.Met || !strings.EqualFold(strings.Join(strings.Fields(c.Text), " "), sig.Condition) {
					continue
				}
				t1, t2 := alertpkg.SignalTickers(a)
				f := alertpkg.SignalFire{AlertID: alertpkg.AlertID(a), Ticker: t1, Ticker2: t2, Timeframe: runTF, Condition: sig.Condition, Reading: math.NaN(), Held: held[sig.Condition]}
				if len(c.Readings) == 1 && c.Readings[0].Left != nil && !c.Readings[0].LeftLiteral {
					f.Reading = *c.Readings[0].Left
				}
				out = append(out, f)
			}
		}
		return out
	}
	return nil
}

type dayClose struct {
	day   int32
	close float64
}

func (s *Server) loadDayCloses(ctx context.Context, tickers []string) (map[string][]dayClose, error) {
	rows, err := s.pool.Query(ctx, `SELECT ticker, date::timestamp AT TIME ZONE 'UTC', close FROM daily_prices WHERE ticker = ANY($1) AND date >= '2026-01-01' ORDER BY ticker, date`, tickers)
	if err != nil {
		return nil, fmt.Errorf("closes: %w", err)
	}
	defer rows.Close()
	out := map[string][]dayClose{}
	for rows.Next() {
		var t string
		var d time.Time
		var c float64
		if err := rows.Scan(&t, &d, &c); err != nil {
			return nil, fmt.Errorf("closes: %w", err)
		}
		out[t] = append(out[t], dayClose{civilDay(d.UTC()), c})
	}
	return out, rows.Err()
}

// crossSide says which way price went through a trendline on the bar that fired:
// up when that bar closed above the one before. Weeks run Monday to Sunday.
func crossSide(closes []dayClose, day int32, timeframe string) string {
	last := sort.Search(len(closes), func(i int) bool { return closes[i].day > day }) - 1
	prev := last - 1
	if timeframe == "weekly" && last >= 0 {
		monday := closes[last].day - int32((int64(closes[last].day)+3)%7) // day 0 was a Thursday
		prev = sort.Search(len(closes), func(i int) bool { return closes[i].day >= monday }) - 1
	}
	sides := alertpkg.SplitSides(archivedCross)
	if prev < 0 || closes[last].close == closes[prev].close || day-closes[last].day > signalStaleDays {
		return archivedCross
	}
	if closes[last].close > closes[prev].close {
		return sides[0]
	}
	return sides[1]
}
