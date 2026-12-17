package main

// viz's copy of the store (reit-viz/docs/one-price-source-plan.md step 4).
//
// viz keeps every ticker's daily, weekly and monthly bars and its dividends on
// its own disk (reit-viz/server/bars), so research can read thousands of names
// at once, while this database stays the only source. It syncs in three calls:
//
//   - GetBarTickers: which tickers changed since its last sync
//     (price_ticker_changes, kept by migration 025's triggers), or every ticker
//     with rows, and each one's history_version.
//   - StreamBars: their rows written since (updated_at), or every row. A
//     ticker whose history_version moved has lost rows, which can't be seen any
//     other way, so viz reads it whole.
//   - GetBarDigests: each ticker's rows summed up (count, first and last day, a
//     sha256 over the rows), which viz compares with its copy.
//
// StreamBars and GetBarDigests read in one REPEATABLE READ snapshot, so a
// block's history_version is the one its rows were read under.

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"fmt"
	"math"
	"sort"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"

	pricev1 "stockalert/gen/go/price/v1"
)

// barsMaxTickers caps one StreamBars or GetBarDigests call: 500 whole daily
// histories since 2003 are about 2.5M rows.
const barsMaxTickers = 500

// barKindRead is how one kind's rows are read: its table, its date column and
// its value columns, in the order a block and a digest carry them.
type barKindRead struct {
	table, day string
	cols       []string
}

var barKindReads = map[pricev1.BarKind]barKindRead{
	pricev1.BarKind_BAR_KIND_DAILY:     {"daily_prices", "date", []string{"open", "high", "low", "close", "volume::float8"}},
	pricev1.BarKind_BAR_KIND_WEEKLY:    {"weekly_prices", "week_ending", []string{"open", "high", "low", "close", "volume::float8"}},
	pricev1.BarKind_BAR_KIND_MONTHLY:   {"monthly_prices", "month_ending", []string{"open", "high", "low", "close", "volume::float8"}},
	pricev1.BarKind_BAR_KIND_DIVIDENDS: {"dividends", "ex_date", []string{"amount", "dividend"}},
}

var allBarKinds = []pricev1.BarKind{
	pricev1.BarKind_BAR_KIND_DAILY, pricev1.BarKind_BAR_KIND_WEEKLY,
	pricev1.BarKind_BAR_KIND_MONTHLY, pricev1.BarKind_BAR_KIND_DIVIDENDS,
}

// GetBarTickers lists the tickers changed since req.since, or every ticker
// with bars or dividends, with the store's clock.
func (s *Server) GetBarTickers(ctx context.Context, req *pricev1.GetBarTickersRequest) (*pricev1.GetBarTickersResponse, error) {
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, status.Errorf(codes.Internal, "begin: %v", err)
	}
	defer tx.Rollback(context.WithoutCancel(ctx))
	var asOf pgtype.Timestamptz
	if err := tx.QueryRow(ctx, "SELECT now()").Scan(&asOf); err != nil {
		return nil, status.Errorf(codes.Internal, "clock: %v", err)
	}
	var rows pgx.Rows
	if req.GetSince() != nil {
		rows, err = tx.Query(ctx, `SELECT ticker, history_version, changed_at FROM price_ticker_changes
WHERE changed_at >= $1 ORDER BY ticker`, req.GetSince().AsTime())
	} else {
		rows, err = tx.Query(ctx, allBarTickersSQL)
	}
	if err != nil {
		return nil, status.Errorf(codes.Internal, "tickers: %v", err)
	}
	out := &pricev1.GetBarTickersResponse{AsOf: timestamppb.New(asOf.Time)}
	for rows.Next() {
		var t pricev1.BarTicker
		var changed pgtype.Timestamptz
		if err := rows.Scan(&t.Ticker, &t.HistoryVersion, &changed); err != nil {
			rows.Close()
			return nil, status.Errorf(codes.Internal, "tickers: %v", err)
		}
		if changed.Valid {
			t.ChangedAt = timestamppb.New(changed.Time)
		}
		out.Tickers = append(out.Tickers, &t)
	}
	if err := rows.Err(); err != nil {
		return nil, status.Errorf(codes.Internal, "tickers: %v", err)
	}
	return out, nil
}

