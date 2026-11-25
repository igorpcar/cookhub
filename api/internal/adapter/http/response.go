package httpapi

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strconv"

	"github.com/cooktube/api/internal/domain"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
)

const maxJSONBodyBytes = 1 << 20 // 1 MiB

type errorEnvelope struct {
	Error errorBody `json:"error"`
}

type errorBody struct {
	Code    string            `json:"code"`
	Message string            `json:"message"`
	Fields  map[string]string `json:"fields,omitempty"`
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if payload == nil {
		return
	}
	_ = json.NewEncoder(w).Encode(payload)
}

func writeError(w http.ResponseWriter, logger *slog.Logger, err error) {
	var valErr *domain.ValidationError
	switch {
	case errors.As(err, &valErr):
		writeJSON(w, http.StatusUnprocessableEntity, errorEnvelope{
			Error: errorBody{
				Code:    "validation_error",
				Message: "request validation failed",
				Fields:  valErr.Fields,
			},
		})
	case errors.Is(err, domain.ErrInvalidInput):
		writeJSON(w, http.StatusBadRequest, errorEnvelope{
			Error: errorBody{Code: "invalid_input", Message: err.Error()},
		})
	case errors.Is(err, domain.ErrUnauthorized):
		writeJSON(w, http.StatusUnauthorized, errorEnvelope{
			Error: errorBody{Code: "unauthorized", Message: "invalid or missing authentication credentials"},
		})
	case errors.Is(err, domain.ErrForbidden):
		writeJSON(w, http.StatusForbidden, errorEnvelope{
			Error: errorBody{Code: "forbidden", Message: "you do not have permission to perform this action"},
		})
	case errors.Is(err, domain.ErrNotFound):
		writeJSON(w, http.StatusNotFound, errorEnvelope{
			Error: errorBody{Code: "not_found", Message: "requested resource was not found"},
		})
	case errors.Is(err, domain.ErrConflict):
		writeJSON(w, http.StatusConflict, errorEnvelope{
			Error: errorBody{Code: "conflict", Message: "resource already exists"},
		})
	case errors.Is(err, domain.ErrYouTubePlaylistNotFound):
		writeJSON(w, http.StatusNotFound, errorEnvelope{
			Error: errorBody{Code: "youtube_playlist_not_found", Message: "youtube playlist was not found or is not public"},
		})
	case errors.Is(err, domain.ErrYouTubeUnavailable):
		if logger != nil {
			logger.Error("youtube upstream error", slog.Any("error", err))
		}
		writeJSON(w, http.StatusBadGateway, errorEnvelope{
			Error: errorBody{Code: "youtube_unavailable", Message: "failed to communicate with YouTube API"},
		})
	default:
		if logger != nil {
			logger.Error("internal server error", slog.Any("error", err))
		}
		writeJSON(w, http.StatusInternalServerError, errorEnvelope{
			Error: errorBody{Code: "internal_error", Message: "an unexpected error occurred"},
		})
	}
}

func decodeJSON(w http.ResponseWriter, r *http.Request, dst any) error {
	r.Body = http.MaxBytesReader(w, r.Body, maxJSONBodyBytes)
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()

	if err := dec.Decode(dst); err != nil {
		if errors.Is(err, io.EOF) {
			return domain.NewValidationError(map[string]string{"body": "request body is required"})
		}
		return domain.NewValidationError(map[string]string{"body": "invalid JSON payload: " + err.Error()})
	}
	if dec.More() {
		return domain.NewValidationError(map[string]string{"body": "request body must contain a single JSON object"})
	}
	return nil
}

func parseUUIDParam(r *http.Request, name string) (uuid.UUID, error) {
	raw := chi.URLParam(r, name)
	id, err := uuid.Parse(raw)
	if err != nil {
		return uuid.Nil, domain.NewValidationError(map[string]string{
			name: "must be a valid UUID",
		})
	}
	return id, nil
}

func parsePageQuery(r *http.Request) domain.PageRequest {
	q := r.URL.Query()
	page, _ := strconv.Atoi(q.Get("page"))
	pageSize, _ := strconv.Atoi(q.Get("page_size"))
	return domain.PageRequest{
		Page:     page,
		PageSize: pageSize,
	}.Normalize()
}
