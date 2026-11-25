package service

import (
	"bytes"
	"context"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"io"
	"net/http"
	"strings"

	"github.com/cooktube/api/internal/domain"
	"github.com/cooktube/api/internal/port"
	"github.com/google/uuid"
)

const (
	defaultMaxUploadBytes int64 = 5 << 20 // 5 MiB
	maxImageDimension           = 8000
	jpegQuality                 = 88
)

// UploadedMedia represents the metadata returned after storing an uploaded asset.
type UploadedMedia struct {
	ImageURL    string `json:"image_url"`
	StorageKey  string `json:"storage_key"`
	ContentType string `json:"content_type"`
	Size        int64  `json:"size"`
}

// MediaService validates, sanitizes, and stores user-uploaded media files.
type MediaService struct {
	storage        port.MediaStorage
	maxUploadBytes int64
	publicPrefix   string
}

func NewMediaService(storage port.MediaStorage, maxUploadBytes int64, publicPrefix string) *MediaService {
	if maxUploadBytes <= 0 {
		maxUploadBytes = defaultMaxUploadBytes
	}
	prefix := strings.TrimRight(strings.TrimSpace(publicPrefix), "/")
	if prefix == "" {
		prefix = "/uploads"
	}
	return &MediaService{
		storage:        storage,
		maxUploadBytes: maxUploadBytes,
		publicPrefix:   prefix,
	}
}

// MaxUploadBytes returns the maximum allowed file size in bytes.
func (s *MediaService) MaxUploadBytes() int64 {
	return s.maxUploadBytes
}

// UploadRecipeCover validates and persists a single cover photo for a user's recipe.
func (s *MediaService) UploadRecipeCover(ctx context.Context, userID uuid.UUID, r io.Reader) (*UploadedMedia, error) {
	if s.storage == nil {
		return nil, fmt.Errorf("media storage is not configured")
	}

	raw, err := io.ReadAll(io.LimitReader(r, s.maxUploadBytes+1))
	if err != nil {
		return nil, fmt.Errorf("read image upload: %w", err)
	}
	if len(raw) == 0 {
		return nil, domain.NewValidationError(map[string]string{
			"file": "image file is required",
		})
	}
	if int64(len(raw)) > s.maxUploadBytes {
		maxMB := s.maxUploadBytes / (1 << 20)
		if maxMB < 1 {
			maxMB = 1
		}
		return nil, domain.NewValidationError(map[string]string{
			"file": fmt.Sprintf("image exceeds maximum size of %d MB", maxMB),
		})
	}

	contentType := detectImageContentType(raw)
	var (
		ext     string
		payload []byte
	)

	switch contentType {
	case "image/jpeg":
		ext = ".jpg"
		payload, err = sanitizeRasterImage(raw, contentType)
		if err != nil {
			return nil, domain.NewValidationError(map[string]string{
				"file": err.Error(),
			})
		}
	case "image/png":
		ext = ".png"
		payload, err = sanitizeRasterImage(raw, contentType)
		if err != nil {
			return nil, domain.NewValidationError(map[string]string{
				"file": err.Error(),
			})
		}
	case "image/webp":
		ext = ".webp"
		payload = raw
	default:
		return nil, domain.NewValidationError(map[string]string{
			"file": "unsupported image format; allowed formats: JPEG, PNG, WebP",
		})
	}

	key := fmt.Sprintf("recipes/%s/%s%s", userID.String(), uuid.New().String(), ext)
	publicURL, err := s.storage.Save(ctx, key, bytes.NewReader(payload), contentType, int64(len(payload)))
	if err != nil {
		return nil, err
	}

	return &UploadedMedia{
		ImageURL:    publicURL,
		StorageKey:  key,
		ContentType: contentType,
		Size:        int64(len(payload)),
	}, nil
}

// DeleteOwnedRecipeCover deletes a stored cover image only if its URL belongs to this user's uploads.
func (s *MediaService) DeleteOwnedRecipeCover(ctx context.Context, userID uuid.UUID, imageURL string) error {
	if s.storage == nil {
		return nil
	}
	key, ok := s.extractOwnedRecipeKey(userID, imageURL)
	if !ok {
		return nil
	}
	return s.storage.Delete(ctx, key)
}

func (s *MediaService) extractOwnedRecipeKey(userID uuid.UUID, imageURL string) (string, bool) {
	trimmed := strings.TrimSpace(imageURL)
	prefix := s.publicPrefix + "/"
	if !strings.HasPrefix(trimmed, prefix) {
		return "", false
	}
	key := strings.TrimPrefix(trimmed, prefix)
	expectedUserPrefix := "recipes/" + userID.String() + "/"
	if !strings.HasPrefix(key, expectedUserPrefix) {
		return "", false
	}
	return key, true
}

func detectImageContentType(raw []byte) string {
	sniffLen := len(raw)
	if sniffLen > 512 {
		sniffLen = 512
	}
	detected := http.DetectContentType(raw[:sniffLen])
	if detected == "image/jpeg" || detected == "image/png" || detected == "image/webp" {
		return detected
	}
	// Extra explicit check for RIFF....WEBP magic bytes.
	if len(raw) >= 12 && string(raw[:4]) == "RIFF" && string(raw[8:12]) == "WEBP" {
		return "image/webp"
	}
	return detected
}

// sanitizeRasterImage decodes and re-encodes JPEG/PNG to verify integrity and strip EXIF metadata.
func sanitizeRasterImage(raw []byte, contentType string) ([]byte, error) {
	cfg, _, err := image.DecodeConfig(bytes.NewReader(raw))
	if err != nil {
		return nil, fmt.Errorf("invalid or corrupted image file")
	}
	if cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width > maxImageDimension || cfg.Height > maxImageDimension {
		return nil, fmt.Errorf("image dimensions must be within %dx%d pixels", maxImageDimension, maxImageDimension)
	}

	img, _, err := image.Decode(bytes.NewReader(raw))
	if err != nil {
		return nil, fmt.Errorf("invalid or corrupted image file")
	}

	var buf bytes.Buffer
	switch contentType {
	case "image/jpeg":
		if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: jpegQuality}); err != nil {
			return nil, fmt.Errorf("failed to process JPEG image")
		}
	case "image/png":
		enc := png.Encoder{CompressionLevel: png.BestSpeed}
		if err := enc.Encode(&buf, img); err != nil {
			return nil, fmt.Errorf("failed to process PNG image")
		}
	default:
		return raw, nil
	}

	return buf.Bytes(), nil
}
