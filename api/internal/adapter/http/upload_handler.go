package httpapi

import (
	"errors"
	"fmt"
	"log/slog"
	"net/http"

	"github.com/cooktube/api/internal/domain"
	"github.com/cooktube/api/internal/service"
)

type UploadHandler struct {
	media  *service.MediaService
	logger *slog.Logger
}

func NewUploadHandler(media *service.MediaService, logger *slog.Logger) *UploadHandler {
	return &UploadHandler{
		media:  media,
		logger: logger,
	}
}

// UploadRecipeImage handles POST /api/v1/uploads/recipe-image using multipart/form-data (field "file").
func (h *UploadHandler) UploadRecipeImage(w http.ResponseWriter, r *http.Request) {
	userID, ok := UserIDFromContext(r.Context())
	if !ok {
		writeError(w, h.logger, domain.ErrUnauthorized)
		return
	}
	if h.media == nil {
		writeError(w, h.logger, fmt.Errorf("media upload service is not configured"))
		return
	}

	maxBodyBytes := h.media.MaxUploadBytes() + (1 << 20) // extra 1 MiB for multipart headers
	r.Body = http.MaxBytesReader(w, r.Body, maxBodyBytes)

	if err := r.ParseMultipartForm(h.media.MaxUploadBytes()); err != nil {
		var maxBytesErr *http.MaxBytesError
		if errors.As(err, &maxBytesErr) {
			maxMB := h.media.MaxUploadBytes() / (1 << 20)
			if maxMB < 1 {
				maxMB = 1
			}
			writeError(w, h.logger, domain.NewValidationError(map[string]string{
				"file": fmt.Sprintf("image exceeds maximum size of %d MB", maxMB),
			}))
			return
		}
		writeError(w, h.logger, domain.NewValidationError(map[string]string{
			"file": "expected multipart/form-data upload with a 'file' field",
		}))
		return
	}
	if r.MultipartForm != nil {
		defer func() { _ = r.MultipartForm.RemoveAll() }()
	}

	file, _, err := r.FormFile("file")
	if err != nil {
		writeError(w, h.logger, domain.NewValidationError(map[string]string{
			"file": "image file field 'file' is required",
		}))
		return
	}
	defer func() { _ = file.Close() }()

	uploaded, err := h.media.UploadRecipeCover(r.Context(), userID, file)
	if err != nil {
		writeError(w, h.logger, err)
		return
	}

	writeJSON(w, http.StatusCreated, uploaded)
}
