package main

import (
	"context"
	"strings"
	"unicode/utf8"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
	"google.golang.org/protobuf/types/known/timestamppb"

	inboxv1 "stockalert/gen/go/inbox/v1"
	"stockalert/inbox"
)

// Limits on one nightly screen's result. viz sends fewer (its
// server/alerts/inboxPost.ts); these keep a mistake there from storing a row
// the Inbox can't show.
const (
	maxScreenKeyLen   = 200
	maxScreenHits     = 100
	maxScreenSubjects = 5000
	maxScreenFieldLen = 300
)

// PostScreenResult stores what one of viz's nightly screens newly found, once
// per key, for "All alerts" and the channels with a screen rule for it.
func (s *InboxServer) PostScreenResult(ctx context.Context, req *inboxv1.PostScreenResultRequest) (*inboxv1.PostScreenResultResponse, error) {
	key, res, err := parseScreenResult(req)
	if err != nil {
		return nil, err
	}
	id, added, err := s.store.WriteScreen(ctx, key, res)
	if err != nil {
		return nil, inboxInternal("store screen result", err)
	}
	return &inboxv1.PostScreenResultResponse{NotificationId: id, AlreadyPosted: !added}, nil
}

// parseScreenResult checks a request and turns it into the stored payload.
func parseScreenResult(req *inboxv1.PostScreenResultRequest) (string, inbox.ScreenResult, error) {
	bad := func(format string, args ...any) (string, inbox.ScreenResult, error) {
		return "", inbox.ScreenResult{}, status.Errorf(codes.InvalidArgument, format, args...)
	}
	key := strings.TrimSpace(req.GetKey())
	if key == "" || len(key) > maxScreenKeyLen {
		return bad("key is required, up to %d characters", maxScreenKeyLen)
	}
	r := req.GetResult()
	if r == nil {
		return bad("result is required")
	}
	if r.GetScreenId() <= 0 {
		return bad("screen_id is required")
	}
	name := clip(r.GetName())
	if name == "" {
		return bad("name is required")
	}
	// A page of viz: anything else would send a click on the card off the app.
	route := strings.TrimSpace(r.GetRoute())
	if !strings.HasPrefix(route, "/") || strings.HasPrefix(route, "//") || len(route) > maxScreenFieldLen {
		return bad("route %q must be a page of viz, like /ma-slope", r.GetRoute())
	}
	if len(r.GetHits()) == 0 {
		return bad("at least one hit is required")
	}
	if len(r.GetHits()) > maxScreenHits || len(r.GetSubjects()) > maxScreenSubjects {
		return bad("at most %d hits and %d subjects", maxScreenHits, maxScreenSubjects)
	}
	out := inbox.ScreenResult{
		ScreenID: r.GetScreenId(),
		RunID:    r.GetRunId(),
		Name:     name,
		Kind:     clip(r.GetKind()),
		Route:    route,
		NewCount: max(r.GetNewCount(), int32(len(r.GetHits()))),
		Hits:     make([]inbox.ScreenHit, len(r.GetHits())),
		Subjects: make([]string, 0, len(r.GetSubjects())),
		DataDate: clip(r.GetDataDate()),
	}
	if t := r.GetRanAt(); t != nil {
		out.RanAt = t.AsTime()
	}
	for i, h := range r.GetHits() {
		subject := clip(h.GetSubject())
		if subject == "" {
			return bad("hit %d has no subject", i+1)
		}
		out.Hits[i] = inbox.ScreenHit{
			Subject:   subject,
			Label:     clip(h.GetLabel()),
			Direction: min(max(h.GetDirection(), -1), 1),
			Date:      clip(h.GetDate()),
			Detail:    clip(h.GetDetail()),
		}
	}
	for _, sub := range r.GetSubjects() {
		if sub = clip(sub); sub != "" {
			out.Subjects = append(out.Subjects, sub)
		}
	}
	if len(out.Subjects) == 0 {
		for _, h := range out.Hits {
			out.Subjects = append(out.Subjects, h.Subject)
		}
	}
	return key, out, nil
}

// clip trims s and cuts it to maxScreenFieldLen characters.
func clip(s string) string {
	s = strings.TrimSpace(strings.ReplaceAll(strings.ToValidUTF8(s, ""), "\x00", "")) // jsonb takes neither
	if utf8.RuneCountInString(s) <= maxScreenFieldLen {
		return s
	}
	return string([]rune(s)[:maxScreenFieldLen-1]) + "…"
}

func toProtoScreenResult(r inbox.ScreenResult) *inboxv1.InboxScreenResult {
	out := &inboxv1.InboxScreenResult{
		ScreenId: r.ScreenID,
		RunId:    r.RunID,
		Name:     r.Name,
		Kind:     r.Kind,
		Route:    r.Route,
		NewCount: r.NewCount,
		Hits:     make([]*inboxv1.InboxScreenHit, len(r.Hits)),
		Subjects: append([]string{}, r.Subjects...),
		DataDate: r.DataDate,
	}
	if !r.RanAt.IsZero() {
		out.RanAt = timestamppb.New(r.RanAt)
	}
	for i, h := range r.Hits {
		out.Hits[i] = &inboxv1.InboxScreenHit{Subject: h.Subject, Label: h.Label, Direction: h.Direction, Date: h.Date, Detail: h.Detail}
	}
	return out
}
