package main

// Lists (reit-viz/docs/valuation-alerts-and-lists-plan.md, L2): viz's saved
// lists, its Book and its auto baskets (kind 'auto', ids 'auto:…': one per
// classification value, country, exchange and tag value, built on viz's
// server), copied into the portfolio tables. viz owns them; the
// worker's Discord fan-out, the Inbox's portfolio rules, Breadth and Direction
// Ranks read the copy as they read portfolios.
//
//   - ReplaceLists writes whole lists (holdings, pairs leg for leg, name,
//     enabled, kind, viz's digest) as source 'viz' rows, in one transaction. It
//     never touches a webhook, nor a source 'alert' row: a list sent with an
//     alert portfolio's id is refused (the import, L3, converts those). With
//     complete, every viz row viz didn't name is deleted, and its webhook kept
//     under the id for 30 days (list_webhooks_kept): a list created again with
//     that id within them gets it back.
//   - GetListDigests gives every row's digest, counts and whether a webhook is
//     set, never the webhook.
//   - SetListWebhook sets or clears one row's webhook and never echoes it.
//   - The old portfolio writes are refused on a viz row (its next copy would
//     not undo them: the digest is viz's), and on every row once the switch
//     (app_documents portfolio_writes {"refused": true}) is on.
//   - AdoptPortfolios (L3, the import) makes the portfolios viz imported as
//     its lists viz's rows, webhook kept, and turns the switch on when none of
//     the alert app's own is left.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"sort"
	"strings"

	"github.com/jackc/pgx/v5"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	alertv1 "stockalert/gen/go/alert/v1"
)

const (
	listSourceViz   = "viz"
	listSourceAlert = "alert"
	// listIDMaxLen: an auto basket's id names its value ("auto:subindustry:
	// <value>:country:<nation>"), so it is longer than a saved list's UUID.
	listIDMaxLen = 200
	// autoListPrefix: an auto basket's id, and only an auto basket's.
	autoListPrefix = "auto:"
	// listWebhookKeepDays: how long a deleted list's webhook waits for its id.
	listWebhookKeepDays = 30
	// portfolioWritesDocument: the switch that refuses the old portfolio writes.
	portfolioWritesDocument = "portfolio_writes"
	// listsLockID serialises ReplaceLists calls (viz's debounced write and its
	// 15-minute check can meet).
	listsLockID int64 = 8_675_309_033
)

// The old writes' refusals.
const (
	portfolioWritesRefusedMessage = "portfolios are viz's lists now: edit them on the Lists page"
	vizListWriteMessage           = "this list is viz's copy: edit it in viz (its Baskets page or the Book)"
)

// copiedList is a list as ReplaceLists writes it.
type copiedList struct {
	ID      string
	Name    string
	Enabled bool
	Kind    string
	Digest  string
	Tickers []string
	Pairs   [][2]string
}

// listsPlan is what one ReplaceLists call does.
type listsPlan struct {
	Write   []copiedList
	Create  map[string]bool // of Write, the ids with no row yet
	Delete  []string        // viz rows to delete (complete)
	Refused []*alertv1.RefusedList
}

func normalizeSymbol(raw string) string {
	return strings.ToUpper(strings.TrimSpace(raw))
}

// validateList reads one sent list: the list as written, or why it can't be.
// Symbols are trimmed and upper-cased as every portfolio write stores them;
// repeats are dropped (a member, or a pair leg for leg).
func validateList(l *alertv1.ListCopy) (copiedList, string) {
	id := strings.TrimSpace(l.GetId())
	if id == "" {
		return copiedList{}, "the id is empty"
	}
	if len(id) > listIDMaxLen {
		return copiedList{}, fmt.Sprintf("the id is longer than %d characters", listIDMaxLen)
	}
	name := strings.TrimSpace(l.GetName())
	if name == "" {
		return copiedList{}, "the name is empty"
	}
	kind := strings.TrimSpace(l.GetKind())
	if kind == "" {
		kind = "list"
	}
	if kind != "list" && kind != "book" && kind != "auto" {
		return copiedList{}, "kind must be list, book or auto"
	}
	if (kind == "auto") != strings.HasPrefix(id, autoListPrefix) {
		return copiedList{}, "an auto basket's id starts auto:, and only an auto basket's does"
	}
	out := copiedList{ID: id, Name: name, Enabled: l.GetEnabled(), Kind: kind, Digest: strings.TrimSpace(l.GetDigest())}
	seen := map[string]bool{}
	for i, t := range l.GetTickers() {
		s := normalizeSymbol(t)
		if s == "" {
			return copiedList{}, fmt.Sprintf("member %d has no symbol", i+1)
		}
		if !seen[s] {
			seen[s] = true
			out.Tickers = append(out.Tickers, s)
		}
	}
	seenPair := map[[2]string]bool{}
	for i, p := range l.GetPairs() {
		a, b := normalizeSymbol(p.GetA()), normalizeSymbol(p.GetB())
		if a == "" || b == "" || a == b {
			return copiedList{}, fmt.Sprintf("pair %d needs two different legs", i+1)
		}
		k := [2]string{a, b}
		if !seenPair[k] {
			seenPair[k] = true
			out.Pairs = append(out.Pairs, k)
		}
	}
	return out, ""
}

