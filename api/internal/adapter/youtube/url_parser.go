package youtube

import (
	"fmt"
	"net/url"
	"regexp"
	"strings"

	"github.com/cooktube/api/internal/domain"
)

var validPlaylistIDRegex = regexp.MustCompile(`^[A-Za-z0-9_-]{10,64}$`)

// ExtractPlaylistID extracts a YouTube playlist ID from either a full YouTube URL
// (e.g. https://www.youtube.com/playlist?list=PL123... or watch?v=...&list=PL123...)
// or a raw playlist ID string.
func ExtractPlaylistID(raw string) (playlistID string, canonicalURL string, err error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", "", domain.NewValidationError(map[string]string{
			"url": "youtube playlist URL or ID is required",
		})
	}

	// If it looks like a URL, parse the "list" query parameter.
	if strings.Contains(trimmed, "://") || strings.Contains(trimmed, "youtube.com") || strings.Contains(trimmed, "youtu.be") {
		candidate := trimmed
		if !strings.Contains(candidate, "://") {
			candidate = "https://" + candidate
		}
		u, parseErr := url.Parse(candidate)
		if parseErr != nil {
			return "", "", domain.NewValidationError(map[string]string{
				"url": "invalid youtube playlist URL",
			})
		}
		host := strings.ToLower(u.Hostname())
		if !strings.HasSuffix(host, "youtube.com") && host != "youtu.be" {
			return "", "", domain.NewValidationError(map[string]string{
				"url": "URL must point to youtube.com or youtu.be",
			})
		}
		listID := strings.TrimSpace(u.Query().Get("list"))
		if !validPlaylistIDRegex.MatchString(listID) {
			return "", "", domain.NewValidationError(map[string]string{
				"url": "URL does not contain a valid YouTube playlist 'list' parameter",
			})
		}
		return listID, CanonicalPlaylistURL(listID), nil
	}

	// Otherwise, accept a raw playlist ID.
	if !validPlaylistIDRegex.MatchString(trimmed) {
		return "", "", domain.NewValidationError(map[string]string{
			"url": "invalid YouTube playlist URL or ID",
		})
	}
	return trimmed, CanonicalPlaylistURL(trimmed), nil
}

// CanonicalPlaylistURL returns the standard public YouTube playlist URL.
func CanonicalPlaylistURL(playlistID string) string {
	return fmt.Sprintf("https://www.youtube.com/playlist?list=%s", playlistID)
}

// CanonicalVideoURL returns the standard YouTube watch URL for a video ID.
func CanonicalVideoURL(videoID string) string {
	return fmt.Sprintf("https://www.youtube.com/watch?v=%s", videoID)
}
