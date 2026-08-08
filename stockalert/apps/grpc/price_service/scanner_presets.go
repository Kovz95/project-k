package main

import (
	"context"
	"encoding/json"
	"strings"
	"time"

	db "stockalert/database/generated"
	pricev1 "stockalert/gen/go/price/v1"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// scannerPresetToProto maps a DB row to the proto message. The payload is stored
// as jsonb and handed back to the UI as an opaque JSON string.
func scannerPresetToProto(row db.ScannerPreset) *pricev1.ScannerPreset {
	updatedAt := ""
	if row.UpdatedAt.Valid {
		updatedAt = row.UpdatedAt.Time.UTC().Format(time.RFC3339)
	}
	return &pricev1.ScannerPreset{
		Name:        row.Name,
		PayloadJson: string(row.Payload),
		UpdatedAt:   updatedAt,
	}
}

// ListScannerPresets returns all saved scanner presets, ordered by name.
func (s *Server) ListScannerPresets(ctx context.Context, _ *pricev1.ListScannerPresetsRequest) (*pricev1.ListScannerPresetsResponse, error) {
	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	rows, err := db.New(conn).ListScannerPresets(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "list scanner presets: %v", err)
	}

	presets := make([]*pricev1.ScannerPreset, 0, len(rows))
	for _, row := range rows {
		presets = append(presets, scannerPresetToProto(row))
	}
	return &pricev1.ListScannerPresetsResponse{Presets: presets}, nil
}

// SaveScannerPreset upserts a preset by name. The payload must be valid JSON.
func (s *Server) SaveScannerPreset(ctx context.Context, req *pricev1.SaveScannerPresetRequest) (*pricev1.SaveScannerPresetResponse, error) {
	name := strings.TrimSpace(req.GetName())
	if name == "" {
		return nil, status.Error(codes.InvalidArgument, "preset name is required")
	}
	payload := req.GetPayloadJson()
	if !json.Valid([]byte(payload)) {
		return nil, status.Error(codes.InvalidArgument, "payload_json must be valid JSON")
	}

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	row, err := db.New(conn).UpsertScannerPreset(ctx, db.UpsertScannerPresetParams{
		Name:    name,
		Payload: []byte(payload),
	})
	if err != nil {
		return nil, status.Errorf(codes.Internal, "save scanner preset: %v", err)
	}
	return &pricev1.SaveScannerPresetResponse{Preset: scannerPresetToProto(row)}, nil
}

// DeleteScannerPreset removes a preset by name; `deleted` is false if no row matched.
func (s *Server) DeleteScannerPreset(ctx context.Context, req *pricev1.DeleteScannerPresetRequest) (*pricev1.DeleteScannerPresetResponse, error) {
	name := strings.TrimSpace(req.GetName())
	if name == "" {
		return nil, status.Error(codes.InvalidArgument, "preset name is required")
	}

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	affected, err := db.New(conn).DeleteScannerPreset(ctx, name)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "delete scanner preset: %v", err)
	}
	return &pricev1.DeleteScannerPresetResponse{Deleted: affected > 0}, nil
}