// planReplaceLists decides a call against the rows there are (id → source):
// which lists are written (and which of them are new), which are refused and
// why, and, with complete, which viz rows are deleted. A refused list's id
// still counts as named, so its last good copy stays.
func planReplaceLists(req *alertv1.ReplaceListsRequest, existing map[string]string) listsPlan {
	plan := listsPlan{Create: map[string]bool{}}
	named := map[string]bool{}
	for _, id := range req.GetKeepIds() {
		named[strings.TrimSpace(id)] = true
	}
	sent := map[string]bool{}
	for _, l := range req.GetLists() {
		id := strings.TrimSpace(l.GetId())
		refuse := func(reason string) {
			shown := id
			if len(shown) > listIDMaxLen {
				shown = shown[:listIDMaxLen]
			}
			plan.Refused = append(plan.Refused, &alertv1.RefusedList{Id: shown, Reason: reason})
		}
		if id != "" {
			named[id] = true
		}
		c, reason := validateList(l)
		switch {
		case reason != "":
			refuse(reason)
		case sent[c.ID]:
			refuse("sent twice in one call")
		case existing[c.ID] != "" && existing[c.ID] != listSourceViz:
			refuse("an alert-app portfolio has this id: the import converts it")
		default:
			sent[c.ID] = true
			if existing[c.ID] == "" {
				plan.Create[c.ID] = true
			}
			plan.Write = append(plan.Write, c)
		}
	}
	if req.GetComplete() {
		for id, source := range existing {
			if source == listSourceViz && !named[id] {
				plan.Delete = append(plan.Delete, id)
			}
		}
		sort.Strings(plan.Delete)
	}
	return plan
}

