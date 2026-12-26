package main

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/structpb"
	"google.golang.org/protobuf/types/known/timestamppb"

	alertv1 "stockalert/gen/go/alert/v1"
	db "stockalert/database/generated"
)

// nonNilStrings returns a non-nil slice so pgx sends PostgreSQL '{}' rather
// than NULL. NULL would make cardinality(NULL) evaluate to NULL, and the
// filter guards in the search queries would then exclude every row.
func nonNilStrings(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}

// alertSearchFilters is the filter set shared by ListAlerts and
// SearchAlertsStream. Keeping it in one place means a newly added filter can't
// be threaded into one query but forgotten in the other (or left out of the
// "any filters set?" check, which would silently fall back to the unfiltered
// query and ignore the filter entirely).
type alertSearchFilters struct {
	search          string
	triggeredFilter string
	triggeredSince  pgtype.Timestamptz // start of that filter's window, in the reader's zone
	conditionSearch string
	exchanges       []string
	timeframes      []string
	countries       []string
	assetTypes      []string
	economies       []string
	sectors         []string
	subsectors      []string
	industryGroups  []string
	industries      []string
	subindustries   []string
	etfIssuers      []string
	assetClasses    []string
	etfFocuses      []string
	etfNiches       []string
	tickers         []string
	// "paused" or "running"; "" = both (pausedFilterOf).
	pausedFilter string
}

func (f alertSearchFilters) any() bool {
	if f.search != "" || f.triggeredFilter != "" || f.conditionSearch != "" || f.pausedFilter != "" {
		return true
	}
	for _, s := range [][]string{
		f.exchanges, f.timeframes, f.countries,
		f.assetTypes, f.economies, f.sectors, f.subsectors,
		f.industryGroups, f.industries, f.subindustries,
		f.etfIssuers, f.assetClasses, f.etfFocuses, f.etfNiches,
		f.tickers,
	} {
		if len(s) > 0 {
			return true
		}
	}
	return false
}

func (f alertSearchFilters) searchParams(lim, off int32, sort alertSort) db.SearchAlertsPaginatedParams {
	return db.SearchAlertsPaginatedParams{
		SortBy:               sort.by,
		SortDesc:             sort.desc,
		Search:               f.search,
		FilterExchanges:      f.exchanges,
		FilterTimeframes:     f.timeframes,
		FilterCountries:      f.countries,
		TriggeredFilter:      f.triggeredFilter,
		TriggeredSince:       f.triggeredSince,
		ConditionSearch:      f.conditionSearch,
		PausedFilter:         f.pausedFilter,
		FilterAssetTypes:     f.assetTypes,
		FilterEconomies:      f.economies,
		FilterSectors:        f.sectors,
		FilterSubsectors:     f.subsectors,
		FilterIndustryGroups: f.industryGroups,
		FilterIndustries:     f.industries,
		FilterSubindustries:  f.subindustries,
		FilterEtfIssuers:     f.etfIssuers,
		FilterAssetClasses:   f.assetClasses,
		FilterEtfFocuses:     f.etfFocuses,
		FilterEtfNiches:      f.etfNiches,
		FilterTickers:        f.tickers,
		Lim:                  lim,
		Off:                  off,
	}
}

func (f alertSearchFilters) countParams() db.CountSearchAlertsParams {
	return db.CountSearchAlertsParams{
		Search:               f.search,
		FilterExchanges:      f.exchanges,
		FilterTimeframes:     f.timeframes,
		FilterCountries:      f.countries,
		TriggeredFilter:      f.triggeredFilter,
		TriggeredSince:       f.triggeredSince,
		ConditionSearch:      f.conditionSearch,
		PausedFilter:         f.pausedFilter,
		FilterAssetTypes:     f.assetTypes,
		FilterEconomies:      f.economies,
		FilterSectors:        f.sectors,
		FilterSubsectors:     f.subsectors,
		FilterIndustryGroups: f.industryGroups,
		FilterIndustries:     f.industries,
		FilterSubindustries:  f.subindustries,
		FilterEtfIssuers:     f.etfIssuers,
		FilterAssetClasses:   f.assetClasses,
		FilterEtfFocuses:     f.etfFocuses,
		FilterEtfNiches:      f.etfNiches,
		FilterTickers:        f.tickers,
	}
}