// allBarTickersSQL is every ticker with rows in any of the four tables: a skip
// scan over each primary key (a ticker's first row, then the next ticker's),
// never every row.
var allBarTickersSQL = func() string {
	var ctes, unions []string
	for i, k := range allBarKinds {
		r := barKindReads[k]
		n := fmt.Sprintf("t%d", i)
		ctes = append(ctes, fmt.Sprintf(`%[1]s AS (
    (SELECT p.ticker FROM %[2]s p ORDER BY p.ticker LIMIT 1)
    UNION ALL
    SELECT (SELECT p.ticker FROM %[2]s p WHERE p.ticker > %[1]s.ticker ORDER BY p.ticker LIMIT 1)
    FROM %[1]s WHERE %[1]s.ticker IS NOT NULL
)`, n, r.table))
		unions = append(unions, fmt.Sprintf("SELECT ticker FROM %s WHERE ticker IS NOT NULL", n))
	}
	return "WITH RECURSIVE " + strings.Join(ctes, ",\n") + ",\nt AS (" + strings.Join(unions, " UNION ") + `)
SELECT t.ticker, COALESCE(c.history_version, 0), c.changed_at
FROM t LEFT JOIN price_ticker_changes c ON c.ticker = t.ticker
ORDER BY t.ticker`
}()

// barRequest checks a StreamBars or GetBarDigests request's tickers and kinds.
func barRequest(tickers []string, kinds []pricev1.BarKind) ([]string, []pricev1.BarKind, error) {
	if len(tickers) == 0 {
		return nil, nil, status.Error(codes.InvalidArgument, "no tickers")
	}
	if len(tickers) > barsMaxTickers {
		return nil, nil, status.Errorf(codes.InvalidArgument, "%d tickers: at most %d a call", len(tickers), barsMaxTickers)
	}
	if len(kinds) == 0 {
		kinds = allBarKinds
	}
	seen := map[pricev1.BarKind]bool{}
	var ks []pricev1.BarKind
	for _, k := range kinds {
		if _, ok := barKindReads[k]; !ok {
			return nil, nil, status.Errorf(codes.InvalidArgument, "kind %v: not one the copy reads", k)
		}
		if !seen[k] {
			seen[k] = true
			ks = append(ks, k)
		}
	}
	return tickers, ks, nil
}

// barVersions reads the tickers' history versions in the snapshot (0 = none yet).
func barVersions(ctx context.Context, tx pgx.Tx, tickers []string) (map[string]int64, error) {
	rows, err := tx.Query(ctx, "SELECT ticker, history_version FROM price_ticker_changes WHERE ticker = ANY($1)", tickers)
	if err != nil {
		return nil, err
	}
	out := map[string]int64{}
	for rows.Next() {
		var t string
		var v int64
		if err := rows.Scan(&t, &v); err != nil {
			rows.Close()
			return nil, err
		}
		out[t] = v
	}
	return out, rows.Err()
}

// barRows is one ticker's rows of one kind, oldest first: days from 1970-01-01
// and one column per value (NaN = NULL).
type barRows struct {
	ticker string
	days   []int32
	cols   [][]float64
}

// eachBarRows reads the tickers' rows of one kind (only those written at or
// after updatedSince when it is set), ticker by ticker, and hands each
// ticker's to fn.
func eachBarRows(ctx context.Context, tx pgx.Tx, kind pricev1.BarKind, tickers []string, updatedSince *timestamppb.Timestamp, fn func(*barRows) error) error {
	r := barKindReads[kind]
	q := fmt.Sprintf("SELECT ticker, (%[1]s - DATE '1970-01-01')::int4, %[2]s FROM %[3]s WHERE ticker = ANY($1)",
		r.day, strings.Join(r.cols, ", "), r.table)
	args := []any{tickers}
	if updatedSince != nil {
		q += " AND updated_at >= $2"
		args = append(args, updatedSince.AsTime())
	}
	q += fmt.Sprintf(" ORDER BY ticker, %s", r.day)
	rows, err := tx.Query(ctx, q, args...)
	if err != nil {
		return err
	}
	defer rows.Close()
	var cur *barRows
	vals := make([]pgtype.Float8, len(r.cols))
	dest := make([]any, 0, 2+len(r.cols))
	var ticker string
	var day int32
	dest = append(dest, &ticker, &day)
	for i := range vals {
		dest = append(dest, &vals[i])
	}
	for rows.Next() {
		if err := rows.Scan(dest...); err != nil {
			return err
		}
		if cur == nil || cur.ticker != ticker {
			if cur != nil {
				if err := fn(cur); err != nil {
					return err
				}
			}
			cur = &barRows{ticker: ticker, cols: make([][]float64, len(r.cols))}
		}
		cur.days = append(cur.days, day)
		for i, v := range vals {
			x := math.NaN()
			if v.Valid {
				x = v.Float64
			}
			cur.cols[i] = append(cur.cols[i], x)
		}
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if cur != nil {
		return fn(cur)
	}
	return nil
}

// StreamBars sends the tickers' rows, one block per ticker and kind.
func (s *Server) StreamBars(req *pricev1.StreamBarsRequest, stream grpc.ServerStreamingServer[pricev1.StreamBarsResponse]) error {
	ctx := stream.Context()
	tickers, kinds, err := barRequest(req.GetTickers(), req.GetKinds())
	if err != nil {
		return err
	}
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return status.Errorf(codes.Internal, "begin: %v", err)
	}
	defer tx.Rollback(context.WithoutCancel(ctx))
	versions, err := barVersions(ctx, tx, tickers)
	if err != nil {
		return status.Errorf(codes.Internal, "versions: %v", err)
	}
	for _, kind := range kinds {
		err := eachBarRows(ctx, tx, kind, tickers, req.GetUpdatedSince(), func(b *barRows) error {
			m := &pricev1.StreamBarsResponse{Ticker: b.ticker, Kind: kind, HistoryVersion: versions[b.ticker], Days: b.days}
			if kind == pricev1.BarKind_BAR_KIND_DIVIDENDS {
				m.Amount, m.Dividend = b.cols[0], b.cols[1]
			} else {
				m.Open, m.High, m.Low, m.Close, m.Volume = b.cols[0], b.cols[1], b.cols[2], b.cols[3], b.cols[4]
			}
			return stream.Send(m)
		})
		if err != nil {
			if st, ok := status.FromError(err); ok && st.Code() != codes.Unknown {
				return err
			}
			return status.Errorf(codes.Internal, "%v rows: %v", kind, err)
		}
	}
	return nil
}

