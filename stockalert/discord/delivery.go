package discord

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	db "stockalert/database/generated"
)

// Delivery switches: the app's on/off for everything sent to Discord, set on
// the Discord pages in viz (Stock Alerts › Discord) through
// DiscordConfigService.Get/SetDiscordDelivery. Stored in app_documents:
//
//	{"alerts": false, "status": true}
//
// A missing document or field means on, which is how it behaved before the
// switches existed. DISCORD_SEND_ENABLED stays the server's master switch:
// off there, nothing is sent whatever the document says. Storing alerts for
// the in-app inbox depends on neither.
const DeliveryDocumentKey = "discord_delivery"

// DefaultDeliveryTTL is how long a DeliveryGate trusts the last read, so a
// change in the app reaches the worker within about this long, a run in
// progress included.
const DefaultDeliveryTTL = 15 * time.Second

// DeliverySettings is the document's content.
type DeliverySettings struct {
	// Alerts: triggered alerts (embeds, sent by the Accumulator).
	Alerts bool `json:"alerts"`
	// Status: job status messages (StatusNotifier and the worker's
	// missing-webhook warning).
	Status bool `json:"status"`
}

// DefaultDeliverySettings is both switches on.
func DefaultDeliverySettings() DeliverySettings {
	return DeliverySettings{Alerts: true, Status: true}
}

// ParseDeliverySettings reads the document's payload. A field that's missing
// or null is on.
func ParseDeliverySettings(payload []byte) (DeliverySettings, error) {
	var raw struct {
		Alerts *bool `json:"alerts"`
		Status *bool `json:"status"`
	}
	out := DefaultDeliverySettings()
	if len(payload) == 0 {
		return out, nil
	}
	if err := json.Unmarshal(payload, &raw); err != nil {
		return out, err
	}
	if raw.Alerts != nil {
		out.Alerts = *raw.Alerts
	}
	if raw.Status != nil {
		out.Status = *raw.Status
	}
	return out, nil
}

// DocumentGetter is the one query a DeliveryGate needs (*db.Queries has it).
type DocumentGetter interface {
	GetAppDocument(ctx context.Context, documentKey string) (db.AppDocument, error)
}

// DeliveryGate answers whether alerts and status messages may go to Discord,
// from the discord_delivery document, re-read at most once per TTL. On a read
// error it keeps the last value it read (both on before the first read), so a
// database hiccup never changes what is sent.
type DeliveryGate struct {
	q      DocumentGetter
	ttl    time.Duration
	logger *slog.Logger

	mu       sync.Mutex
	loadedAt time.Time
	cur      DeliverySettings
}

// NewDeliveryGate makes a gate over q. A nil logger uses slog.Default().
func NewDeliveryGate(q DocumentGetter, ttl time.Duration, logger *slog.Logger) *DeliveryGate {
	if logger == nil {
		logger = slog.Default()
	}
	return &DeliveryGate{q: q, ttl: ttl, logger: logger, cur: DefaultDeliverySettings()}
}

// Settings returns the current switches.
func (g *DeliveryGate) Settings(ctx context.Context) DeliverySettings {
	g.mu.Lock()
	defer g.mu.Unlock()
	if !g.loadedAt.IsZero() && time.Since(g.loadedAt) < g.ttl {
		return g.cur
	}
	g.loadedAt = time.Now()

	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	doc, err := g.q.GetAppDocument(ctx, DeliveryDocumentKey)
	if errors.Is(err, pgx.ErrNoRows) {
		g.set(DefaultDeliverySettings())
		return g.cur
	}
	if err != nil {
		g.logger.Warn("discord delivery: can't read the switches, keeping the last ones",
			"error", err, "alerts", g.cur.Alerts, "status", g.cur.Status)
		return g.cur
	}
	s, err := ParseDeliverySettings(doc.Payload)
	if err != nil {
		g.logger.Warn("discord delivery: bad document, keeping the last switches",
			"error", err, "alerts", g.cur.Alerts, "status", g.cur.Status)
		return g.cur
	}
	g.set(s)
	return g.cur
}

// set stores s, logging a change. Called with mu held.
func (g *DeliveryGate) set(s DeliverySettings) {
	if s != g.cur {
		g.logger.Info("discord delivery switches changed", "alerts", s.Alerts, "status", s.Status)
	}
	g.cur = s
}

// AlertsEnabled reports whether triggered alerts may go to Discord.
func (g *DeliveryGate) AlertsEnabled() bool {
	return g.Settings(context.Background()).Alerts
}

// StatusEnabled reports whether job status messages may go to Discord.
func (g *DeliveryGate) StatusEnabled() bool {
	return g.Settings(context.Background()).Status
}