func filtersFromListRequest(req *alertv1.ListAlertsRequest) alertSearchFilters {
	return alertSearchFilters{
		search:          req.GetSearch(),
		triggeredFilter: req.GetTriggeredFilter(),
		triggeredSince:  triggeredSince(req.GetTriggeredFilter(), time.Now(), dayZone(req.GetTimeZone())),
		conditionSearch: req.GetConditionSearch(),
		exchanges:       nonNilStrings(req.GetExchanges()),
		timeframes:      nonNilStrings(req.GetTimeframes()),
		countries:       nonNilStrings(req.GetCountries()),
		assetTypes:      nonNilStrings(req.GetAssetTypes()),
		economies:       nonNilStrings(req.GetEconomies()),
		sectors:         nonNilStrings(req.GetSectors()),
		subsectors:      nonNilStrings(req.GetSubsectors()),
		industryGroups:  nonNilStrings(req.GetIndustryGroups()),
		industries:      nonNilStrings(req.GetIndustries()),
		subindustries:   nonNilStrings(req.GetSubindustries()),
		etfIssuers:      nonNilStrings(req.GetEtfIssuers()),
		assetClasses:    nonNilStrings(req.GetAssetClasses()),
		etfFocuses:      nonNilStrings(req.GetEtfFocuses()),
		etfNiches:       nonNilStrings(req.GetEtfNiches()),
		tickers:         nonNilStrings(req.GetTickers()),
		pausedFilter:    pausedFilterOf(req.GetPausedFilter()),
	}
}

func filtersFromStreamRequest(req *alertv1.SearchAlertsStreamRequest) alertSearchFilters {
	return alertSearchFilters{
		search:          req.GetSearch(),
		triggeredFilter: req.GetTriggeredFilter(),
		triggeredSince:  triggeredSince(req.GetTriggeredFilter(), time.Now(), dayZone(req.GetTimeZone())),
		conditionSearch: req.GetConditionSearch(),
		exchanges:       nonNilStrings(req.GetExchanges()),
		timeframes:      nonNilStrings(req.GetTimeframes()),
		countries:       nonNilStrings(req.GetCountries()),
		assetTypes:      nonNilStrings(req.GetAssetTypes()),
		economies:       nonNilStrings(req.GetEconomies()),
		sectors:         nonNilStrings(req.GetSectors()),
		subsectors:      nonNilStrings(req.GetSubsectors()),
		industryGroups:  nonNilStrings(req.GetIndustryGroups()),
		industries:      nonNilStrings(req.GetIndustries()),
		subindustries:   nonNilStrings(req.GetSubindustries()),
		etfIssuers:      nonNilStrings(req.GetEtfIssuers()),
		assetClasses:    nonNilStrings(req.GetAssetClasses()),
		etfFocuses:      nonNilStrings(req.GetEtfFocuses()),
		etfNiches:       nonNilStrings(req.GetEtfNiches()),
		tickers:         nonNilStrings(req.GetTickers()),
		pausedFilter:    pausedFilterOf(req.GetPausedFilter()),
	}
}

func (s *Server) ListAlerts(ctx context.Context, req *alertv1.ListAlertsRequest) (*alertv1.ListAlertsResponse, error) {
	pageSize := req.GetPageSize()
	if pageSize <= 0 {
		pageSize = 20
	}
	if pageSize > 100 {
		pageSize = 100
	}
	page := req.GetPage()
	if page < 1 {
		page = 1
	}
	offset := (page - 1) * pageSize

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	q := db.New(conn)

	filters := filtersFromListRequest(req)
	sort := sortFromListRequest(req.GetSortBy(), req.GetSortDesc())

	var alerts []db.Alert
	var totalCount int64

	// A sort needs SearchAlertsPaginated even with no filters: with empty
	// filters it matches every alert, like ListAlertsPaginated.
	if filters.any() || !sort.isDefault() {
		alerts, err = q.SearchAlertsPaginated(ctx, filters.searchParams(pageSize, offset, sort))
		if err != nil {
			return nil, status.Errorf(codes.Internal, "failed to search alerts: %v", err)
		}
		totalCount, err = q.CountSearchAlerts(ctx, filters.countParams())
		if err != nil {
			return nil, status.Errorf(codes.Internal, "failed to count search alerts: %v", err)
		}
	} else {
		alerts, err = q.ListAlertsPaginated(ctx, db.ListAlertsPaginatedParams{
			Limit:  pageSize,
			Offset: offset,
		})
		if err != nil {
			return nil, status.Errorf(codes.Internal, "failed to list alerts: %v", err)
		}
		totalCount, err = q.CountAlerts(ctx)
		if err != nil {
			return nil, status.Errorf(codes.Internal, "failed to count alerts: %v", err)
		}
	}

	protoAlerts := make([]*alertv1.Alert, len(alerts))
	for i, a := range alerts {
		protoAlerts[i] = dbAlertToProto(a)
	}

	hasNextPage := offset+int32(len(alerts)) < int32(totalCount)

	return &alertv1.ListAlertsResponse{
		Alerts:      protoAlerts,
		HasNextPage: hasNextPage,
		TotalCount:  int32(totalCount),
	}, nil
}

