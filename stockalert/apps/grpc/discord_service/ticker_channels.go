package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"maps"
	"net/http"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"

	db "stockalert/database/generated"
	"stockalert/discord"
	discordv1 "stockalert/gen/go/discord/v1"
)

const tickerChannelsDocKey = "ticker_discord_channels"

// tickerChannelEntry is the on-disk JSON shape for a single ticker channel.
// Must stay in sync with discord.tickerChannelEntry (the worker-side resolver).
type tickerChannelEntry struct {
	WebhookURL  string   `json:"webhook_url"`
	ChannelName string   `json:"channel_name"`
	Description string   `json:"description"`
	Tickers     []string `json:"tickers"`
	Enabled     bool     `json:"enabled"`
	Created     string   `json:"created"`
	Timeframes  []string `json:"timeframes"`
	Pairs       []string `json:"pairs"`
}

// normalizePairs uppercases each "T1/T2" pair, drops malformed/empty entries, and
// de-duplicates order-insensitively (AAPL/MSFT and MSFT/AAPL collapse to one),
// preserving the first-seen display order.
func normalizePairs(in []string) []string {
	seen := make(map[string]bool, len(in))
	out := make([]string, 0, len(in))
	for _, p := range in {
		parts := strings.Split(p, "/")
		if len(parts) != 2 {
			continue
		}
		a := strings.ToUpper(strings.TrimSpace(parts[0]))
		b := strings.ToUpper(strings.TrimSpace(parts[1]))
		if a == "" || b == "" {
			continue
		}
		key := a + "/" + b
		if a > b {
			key = b + "/" + a
		}
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, a+"/"+b)
	}
	return out
}

// validTimeframes is the set of timeframe filters a ticker channel may carry.
var validTimeframes = map[string]bool{
	"hourly": true, "daily": true, "weekly": true, "monthly": true,
}

// allTimeframes is the default filter (every timeframe) applied when a channel
// is created without an explicit selection.
var allTimeframes = []string{"hourly", "daily", "weekly", "monthly"}

// normalizeTimeframes lowercases, trims, keeps only known timeframes, and
// de-duplicates while preserving first-seen order.
func normalizeTimeframes(in []string) []string {
	seen := make(map[string]bool, len(in))
	out := make([]string, 0, len(in))
	for _, t := range in {
		v := strings.ToLower(strings.TrimSpace(t))
		if !validTimeframes[v] || seen[v] {
			continue
		}
		seen[v] = true
		out = append(out, v)
	}
	return out
}

// normalizeTickers uppercases, trims, drops blanks, and de-duplicates while
// preserving first-seen order.
func normalizeTickers(in []string) []string {
	seen := make(map[string]bool, len(in))
	out := make([]string, 0, len(in))
	for _, t := range in {
		u := strings.ToUpper(strings.TrimSpace(t))
		if u == "" || seen[u] {
			continue
		}
		seen[u] = true
		out = append(out, u)
	}
	return out
}

// loadTickerChannels reads the raw ticker_discord_channels document.
// Returns map[name]raw-entry-bytes so unknown keys are preserved on write.
func (s *Server) loadTickerChannels(ctx context.Context) (map[string]json.RawMessage, error) {
	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "acquire connection: %v", err)
	}
	defer conn.Release()

	doc, err := db.New(conn).GetAppDocument(ctx, tickerChannelsDocKey)
	if err != nil {
		if err == pgx.ErrNoRows {
			return map[string]json.RawMessage{}, nil
		}
		return nil, status.Errorf(codes.Internal, "load ticker channels: %v", err)
	}

	var raw map[string]json.RawMessage
	if err := json.Unmarshal(doc.Payload, &raw); err != nil {
		return nil, status.Errorf(codes.Internal, "parse ticker channels: %v", err)
	}
	if raw == nil {
		raw = map[string]json.RawMessage{}
	}
	return raw, nil
}