func (s *Server) ReplaceLists(ctx context.Context, req *alertv1.ReplaceListsRequest) (*alertv1.ReplaceListsResponse, error) {
	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()
	tx, err := conn.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return nil, status.Errorf(codes.Internal, "begin lists transaction: %v", err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock($1)`, listsLockID); err != nil {
		return nil, status.Errorf(codes.Internal, "lists lock: %v", err)
	}
	existing := map[string]string{}
	rows, err := tx.Query(ctx, `SELECT id, source FROM portfolios`)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "read portfolios: %v", err)
	}
	for rows.Next() {
		var id, source string
		if err := rows.Scan(&id, &source); err != nil {
			rows.Close()
			return nil, status.Errorf(codes.Internal, "scan portfolio: %v", err)
		}
		existing[id] = source
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, status.Errorf(codes.Internal, "read portfolios: %v", err)
	}

	plan := planReplaceLists(req, existing)
	resp := &alertv1.ReplaceListsResponse{Refused: plan.Refused}

	// A deleted list's webhook waits 30 days for its id, no longer.
	if _, err := tx.Exec(ctx, fmt.Sprintf(`DELETE FROM list_webhooks_kept WHERE removed_at < NOW() - INTERVAL '%d days'`, listWebhookKeepDays)); err != nil {
		return nil, status.Errorf(codes.Internal, "expire kept webhooks: %v", err)
	}

	for _, id := range plan.Delete {
		var webhook string
		if err := tx.QueryRow(ctx, `SELECT COALESCE(discord_webhook, '') FROM portfolios WHERE id = $1 AND source = $2`, id, listSourceViz).Scan(&webhook); err != nil {
			return nil, status.Errorf(codes.Internal, "read a deleted list: %v", err)
		}
		if webhook != "" {
			if _, err := tx.Exec(ctx, `
				INSERT INTO list_webhooks_kept (id, discord_webhook, removed_at) VALUES ($1, $2, NOW())
				ON CONFLICT (id) DO UPDATE SET discord_webhook = EXCLUDED.discord_webhook, removed_at = EXCLUDED.removed_at
			`, id, webhook); err != nil {
				return nil, status.Errorf(codes.Internal, "keep a deleted list's webhook: %v", err)
			}
			resp.WebhooksKept++
		}
		for _, q := range []string{
			`DELETE FROM portfolio_pairs WHERE portfolio_id = $1`,
			`DELETE FROM portfolio_stocks WHERE portfolio_id = $1`,
		} {
			if _, err := tx.Exec(ctx, q, id); err != nil {
				return nil, status.Errorf(codes.Internal, "delete a list's members: %v", err)
			}
		}
		if _, err := tx.Exec(ctx, `DELETE FROM portfolios WHERE id = $1 AND source = $2`, id, listSourceViz); err != nil {
			return nil, status.Errorf(codes.Internal, "delete a list: %v", err)
		}
		resp.Deleted++
	}

	for _, l := range plan.Write {
		if plan.Create[l.ID] {
			// Its webhook back, when the id was deleted within the 30 days (older ones went above).
			var webhook string
			err := tx.QueryRow(ctx, `DELETE FROM list_webhooks_kept WHERE id = $1 RETURNING discord_webhook`, l.ID).Scan(&webhook)
			if err != nil && !errors.Is(err, pgx.ErrNoRows) {
				return nil, status.Errorf(codes.Internal, "read a kept webhook: %v", err)
			}
			if webhook != "" {
				resp.WebhooksRestored++
			}
			if _, err := tx.Exec(ctx, `
				INSERT INTO portfolios (id, name, discord_webhook, enabled, created_date, last_updated, source, kind, digest)
				VALUES ($1, $2, NULLIF($3::text, ''), $4, NOW(), NOW(), $5, $6, $7)
			`, l.ID, l.Name, webhook, l.Enabled, listSourceViz, l.Kind, l.Digest); err != nil {
				return nil, status.Errorf(codes.Internal, "create a list: %v", err)
			}
		} else {
			if _, err := tx.Exec(ctx, `
				UPDATE portfolios SET name = $2, enabled = $3, kind = $4, digest = $5, last_updated = NOW()
				WHERE id = $1 AND source = $6
			`, l.ID, l.Name, l.Enabled, l.Kind, l.Digest, listSourceViz); err != nil {
				return nil, status.Errorf(codes.Internal, "update a list: %v", err)
			}
		}
		if _, err := tx.Exec(ctx, `DELETE FROM portfolio_stocks WHERE portfolio_id = $1`, l.ID); err != nil {
			return nil, status.Errorf(codes.Internal, "replace a list's members: %v", err)
		}
		if len(l.Tickers) > 0 {
			if _, err := tx.Exec(ctx, `
				INSERT INTO portfolio_stocks (portfolio_id, ticker) SELECT $1::text, t FROM unnest($2::text[]) AS t
			`, l.ID, l.Tickers); err != nil {
				return nil, status.Errorf(codes.Internal, "write a list's members: %v", err)
			}
		}
		if _, err := tx.Exec(ctx, `DELETE FROM portfolio_pairs WHERE portfolio_id = $1`, l.ID); err != nil {
			return nil, status.Errorf(codes.Internal, "replace a list's pairs: %v", err)
		}
		if len(l.Pairs) > 0 {
			as, bs := make([]string, len(l.Pairs)), make([]string, len(l.Pairs))
			for i, p := range l.Pairs {
				as[i], bs[i] = p[0], p[1]
			}
			if _, err := tx.Exec(ctx, `
				INSERT INTO portfolio_pairs (portfolio_id, ticker1, ticker2)
				SELECT $1::text, a, b FROM unnest($2::text[], $3::text[]) AS p(a, b)
			`, l.ID, as, bs); err != nil {
				return nil, status.Errorf(codes.Internal, "write a list's pairs: %v", err)
			}
		}
		resp.Written++
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, status.Errorf(codes.Internal, "commit lists: %v", err)
	}
	return resp, nil
}

func (s *Server) GetListDigests(ctx context.Context, _ *alertv1.GetListDigestsRequest) (*alertv1.GetListDigestsResponse, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT p.id, p.digest, p.source,
		       (SELECT COUNT(*) FROM portfolio_stocks s WHERE s.portfolio_id = p.id)::int,
		       (SELECT COUNT(*) FROM portfolio_pairs q WHERE q.portfolio_id = p.id)::int,
		       COALESCE(p.discord_webhook, '') <> ''
		FROM portfolios p
		ORDER BY p.id
	`)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "list digests: %v", err)
	}
	defer rows.Close()
	resp := &alertv1.GetListDigestsResponse{}
	for rows.Next() {
		d := &alertv1.ListDigest{}
		if err := rows.Scan(&d.Id, &d.Digest, &d.Source, &d.Members, &d.Pairs, &d.WebhookSet); err != nil {
			return nil, status.Errorf(codes.Internal, "scan digest: %v", err)
		}
		resp.Lists = append(resp.Lists, d)
	}
	if err := rows.Err(); err != nil {
		return nil, status.Errorf(codes.Internal, "list digests: %v", err)
	}
	if err := s.pool.QueryRow(ctx, fmt.Sprintf(`SELECT COUNT(*)::int FROM list_webhooks_kept WHERE removed_at >= NOW() - INTERVAL '%d days'`, listWebhookKeepDays)).Scan(&resp.WebhooksKept); err != nil {
		return nil, status.Errorf(codes.Internal, "count kept webhooks: %v", err)
	}
	refused, err := s.portfolioWritesRefused(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "read the portfolio writes switch: %v", err)
	}
	resp.PortfolioWritesRefused = refused
	return resp, nil
}