const searchAlertsStreamChunkSize = 100

func (s *Server) SearchAlertsStream(req *alertv1.SearchAlertsStreamRequest, stream grpc.ServerStreamingServer[alertv1.SearchAlertsStreamChunk]) error {
	ctx := stream.Context()
	filters := filtersFromStreamRequest(req)

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	q := db.New(conn)
	offset := int32(0)
	for {
		// Default order (stable, with the alert_id tie-breaker), so the
		// OFFSET chunks can't repeat or skip an alert.
		alerts, err := q.SearchAlertsPaginated(ctx,
			filters.searchParams(searchAlertsStreamChunkSize, offset, alertSort{}))
		if err != nil {
			return status.Errorf(codes.Internal, "failed to search alerts: %v", err)
		}
		protoAlerts := make([]*alertv1.Alert, len(alerts))
		for i, a := range alerts {
			protoAlerts[i] = dbAlertToProto(a)
		}
		done := len(alerts) < searchAlertsStreamChunkSize
		if err := stream.Send(&alertv1.SearchAlertsStreamChunk{Alerts: protoAlerts, Done: done}); err != nil {
			return err
		}
		if done {
			break
		}
		offset += searchAlertsStreamChunkSize
	}
	return nil
}

func (s *Server) GetAlert(ctx context.Context, req *alertv1.GetAlertRequest) (*alertv1.GetAlertResponse, error) {
	if req.GetAlertId() == "" {
		return nil, status.Error(codes.InvalidArgument, "alert_id is required")
	}

	alertID, err := parseUUID(req.GetAlertId())
	if err != nil {
		return nil, status.Errorf(codes.InvalidArgument, "invalid alert_id: %v", err)
	}

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	alert, err := db.New(conn).GetAlert(ctx, alertID)
	if err != nil {
		if err == pgx.ErrNoRows {
			return nil, status.Error(codes.NotFound, "alert not found")
		}
		return nil, status.Errorf(codes.Internal, "failed to get alert: %v", err)
	}

	return &alertv1.GetAlertResponse{Alert: dbAlertToProto(alert)}, nil
}

func (s *Server) CreateAlert(ctx context.Context, req *alertv1.CreateAlertRequest) (*alertv1.CreateAlertResponse, error) {
	if req.GetName() == "" {
		return nil, status.Error(codes.InvalidArgument, "name is required")
	}

	alertID := pgtype.UUID{}
	// Generate UUID via Postgres
	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	// Store the exchange whose scheduled job prices this ticker (see listing.go).
	listingTicker := alertListingTicker(req.GetIsRatio(), req.GetTicker(), req.GetTicker1())
	exchange, country, _, err := resolveAlertListing(ctx, db.New(conn), listingTicker, req.GetExchange(), req.GetCountry())
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to resolve exchange: %v", err)
	}
	if exchange == "" {
		return nil, status.Error(codes.InvalidArgument, unschedulableAlertMessage(listingTicker))
	}

	err = conn.QueryRow(ctx, "SELECT uuid_generate_v4()").Scan(&alertID)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to generate UUID: %v", err)
	}

	params := db.CreateAlertParams{
		AlertID:              alertID,
		Name:                 req.GetName(),
		StockName:            textFromString(req.GetStockName()),
		Ticker:               textFromString(req.GetTicker()),
		Ticker1:              textFromString(req.GetTicker1()),
		Ticker2:              textFromString(req.GetTicker2()),
		Conditions:           structToJSON(req.GetConditions()),
		CombinationLogic:     textFromString(req.GetCombinationLogic()),
		LastTriggered:        pgtype.Timestamptz{},
		// Buy/Sell labels are intentionally never persisted: alerts are signals,
		// not trade directions. Any client-supplied action is dropped here.
		Action:               textFromString(""),
		Timeframe:            textFromString(req.GetTimeframe()),
		Exchange:             textFromString(exchange),
		Country:              textFromString(country),
		Ratio:                textFromString(req.GetRatio()),
		IsRatio:              pgtype.Bool{Bool: req.GetIsRatio(), Valid: true},
		MultiTimeframeParams: structToJSON(req.GetMultiTimeframeParams()),
		MixedTimeframeParams: structToJSON(req.GetMixedTimeframeParams()),
		RawPayload:           structToJSON(req.GetRawPayload()),
		TriggerOnChange:      req.GetTriggerOnChange(),
		RepeatWithinDay:      req.GetRepeatWithinDay(),
	}

	alert, err := db.New(conn).CreateAlert(ctx, params)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to create alert: %v", err)
	}

	return &alertv1.CreateAlertResponse{Alert: dbAlertToProto(alert)}, nil
}