// saveTickerChannels persists the raw document map back to the database.
func (s *Server) saveTickerChannels(ctx context.Context, raw map[string]json.RawMessage) error {
	payload, err := json.Marshal(raw)
	if err != nil {
		return err
	}
	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return err
	}
	defer conn.Release()
	return db.New(conn).UpsertAppDocument(ctx, db.UpsertAppDocumentParams{
		DocumentKey: tickerChannelsDocKey,
		Payload:     payload,
		SourcePath:  pgtype.Text{},
	})
}

// getTickerEntry unmarshals a single entry from the raw map.
func getTickerEntry(raw map[string]json.RawMessage, name string) (tickerChannelEntry, bool) {
	b, ok := raw[name]
	if !ok {
		return tickerChannelEntry{}, false
	}
	var e tickerChannelEntry
	_ = json.Unmarshal(b, &e)
	return e, true
}

// setTickerEntry writes a single entry into the raw map, preserving unknown JSON keys.
func setTickerEntry(raw map[string]json.RawMessage, name string, e tickerChannelEntry) error {
	existing := map[string]interface{}{}
	if b, ok := raw[name]; ok {
		_ = json.Unmarshal(b, &existing)
	}
	existing["webhook_url"] = e.WebhookURL
	existing["channel_name"] = e.ChannelName
	existing["description"] = e.Description
	existing["tickers"] = e.Tickers
	existing["enabled"] = e.Enabled
	existing["created"] = e.Created
	existing["timeframes"] = e.Timeframes
	existing["pairs"] = e.Pairs

	b, err := json.Marshal(existing)
	if err != nil {
		return err
	}
	raw[name] = b
	return nil
}

// toProtoTickerChannel converts a persisted entry to the proto message.
func toProtoTickerChannel(name string, e tickerChannelEntry) *discordv1.TickerDiscordChannel {
	ch := &discordv1.TickerDiscordChannel{
		Name:        name,
		ChannelName: e.ChannelName,
		Description: e.Description,
		WebhookUrl:  e.WebhookURL,
		Tickers:     e.Tickers,
		Enabled:     e.Enabled,
		Timeframes:  e.Timeframes,
		Pairs:       e.Pairs,
	}
	if e.Created != "" {
		if t, err := time.Parse(time.RFC3339, e.Created); err == nil {
			ch.CreatedAt = timestamppb.New(t)
		}
	}
	return ch
}

// ---------------------------------------------------------------------------
// RPC implementations
// ---------------------------------------------------------------------------

func (s *Server) ListTickerDiscordChannels(ctx context.Context, _ *discordv1.ListTickerDiscordChannelsRequest) (*discordv1.ListTickerDiscordChannelsResponse, error) {
	raw, err := s.loadTickerChannels(ctx)
	if err != nil {
		return nil, err
	}
	return &discordv1.ListTickerDiscordChannelsResponse{Channels: tickerChannelList(raw)}, nil
}

// tickerChannelList lists the stored channels sorted by name (see
// customChannelList).
func tickerChannelList(raw map[string]json.RawMessage) []*discordv1.TickerDiscordChannel {
	channels := make([]*discordv1.TickerDiscordChannel, 0, len(raw))
	for _, name := range slices.Sorted(maps.Keys(raw)) {
		e, _ := getTickerEntry(raw, name)
		channels = append(channels, toProtoTickerChannel(name, e))
	}
	return channels
}

