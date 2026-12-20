package main

import (
	"log/slog"
	"sync"

	"github.com/jackc/pgx/v5/pgxpool"

	pricev1 "stockalert/gen/go/price/v1"
)

// Server implements the PriceService gRPC server.
type Server struct {
	pricev1.UnimplementedPriceServiceServer
	pool    *pgxpool.Pool
	updater *priceUpdater
	logger  *slog.Logger
	// breadth holds GetBreadth's panel of closes (breadth.go).
	breadth *breadthCache
	// signals holds GetSignalFires' report and its replay (signal_report.go).
	signals *signalCache
	// hourly fills names' hourly candles from FMP on demand (hourly_bars.go).
	hourlyOnce sync.Once
	hourly     *hourlyFiller
	// keep records names viz asks for that the store lacks (keep_daily.go).
	keepOnce sync.Once
	keep     *keeper
}

// NewServer creates a new PriceService server.
func NewServer(pool *pgxpool.Pool, updater *priceUpdater, logger *slog.Logger) *Server {
	if logger == nil {
		logger = slog.Default()
	}
	return &Server{pool: pool, updater: updater, logger: logger, breadth: &breadthCache{},
		signals: &signalCache{building: map[bool]chan struct{}{}, replay: map[replayKey]replayRecord{}}}
}