func (s *Server) UpdateAlert(ctx context.Context, req *alertv1.UpdateAlertRequest) (*alertv1.UpdateAlertResponse, error) {
	if req.GetAlertId() == "" {
		return nil, status.Error(codes.InvalidArgument, "alert_id is required")
	}

	alertID, err := parseUUID(req.GetAlertId())
	if err != nil {
		return nil, status.Errorf(codes.InvalidArgument, "invalid alert_id: %v", err)
	}

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	// Re-resolve the exchange from the ticker's listing (see listing.go), so an
	// edit fixes a blank or stale exchange and follows a changed ticker. Unlike
	// CreateAlert, an unresolvable ticker doesn't block the edit.
	exchange, country, _, err := resolveAlertListing(ctx, db.New(conn),
		alertListingTicker(req.GetIsRatio(), req.GetTicker(), req.GetTicker1()),
		req.GetExchange(), req.GetCountry())
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to resolve exchange: %v", err)
	}

	params := db.UpdateAlertParams{
		AlertID:              alertID,
		Name:                 req.GetName(),
		StockName:            textFromString(req.GetStockName()),
		Ticker:               textFromString(req.GetTicker()),
		Ticker1:              textFromString(req.GetTicker1()),
		Ticker2:              textFromString(req.GetTicker2()),
		Conditions:           structToJSON(req.GetConditions()),
		CombinationLogic:     textFromString(req.GetCombinationLogic()),
		// Buy/Sell labels are intentionally never persisted — see CreateAlert.
		Action:               textFromString(""),
		Timeframe:            textFromString(req.GetTimeframe()),
		Exchange:             textFromString(exchange),
		Country:              textFromString(country),
		Ratio:                textFromString(req.GetRatio()),
		IsRatio:              pgtype.Bool{Bool: req.GetIsRatio(), Valid: true},
		MultiTimeframeParams: structToJSON(req.GetMultiTimeframeParams()),
		MixedTimeframeParams: structToJSON(req.GetMixedTimeframeParams()),
		RawPayload:           structToJSON(req.GetRawPayload()),
		// Optional field: absent → NULL → the query keeps the stored value, so
		// a client that doesn't send it can't reset alert-once mode.
		TriggerOnChange: optionalBool(req.TriggerOnChange),
		// Likewise: absent keeps an hourly alert's choice to fire again within the day.
		RepeatWithinDay: optionalBool(req.RepeatWithinDay),
	}

	alert, err := db.New(conn).UpdateAlert(ctx, params)
	if err != nil {
		if err == pgx.ErrNoRows {
			return nil, status.Error(codes.NotFound, "alert not found")
		}
		return nil, status.Errorf(codes.Internal, "failed to update alert: %v", err)
	}

	return &alertv1.UpdateAlertResponse{Alert: dbAlertToProto(alert)}, nil
}

func (s *Server) DeleteAlert(ctx context.Context, req *alertv1.DeleteAlertRequest) (*alertv1.DeleteAlertResponse, error) {
	if req.GetAlertId() == "" {
		return nil, status.Error(codes.InvalidArgument, "alert_id is required")
	}

	alertID, err := parseUUID(req.GetAlertId())
	if err != nil {
		return nil, status.Errorf(codes.InvalidArgument, "invalid alert_id: %v", err)
	}

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	err = db.New(conn).DeleteAlert(ctx, alertID)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to delete alert: %v", err)
	}

	return &alertv1.DeleteAlertResponse{}, nil
}