func (s *Server) CreateTickerDiscordChannel(ctx context.Context, req *discordv1.CreateTickerDiscordChannelRequest) (*discordv1.CreateTickerDiscordChannelResponse, error) {
	name := strings.TrimSpace(req.GetName())
	if name == "" {
		return nil, status.Error(codes.InvalidArgument, "name is required")
	}

	tickers := normalizeTickers(req.GetTickers())
	pairs := normalizePairs(req.GetPairs())
	if len(tickers) == 0 && len(pairs) == 0 {
		return &discordv1.CreateTickerDiscordChannelResponse{
			Success: false, ErrorMessage: "at least one ticker or pair is required",
		}, nil
	}

	raw, loadErr := s.loadTickerChannels(ctx)
	if loadErr != nil {
		return nil, loadErr
	}

	if _, exists := raw[name]; exists {
		return &discordv1.CreateTickerDiscordChannelResponse{
			Success: false, ErrorMessage: fmt.Sprintf("channel '%s' already exists", name),
		}, nil
	}

	// No explicit timeframe selection defaults to all timeframes.
	timeframes := normalizeTimeframes(req.GetTimeframes())
	if len(timeframes) == 0 {
		timeframes = append([]string(nil), allTimeframes...)
	}

	entry := tickerChannelEntry{
		WebhookURL:  req.GetWebhookUrl(),
		ChannelName: deriveChannelName(name),
		Description: req.GetDescription(),
		Tickers:     tickers,
		Enabled:     req.GetEnabled(),
		Created:     time.Now().UTC().Format(time.RFC3339),
		Timeframes:  timeframes,
		Pairs:       pairs,
	}
	if err := setTickerEntry(raw, name, entry); err != nil {
		return nil, status.Errorf(codes.Internal, "marshal entry: %v", err)
	}
	if err := s.saveTickerChannels(ctx, raw); err != nil {
		return &discordv1.CreateTickerDiscordChannelResponse{
			Success: false, ErrorMessage: err.Error(),
		}, nil
	}
	return &discordv1.CreateTickerDiscordChannelResponse{
		Success: true,
		Channel: toProtoTickerChannel(name, entry),
	}, nil
}

func (s *Server) UpdateTickerDiscordChannel(ctx context.Context, req *discordv1.UpdateTickerDiscordChannelRequest) (*discordv1.UpdateTickerDiscordChannelResponse, error) {
	name := strings.TrimSpace(req.GetName())
	if name == "" {
		return nil, status.Error(codes.InvalidArgument, "name is required")
	}

	raw, loadErr := s.loadTickerChannels(ctx)
	if loadErr != nil {
		return nil, loadErr
	}

	entry, ok := getTickerEntry(raw, name)
	if !ok {
		return &discordv1.UpdateTickerDiscordChannelResponse{
			Success: false, ErrorMessage: fmt.Sprintf("channel '%s' not found", name),
		}, nil
	}

	if req.WebhookUrl != nil {
		entry.WebhookURL = req.GetWebhookUrl()
	}
	if req.Description != nil {
		entry.Description = req.GetDescription()
	}
	// tickers_set distinguishes "replace with this list" (including clearing to empty)
	// from "leave unchanged". A replacement that normalizes to zero tickers is rejected,
	// since a ticker channel with no tickers can never match anything.
	if req.GetTickersSet() {
		entry.Tickers = normalizeTickers(req.GetTickers())
	}
	if req.GetPairsSet() {
		entry.Pairs = normalizePairs(req.GetPairs())
	}
	// A channel must route something: at least one ticker or one pair.
	if len(entry.Tickers) == 0 && len(entry.Pairs) == 0 {
		return &discordv1.UpdateTickerDiscordChannelResponse{
			Success: false, ErrorMessage: "at least one ticker or pair is required",
		}, nil
	}
	if req.GetTimeframesSet() {
		timeframes := normalizeTimeframes(req.GetTimeframes())
		if len(timeframes) == 0 {
			return &discordv1.UpdateTickerDiscordChannelResponse{
				Success: false, ErrorMessage: "at least one timeframe is required",
			}, nil
		}
		entry.Timeframes = timeframes
	}
	if req.Enabled != nil {
		entry.Enabled = req.GetEnabled()
	}

	if err := setTickerEntry(raw, name, entry); err != nil {
		return nil, status.Errorf(codes.Internal, "marshal entry: %v", err)
	}
	if err := s.saveTickerChannels(ctx, raw); err != nil {
		return &discordv1.UpdateTickerDiscordChannelResponse{
			Success: false, ErrorMessage: err.Error(),
		}, nil
	}
	return &discordv1.UpdateTickerDiscordChannelResponse{
		Success: true,
		Channel: toProtoTickerChannel(name, entry),
	}, nil
}