// discordWebhookPath is viz's isLikelyDiscordWebhook rule
// (reit-viz/client/src/stock-alerts/lib/discord-webhook.ts).
var discordWebhookPath = regexp.MustCompile(`/api/(v\d+/)?webhooks/\d+/`)

// isDiscordWebhookURL: https on discord.com, discordapp.com, ptb. or canary.,
// with a webhook's path.
func isDiscordWebhookURL(raw string) bool {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Scheme != "https" {
		return false
	}
	switch strings.ToLower(u.Hostname()) {
	case "discord.com", "discordapp.com", "ptb.discord.com", "canary.discord.com":
	default:
		return false
	}
	return discordWebhookPath.MatchString(u.EscapedPath())
}

func (s *Server) SetListWebhook(ctx context.Context, req *alertv1.SetListWebhookRequest) (*alertv1.SetListWebhookResponse, error) {
	id := strings.TrimSpace(req.GetId())
	if id == "" {
		return nil, status.Error(codes.InvalidArgument, "id is required")
	}
	hook := strings.TrimSpace(req.GetUrl())
	if hook != "" && !isDiscordWebhookURL(hook) {
		// Never the URL itself: it is a secret, and errors reach logs.
		return nil, status.Error(codes.InvalidArgument, "not a Discord webhook URL (https://discord.com/api/webhooks/…)")
	}
	tag, err := s.pool.Exec(ctx, `UPDATE portfolios SET discord_webhook = NULLIF($2::text, ''), last_updated = NOW() WHERE id = $1`, id, hook)
	if err != nil {
		return nil, status.Error(codes.Internal, "set the webhook: the database refused the write")
	}
	if tag.RowsAffected() == 0 {
		return nil, status.Error(codes.NotFound, "no list with this id in the alert app yet")
	}
	return &alertv1.SetListWebhookResponse{WebhookSet: hook != ""}, nil
}

// ── The import (plan L3) ─────────────────────────────────────────────────────

// adoptPlan is what one AdoptPortfolios call does with the ids it is sent.
type adoptPlan struct {
	Adopt   []string // source 'alert' rows, made viz's
	Already int      // viz's already: a re-run
	Missing int      // no row
}

// planAdopt sorts the sent ids (trimmed, each once, empty ones dropped)
// against the rows there are (id → source).
func planAdopt(ids []string, existing map[string]string) adoptPlan {
	var plan adoptPlan
	seen := map[string]bool{}
	for _, raw := range ids {
		id := strings.TrimSpace(raw)
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		switch existing[id] {
		case "":
			plan.Missing++
		case listSourceViz:
			plan.Already++
		default:
			plan.Adopt = append(plan.Adopt, id)
		}
	}
	sort.Strings(plan.Adopt)
	return plan
}