// GetBarDigests sums up every ticker's rows of each kind asked for.
func (s *Server) GetBarDigests(ctx context.Context, req *pricev1.GetBarDigestsRequest) (*pricev1.GetBarDigestsResponse, error) {
	tickers, kinds, err := barRequest(req.GetTickers(), req.GetKinds())
	if err != nil {
		return nil, err
	}
	tx, err := s.pool.BeginTx(ctx, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly})
	if err != nil {
		return nil, status.Errorf(codes.Internal, "begin: %v", err)
	}
	defer tx.Rollback(context.WithoutCancel(ctx))
	versions, err := barVersions(ctx, tx, tickers)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "versions: %v", err)
	}
	uniq := append([]string(nil), tickers...)
	sort.Strings(uniq)
	uniq = compactStrings(uniq)
	out := &pricev1.GetBarDigestsResponse{}
	for _, kind := range kinds {
		got := map[string]*pricev1.BarDigest{}
		err := eachBarRows(ctx, tx, kind, uniq, nil, func(b *barRows) error {
			got[b.ticker] = &pricev1.BarDigest{
				Rows: int32(len(b.days)), FirstDay: b.days[0], LastDay: b.days[len(b.days)-1],
				Sha256: barDigest(b.days, b.cols...),
			}
			return nil
		})
		if err != nil {
			return nil, status.Errorf(codes.Internal, "%v rows: %v", kind, err)
		}
		for _, t := range uniq {
			d := got[t]
			if d == nil {
				d = &pricev1.BarDigest{}
			}
			d.Ticker, d.Kind, d.HistoryVersion = t, kind, versions[t]
			out.Digests = append(out.Digests, d)
		}
	}
	return out, nil
}

func compactStrings(s []string) []string {
	out := s[:0]
	for i, v := range s {
		if i == 0 || v != s[i-1] {
			out = append(out, v)
		}
	}
	return out
}

// canonicalNaN is the one NaN a digest writes, whatever NaN a value holds
// (Go's math.NaN() is 0x7FF8000000000001).
const canonicalNaN = 0x7FF8000000000000

// barDigest is the sha256 (hex) of the rows: each row its day as a 4-byte
// little-endian int, then each column's value as an 8-byte little-endian
// float64, NaN as canonicalNaN. reit-viz/server/bars/digest.ts writes the same
// bytes; testdata/bar_digest.json holds both to it. No rows: "".
func barDigest(days []int32, cols ...[]float64) string {
	if len(days) == 0 {
		return ""
	}
	h := sha256.New()
	buf := make([]byte, 4+8*len(cols))
	for i, d := range days {
		binary.LittleEndian.PutUint32(buf[0:4], uint32(d))
		for j, c := range cols {
			bits := math.Float64bits(c[i])
			if math.IsNaN(c[i]) {
				bits = canonicalNaN
			}
			binary.LittleEndian.PutUint64(buf[4+8*j:], bits)
		}
		h.Write(buf)
	}
	return hex.EncodeToString(h.Sum(nil))
}