// pausedFilterOf reads a request's paused_filter: "paused", "running", or ""
// (both) for anything else, so an unknown word never hides alerts.
func pausedFilterOf(v string) string {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "paused":
		return "paused"
	case "running":
		return "running"
	}
	return ""
}

// maxPauseIDs bounds one SetAlertsPaused call.
const maxPauseIDs = 5000

// SetAlertsPaused pauses or resumes the alerts named. A paused alert keeps its
// definition and history; the checker doesn't load it (the scheduler's alert
// query), so nothing is evaluated or sent until it is resumed. An id that
// names no alert is answered in not_found, and changes nothing else.
func (s *Server) SetAlertsPaused(ctx context.Context, req *alertv1.SetAlertsPausedRequest) (*alertv1.SetAlertsPausedResponse, error) {
	ids := req.GetAlertIds()
	if len(ids) == 0 {
		return &alertv1.SetAlertsPausedResponse{}, nil
	}
	if len(ids) > maxPauseIDs {
		return nil, status.Errorf(codes.InvalidArgument, "at most %d alerts in one call (got %d)", maxPauseIDs, len(ids))
	}
	uuids, asked, err := pauseIDs(ids)
	if err != nil {
		return nil, status.Error(codes.InvalidArgument, err.Error())
	}

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	q := db.New(conn)
	existing, err := q.ExistingAlertIDs(ctx, uuids)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to read alerts: %v", err)
	}
	found := make([]string, 0, len(existing))
	for _, u := range existing {
		found = append(found, uuidToString(u))
	}
	changed, err := q.SetAlertsPaused(ctx, db.SetAlertsPausedParams{Paused: req.GetPaused(), AlertIds: uuids})
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to set paused: %v", err)
	}
	return &alertv1.SetAlertsPausedResponse{ChangedCount: int32(changed), NotFound: missingIDs(asked, found)}, nil
}

// pauseIDs parses a request's ids, each once, in the order asked. One that
// isn't a UUID refuses the whole call: nothing is half done.
func pauseIDs(ids []string) (uuids []pgtype.UUID, asked []string, err error) {
	seen := make(map[string]bool, len(ids))
	for _, id := range ids {
		u, perr := parseUUID(id)
		if perr != nil {
			return nil, nil, fmt.Errorf("invalid alert_id %q: %v", id, perr)
		}
		key := uuidToString(u)
		if seen[key] {
			continue
		}
		seen[key] = true
		uuids = append(uuids, u)
		asked = append(asked, key)
	}
	return uuids, asked, nil
}

// missingIDs returns the asked ids that aren't among the found ones, in the
// order asked.
func missingIDs(asked, found []string) []string {
	have := make(map[string]bool, len(found))
	for _, id := range found {
		have[id] = true
	}
	var out []string
	for _, id := range asked {
		if !have[id] {
			out = append(out, id)
		}
	}
	return out
}

func (s *Server) BulkDeleteAlerts(ctx context.Context, req *alertv1.BulkDeleteAlertsRequest) (*alertv1.BulkDeleteAlertsResponse, error) {
	if len(req.GetAlertIds()) == 0 {
		return &alertv1.BulkDeleteAlertsResponse{DeletedCount: 0}, nil
	}

	uuids := make([]pgtype.UUID, 0, len(req.GetAlertIds()))
	for _, id := range req.GetAlertIds() {
		u, err := parseUUID(id)
		if err != nil {
			return nil, status.Errorf(codes.InvalidArgument, "invalid alert_id %q: %v", id, err)
		}
		uuids = append(uuids, u)
	}

	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	deleted, err := db.New(conn).BulkDeleteAlerts(ctx, uuids)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to bulk delete alerts: %v", err)
	}

	return &alertv1.BulkDeleteAlertsResponse{DeletedCount: int32(deleted)}, nil
}

