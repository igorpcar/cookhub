package httpapi

import (
	"log/slog"
	"net/http"

	"github.com/cookhub/api/internal/domain"
	"github.com/cookhub/api/internal/service"
)

type PlaylistHandler struct {
	playlists *service.PlaylistService
	logger    *slog.Logger
}

func NewPlaylistHandler(playlists *service.PlaylistService, logger *slog.Logger) *PlaylistHandler {
	return &PlaylistHandler{playlists: playlists, logger: logger}
}

type addPlaylistRequest struct {
	URL     string `json:"url"`
	SyncNow *bool  `json:"sync_now"`
}

func (h *PlaylistHandler) Create(w http.ResponseWriter, r *http.Request) {
	userID, ok := UserIDFromContext(r.Context())
	if !ok {
		writeError(w, h.logger, domain.ErrUnauthorized)
		return
	}

	var req addPlaylistRequest
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, h.logger, err)
		return
	}

	// Sync immediately by default so the user gets videos right away when adding a playlist.
	syncNow := true
	if req.SyncNow != nil {
		syncNow = *req.SyncNow
	}

	result, err := h.playlists.AddPlaylist(r.Context(), userID, service.AddPlaylistInput{
		URL:     req.URL,
		SyncNow: syncNow,
	})
	if err != nil {
		writeError(w, h.logger, err)
		return
	}
	writeJSON(w, http.StatusCreated, result)
}

func (h *PlaylistHandler) List(w http.ResponseWriter, r *http.Request) {
	userID, ok := UserIDFromContext(r.Context())
	if !ok {
		writeError(w, h.logger, domain.ErrUnauthorized)
		return
	}

	items, err := h.playlists.ListPlaylists(r.Context(), userID)
	if err != nil {
		writeError(w, h.logger, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (h *PlaylistHandler) GetByID(w http.ResponseWriter, r *http.Request) {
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

	playlist, err := h.playlists.GetPlaylist(r.Context(), userID, playlistID)
	if err != nil {
		writeError(w, h.logger, err)
		return
	}
	writeJSON(w, http.StatusOK, playlist)
}

func (h *PlaylistHandler) Sync(w http.ResponseWriter, r *http.Request) {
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

	result, err := h.playlists.SyncPlaylist(r.Context(), userID, playlistID)
	if err != nil {
		writeError(w, h.logger, err)
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func (h *PlaylistHandler) Delete(w http.ResponseWriter, r *http.Request) {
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

	if err := h.playlists.DeletePlaylist(r.Context(), userID, playlistID); err != nil {
		writeError(w, h.logger, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