// AdoptPortfolios makes the portfolios viz imported as its lists viz's rows,
// in one transaction under the lists' lock (a ReplaceLists can't run halfway
// through it). Holdings, pairs, name, enabled and the webhook stay as they
// are: viz's next copy writes the holdings and pairs again, and the webhook is
// never touched. When no source 'alert' row is left, the switch goes on, so
// the old portfolio writes are refused from then on. viz writes its lists
// before it calls this, so a failure here loses nothing: a re-run skips the
// ids it already has and adopts them again.
func (s *Server) AdoptPortfolios(ctx context.Context, req *alertv1.AdoptPortfoliosRequest) (*alertv1.AdoptPortfoliosResponse, error) {
	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()
	tx, err := conn.BeginTx(ctx, pgx.TxOptions{})
	if err != nil {
		return nil, status.Errorf(codes.Internal, "begin adopt transaction: %v", err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck

	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock($1)`, listsLockID); err != nil {
		return nil, status.Errorf(codes.Internal, "lists lock: %v", err)
	}
	ids := make([]string, 0, len(req.GetIds()))
	for _, id := range req.GetIds() {
		ids = append(ids, strings.TrimSpace(id))
	}
	existing := map[string]string{}
	rows, err := tx.Query(ctx, `SELECT id, source FROM portfolios WHERE id = ANY($1)`, ids)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "read portfolios: %v", err)
	}
	for rows.Next() {
		var id, source string
		if err := rows.Scan(&id, &source); err != nil {
			rows.Close()
			return nil, status.Errorf(codes.Internal, "scan portfolio: %v", err)
		}
		existing[id] = source
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, status.Errorf(codes.Internal, "read portfolios: %v", err)
	}

	plan := planAdopt(ids, existing)
	resp := &alertv1.AdoptPortfoliosResponse{Already: int32(plan.Already), Missing: int32(plan.Missing)}
	if len(plan.Adopt) > 0 {
		tag, err := tx.Exec(ctx, `
			UPDATE portfolios SET source = $2, last_updated = NOW()
			WHERE id = ANY($1) AND source = $3
		`, plan.Adopt, listSourceViz, listSourceAlert)
		if err != nil {
			return nil, status.Errorf(codes.Internal, "adopt portfolios: %v", err)
		}
		resp.Adopted = int32(tag.RowsAffected())
	}
	var left int32
	if err := tx.QueryRow(ctx, `SELECT COUNT(*)::int FROM portfolios WHERE source <> $1`, listSourceViz).Scan(&left); err != nil {
		return nil, status.Errorf(codes.Internal, "count the alert app's portfolios: %v", err)
	}
	resp.AlertLeft = left
	if left == 0 {
		if _, err := tx.Exec(ctx, `
			INSERT INTO app_documents (document_key, payload, updated_at) VALUES ($1, '{"refused": true}'::jsonb, NOW())
			ON CONFLICT (document_key) DO UPDATE SET payload = EXCLUDED.payload, updated_at = EXCLUDED.updated_at
		`, portfolioWritesDocument); err != nil {
			return nil, status.Errorf(codes.Internal, "turn the portfolio writes switch on: %v", err)
		}
		resp.PortfolioWritesRefused = true
	} else {
		var payload []byte
		err := tx.QueryRow(ctx, `SELECT payload FROM app_documents WHERE document_key = $1`, portfolioWritesDocument).Scan(&payload)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return nil, status.Errorf(codes.Internal, "read the portfolio writes switch: %v", err)
		}
		on, err := parsePortfolioWrites(payload)
		if err != nil {
			return nil, status.Errorf(codes.Internal, "read the portfolio writes switch: %v", err)
		}
		resp.PortfolioWritesRefused = on
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, status.Errorf(codes.Internal, "commit adopt: %v", err)
	}
	return resp, nil
}

// ── The old portfolio writes ─────────────────────────────────────────────────

// parsePortfolioWrites reads the switch's document: refused unless it says so.
func parsePortfolioWrites(payload []byte) (bool, error) {
	if len(payload) == 0 {
		return false, nil
	}
	var doc struct {
		Refused bool `json:"refused"`
	}
	if err := json.Unmarshal(payload, &doc); err != nil {
		return false, err
	}
	return doc.Refused, nil
}

// portfolioWritesRefused: the switch (a missing document is off).
func (s *Server) portfolioWritesRefused(ctx context.Context) (bool, error) {
	var payload []byte
	err := s.pool.QueryRow(ctx, `SELECT payload FROM app_documents WHERE document_key = $1`, portfolioWritesDocument).Scan(&payload)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return parsePortfolioWrites(payload)
}

// portfolioWriteRefusal: the old writes' answer for the switch and the row's
// source ("" when there is no row, or the write names none).
func portfolioWriteRefusal(switchOn bool, source string) error {
	if switchOn {
		return status.Error(codes.FailedPrecondition, portfolioWritesRefusedMessage)
	}
	if source == listSourceViz {
		return status.Error(codes.FailedPrecondition, vizListWriteMessage)
	}
	return nil
}

// guardPortfolioWrite runs first in each of the eight old portfolio writes.
// portfolioID is "" for CreatePortfolio.
func (s *Server) guardPortfolioWrite(ctx context.Context, portfolioID string) error {
	on, err := s.portfolioWritesRefused(ctx)
	if err != nil {
		return status.Errorf(codes.Internal, "read the portfolio writes switch: %v", err)
	}
	source := ""
	if !on && portfolioID != "" {
		err := s.pool.QueryRow(ctx, `SELECT source FROM portfolios WHERE id = $1`, portfolioID).Scan(&source)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return status.Errorf(codes.Internal, "read the portfolio: %v", err)
		}
	}
	return portfolioWriteRefusal(on, source)
}