func (s *Server) DeleteTickerDiscordChannel(ctx context.Context, req *discordv1.DeleteTickerDiscordChannelRequest) (*discordv1.DeleteTickerDiscordChannelResponse, error) {
	name := strings.TrimSpace(req.GetName())
	if name == "" {
		return nil, status.Error(codes.InvalidArgument, "name is required")
	}

	raw, loadErr := s.loadTickerChannels(ctx)
	if loadErr != nil {
		return nil, loadErr
	}

	if _, ok := raw[name]; !ok {
		return &discordv1.DeleteTickerDiscordChannelResponse{
			Success: false, ErrorMessage: fmt.Sprintf("channel '%s' not found", name),
		}, nil
	}

	delete(raw, name)
	if err := s.saveTickerChannels(ctx, raw); err != nil {
		return &discordv1.DeleteTickerDiscordChannelResponse{
			Success: false, ErrorMessage: err.Error(),
		}, nil
	}
	return &discordv1.DeleteTickerDiscordChannelResponse{Success: true}, nil
}

func (s *Server) SendTickerDiscordChannelTestMessage(ctx context.Context, req *discordv1.SendTickerDiscordChannelTestMessageRequest) (*discordv1.SendTickerDiscordChannelTestMessageResponse, error) {
	name := strings.TrimSpace(req.GetName())
	if name == "" {
		return nil, status.Error(codes.InvalidArgument, "name is required")
	}

	raw, loadErr := s.loadTickerChannels(ctx)
	if loadErr != nil {
		return nil, loadErr
	}

	entry, ok := getTickerEntry(raw, name)
	if !ok {
		return &discordv1.SendTickerDiscordChannelTestMessageResponse{
			Success: false, ErrorMessage: fmt.Sprintf("channel '%s' not found", name),
		}, nil
	}
	if entry.WebhookURL == "" || isPlaceholderWebhook(entry.WebhookURL) {
		return &discordv1.SendTickerDiscordChannelTestMessageResponse{
			Success: false, ErrorMessage: "webhook not configured for this channel",
		}, nil
	}

	payload := map[string]interface{}{
		"embeds": []map[string]interface{}{
			{
				"title":       fmt.Sprintf("🧪 Test — %s", name),
				"description": fmt.Sprintf("Tickers: `%s`\nPairs: `%s`\nTimeframes: `%s`\nSent at: %s", strings.Join(entry.Tickers, ", "), strings.Join(entry.Pairs, ", "), strings.Join(entry.Timeframes, ", "), discord.ReaderTime(time.Now())),
				"color":       0x00FF00,
			},
		},
	}
	body, _ := json.Marshal(payload)
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, entry.WebhookURL, bytes.NewReader(body))
	if err != nil {
		return &discordv1.SendTickerDiscordChannelTestMessageResponse{
			Success: false, ErrorMessage: err.Error(),
		}, nil
	}
	httpReq.Header.Set("Content-Type", "application/json")
	client := &http.Client{Timeout: 10 * time.Second}
	resp, err := client.Do(httpReq)
	if err != nil {
		return &discordv1.SendTickerDiscordChannelTestMessageResponse{
			Success: false, ErrorMessage: err.Error(),
		}, nil
	}
	defer resp.Body.Close()
	if resp.StatusCode != 204 && resp.StatusCode != 200 {
		return &discordv1.SendTickerDiscordChannelTestMessageResponse{
			Success: false, ErrorMessage: fmt.Sprintf("HTTP %d", resp.StatusCode),
		}, nil
	}
	return &discordv1.SendTickerDiscordChannelTestMessageResponse{Success: true}, nil
}
