package main

import (
	"sync"

	"github.com/jackc/pgx/v5/pgxpool"

	"stockalert/alert"
	"stockalert/discord"
	alertv1 "stockalert/gen/go/alert/v1"
	"stockalert/inbox"
)

// Server implements the AlertService gRPC server.
type Server struct {
	alertv1.UnimplementedAlertServiceServer
	pool    *pgxpool.Pool
	checker *alert.Checker
	router  *discord.Router
	accum   *discord.Accumulator
	// inbox stores EvaluateExchange's triggered alerts for the in-app channels
	// (docs/IN_APP_ALERT_CHANNELS_PLAN.md). Nil when INBOX_ENABLED=false.
	inbox   inbox.Sink
	updater *priceUpdater
	// evalMu serializes EvaluateExchange. The Checker's deferred audit/trigger
	// buffers and the shared Discord Accumulator are process-global mutable
	// state, so overlapping evaluations would corrupt each other's audits and
	// cross-send embeds. Evaluations are manual and infrequent, so a mutex is
	// the simplest correct guard.
	evalMu sync.Mutex
}

// NewServer creates a new AlertService server.
func NewServer(
	pool *pgxpool.Pool,
	checker *alert.Checker,
	router *discord.Router,
	accum *discord.Accumulator,
	inboxSink inbox.Sink,
	updater *priceUpdater,
) *Server {
	return &Server{
		pool:    pool,
		checker: checker,
		router:  router,
		accum:   accum,
		inbox:   inboxSink,
		updater: updater,
	}
}
