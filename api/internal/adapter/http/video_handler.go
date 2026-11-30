package httpapi

import (
	"log/slog"
	"net/http"
	"strconv"
	"strings"

	"github.com/cooktube/api/internal/domain"
	"github.com/cooktube/api/internal/service"
	"github.com/google/uuid"
)

func parseVideoOrder(raw string) (domain.VideoOrder, error) {
	trimmed := strings.ToLower(strings.TrimSpace(raw))
	switch trimmed {
	case "", string(domain.VideoOrderAsc):
		return domain.VideoOrderAsc, nil
	case string(domain.VideoOrderDesc):
		return domain.VideoOrderDesc, nil
	default:
		return "", domain.NewValidationError(map[string]string{
			"order": "must be 'asc' or 'desc'",
		})
	}
}

type VideoHandler struct {
	playlists *service.PlaylistService
	logger    *slog.Logger
}

func NewVideoHandler(playlists *service.PlaylistService, logger *slog.Logger) *VideoHandler {
	return &VideoHandler{playlists: playlists, logger: logger}
}

// List handles GET /api/v1/videos with pagination and optional playlist_id, q, include_removed filters.
func (h *VideoHandler) List(w http.ResponseWriter, r *http.Request) {
	userID, ok := UserIDFromContext(r.Context())
	if !ok {
		writeError(w, h.logger, domain.ErrUnauthorized)
		return
	}

	q := r.URL.Query()
	var playlistID *uuid.UUID
	if rawPID := q.Get("playlist_id"); rawPID != "" {
		parsed, err := uuid.Parse(rawPID)
		if err != nil {
			writeError(w, h.logger, domain.NewValidationError(map[string]string{
				"playlist_id": "must be a valid UUID",
			}))
			return
		}
		playlistID = &parsed
	}

	order, err := parseVideoOrder(q.Get("order"))
	if err != nil {
		writeError(w, h.logger, err)
		return
	}

	includeRemoved, _ := strconv.ParseBool(q.Get("include_removed"))
	excludeInRecipes, _ := strconv.ParseBool(q.Get("exclude_in_recipes"))

	res, err := h.playlists.ListVideos(r.Context(), userID, domain.VideoFilter{
		PlaylistID:       playlistID,
		Query:            q.Get("q"),
		IncludeRemoved:   includeRemoved,
		ExcludeInRecipes: excludeInRecipes,
		Order:            order,
		Page:             parsePageQuery(r),
	})
	if err != nil {
		writeError(w, h.logger, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

// ListByPlaylist handles GET /api/v1/playlists/{id}/videos with pagination.
func (h *VideoHandler) ListByPlaylist(w http.ResponseWriter, r *http.Request) {
	userID, ok := UserIDFromContext(r.Context())
	if !ok {
		writeError(w, h.logger, domain.ErrUnauthorized)
		return
	}

	playlistID, err := parseUUIDParam(r, "id")
	if err != nil {
		writeError(w, h.logger, err)
		return
	}

	q := r.URL.Query()
	order, err := parseVideoOrder(q.Get("order"))
	if err != nil {
		writeError(w, h.logger, err)
		return
	}
	includeRemoved, _ := strconv.ParseBool(q.Get("include_removed"))
	excludeInRecipes, _ := strconv.ParseBool(q.Get("exclude_in_recipes"))

	res, err := h.playlists.ListVideos(r.Context(), userID, domain.VideoFilter{
		PlaylistID:       &playlistID,
		Query:            q.Get("q"),
		IncludeRemoved:   includeRemoved,
		ExcludeInRecipes: excludeInRecipes,
		Order:            order,
		Page:             parsePageQuery(r),
	})
	if err != nil {
		writeError(w, h.logger, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}