func (s *Server) BulkUpdateLastTriggered(ctx context.Context, req *alertv1.BulkUpdateLastTriggeredRequest) (*alertv1.BulkUpdateLastTriggeredResponse, error) {
	conn, err := s.pool.Acquire(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to acquire connection: %v", err)
	}
	defer conn.Release()

	tx, err := conn.Begin(ctx)
	if err != nil {
		return nil, status.Errorf(codes.Internal, "failed to begin transaction: %v", err)
	}
	defer tx.Rollback(ctx)

	q := db.New(tx)
	var updatedCount int32
	for _, trigger := range req.GetTriggers() {
		alertID, err := parseUUID(trigger.GetAlertId())
		if err != nil {
			return nil, status.Errorf(codes.InvalidArgument, "invalid alert_id %q: %v", trigger.GetAlertId(), err)
		}

		ts := pgtype.Timestamptz{}
		if trigger.GetLastTriggered() != nil {
			ts = pgtype.Timestamptz{
				Time:  trigger.GetLastTriggered().AsTime(),
				Valid: true,
			}
		}

		err = q.BulkUpdateLastTriggered(ctx, db.BulkUpdateLastTriggeredParams{
			AlertID:       alertID,
			LastTriggered: ts,
		})
		if err != nil {
			return nil, status.Errorf(codes.Internal, "failed to update alert %q: %v", trigger.GetAlertId(), err)
		}
		updatedCount++
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, status.Errorf(codes.Internal, "failed to commit transaction: %v", err)
	}

	return &alertv1.BulkUpdateLastTriggeredResponse{UpdatedCount: updatedCount}, nil
}

// --- Conversion helpers ---

func dbAlertToProto(a db.Alert) *alertv1.Alert {
	alert := &alertv1.Alert{
		AlertId:          uuidToString(a.AlertID),
		Name:             a.Name,
		StockName:        a.StockName.String,
		Ticker:           a.Ticker.String,
		Ticker1:          a.Ticker1.String,
		Ticker2:          a.Ticker2.String,
		CombinationLogic: a.CombinationLogic.String,
		Action:           a.Action.String,
		Timeframe:        a.Timeframe.String,
		Exchange:         a.Exchange.String,
		Country:          a.Country.String,
		Ratio:            a.Ratio.String,
		IsRatio:          a.IsRatio.Bool,
		TriggerOnChange:  a.TriggerOnChange,
		Paused:           a.Paused,
		RepeatWithinDay:  a.RepeatWithinDay,
	}

	if a.LastTriggered.Valid {
		alert.LastTriggered = timestamppb.New(a.LastTriggered.Time)
	}
	if a.CreatedAt.Valid {
		alert.CreatedAt = timestamppb.New(a.CreatedAt.Time)
	}
	if a.UpdatedAt.Valid {
		alert.UpdatedAt = timestamppb.New(a.UpdatedAt.Time)
	}

	alert.Conditions = jsonToStruct(a.Conditions)
	alert.MultiTimeframeParams = jsonToStruct(a.MultiTimeframeParams)
	alert.MixedTimeframeParams = jsonToStruct(a.MixedTimeframeParams)
	alert.RawPayload = jsonToStruct(a.RawPayload)

	return alert
}

// optionalBool maps a proto3 `optional bool` to a nullable pgtype.Bool:
// nil (field absent) → NULL, otherwise the value.
func optionalBool(b *bool) pgtype.Bool {
	if b == nil {
		return pgtype.Bool{}
	}
	return pgtype.Bool{Bool: *b, Valid: true}
}

func parseUUID(s string) (pgtype.UUID, error) {
	var u pgtype.UUID
	err := u.Scan(s)
	if err != nil {
		return u, fmt.Errorf("invalid UUID %q: %w", s, err)
	}
	return u, nil
}

func uuidToString(u pgtype.UUID) string {
	if !u.Valid {
		return ""
	}
	b := u.Bytes
	return fmt.Sprintf("%08x-%04x-%04x-%04x-%012x",
		b[0:4], b[4:6], b[6:8], b[8:10], b[10:16])
}

func textFromString(s string) pgtype.Text {
	if s == "" {
		return pgtype.Text{}
	}
	return pgtype.Text{String: s, Valid: true}
}

func structToJSON(s *structpb.Struct) []byte {
	if s == nil {
		return nil
	}
	b, err := json.Marshal(s.AsMap())
	if err != nil {
		return nil
	}
	return b
}

func jsonToStruct(b []byte) *structpb.Struct {
	if len(b) == 0 {
		return nil
	}
	var m map[string]any
	if err := json.Unmarshal(b, &m); err != nil {
		// JSON may be stored as an array (e.g. legacy or alternate format); wrap so we still return a Struct.
		var arr []any
		if arrErr := json.Unmarshal(b, &arr); arrErr != nil {
			return nil
		}
		m = map[string]any{"conditions": arr}
	}
	s, err := structpb.NewStruct(m)
	if err != nil {
		return nil
	}
	return s
}
