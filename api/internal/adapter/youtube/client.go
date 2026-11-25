package youtube

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/cooktube/api/internal/domain"
	"github.com/cooktube/api/internal/port"
)

const defaultBaseURL = "https://www.googleapis.com/youtube/v3"

// Client interacts with the official YouTube Data API v3 using an API Key.
type Client struct {
	apiKey     string
	baseURL    string
	httpClient *http.Client
}

// NewClient constructs a YouTube Data API v3 client.
func NewClient(apiKey string, httpClient *http.Client) *Client {
	if httpClient == nil {
		httpClient = &http.Client{Timeout: 15 * time.Second}
	}
	return &Client{
		apiKey:     strings.TrimSpace(apiKey),
		baseURL:    defaultBaseURL,
		httpClient: httpClient,
	}
}

// WithBaseURL overrides the YouTube API base URL (useful for httptest servers).
func (c *Client) WithBaseURL(baseURL string) *Client {
	c.baseURL = strings.TrimRight(baseURL, "/")
	return c
}

// FetchPlaylist loads playlist metadata and iterates through all pages of playlistItems.
func (c *Client) FetchPlaylist(ctx context.Context, youtubePlaylistID string) (*port.RemotePlaylist, error) {
	if c.apiKey == "" {
		return nil, fmt.Errorf("%w: YOUTUBE_API_KEY is not configured", domain.ErrYouTubeUnavailable)
	}

	meta, err := c.fetchPlaylistMetadata(ctx, youtubePlaylistID)
	if err != nil {
		return nil, err
	}

	videos, err := c.fetchPlaylistItems(ctx, youtubePlaylistID)
	if err != nil {
		return nil, err
	}
	meta.Videos = videos
	return meta, nil
}

func (c *Client) fetchPlaylistMetadata(ctx context.Context, playlistID string) (*port.RemotePlaylist, error) {
	params := url.Values{
		"part": {"snippet"},
		"id":   {playlistID},
		"key":  {c.apiKey},
	}
	endpoint := fmt.Sprintf("%s/playlists?%s", c.baseURL, params.Encode())

	var payload ytPlaylistListResponse
	if err := c.getJSON(ctx, endpoint, &payload); err != nil {
		return nil, err
	}
	if len(payload.Items) == 0 {
		return nil, domain.ErrYouTubePlaylistNotFound
	}
	item := payload.Items[0]
	return &port.RemotePlaylist{
		YouTubePlaylistID: item.ID,
		Title:             item.Snippet.Title,
		Description:       item.Snippet.Description,
		ChannelTitle:      item.Snippet.ChannelTitle,
		ThumbnailURL:      pickBestThumbnail(item.Snippet.Thumbnails),
	}, nil
}

func (c *Client) fetchPlaylistItems(ctx context.Context, playlistID string) ([]port.RemoteVideo, error) {
	var all []port.RemoteVideo
	seen := make(map[string]struct{})
	pageToken := ""

	for {
		params := url.Values{
			"part":       {"snippet,contentDetails,status"},
			"playlistId": {playlistID},
			"maxResults": {"50"},
			"key":        {c.apiKey},
		}
		if pageToken != "" {
			params.Set("pageToken", pageToken)
		}
		endpoint := fmt.Sprintf("%s/playlistItems?%s", c.baseURL, params.Encode())

		var payload ytPlaylistItemListResponse
		if err := c.getJSON(ctx, endpoint, &payload); err != nil {
			return nil, err
		}

		for _, item := range payload.Items {
			videoID := item.ContentDetails.VideoID
			if videoID == "" {
				videoID = item.Snippet.ResourceID.VideoID
			}
			if videoID == "" {
				continue
			}
			// Skip private or deleted placeholders returned by YouTube API.
			if item.Status.PrivacyStatus == "private" || item.Snippet.Title == "Deleted video" || item.Snippet.Title == "Private video" {
				continue
			}
			// Avoid duplicate entries if the same video appears twice in a YouTube playlist.
			if _, dup := seen[videoID]; dup {
				continue
			}
			seen[videoID] = struct{}{}

			var publishedAt *time.Time
			rawPublished := item.ContentDetails.VideoPublishedAt
			if rawPublished == "" {
				rawPublished = item.Snippet.PublishedAt
			}
			if rawPublished != "" {
				if parsed, err := time.Parse(time.RFC3339, rawPublished); err == nil {
					publishedAt = &parsed
				}
			}

			channel := item.Snippet.VideoOwnerChannelTitle
			if channel == "" {
				channel = item.Snippet.ChannelTitle
			}

			all = append(all, port.RemoteVideo{
				YouTubeVideoID: videoID,
				Title:          item.Snippet.Title,
				Description:    item.Snippet.Description,
				ChannelTitle:   channel,
				ThumbnailURL:   pickBestThumbnail(item.Snippet.Thumbnails),
				VideoURL:       CanonicalVideoURL(videoID),
				Position:       item.Snippet.Position,
				PublishedAt:    publishedAt,
			})
		}

		if payload.NextPageToken == "" {
			break
		}
		pageToken = payload.NextPageToken
	}

	return all, nil
}

func (c *Client) getJSON(ctx context.Context, endpoint string, dst any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return fmt.Errorf("%w: build request: %v", domain.ErrYouTubeUnavailable, err)
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("%w: request failed: %v", domain.ErrYouTubeUnavailable, err)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return fmt.Errorf("%w: read response: %v", domain.ErrYouTubeUnavailable, err)
	}

	if resp.StatusCode == http.StatusNotFound {
		return domain.ErrYouTubePlaylistNotFound
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("%w: youtube api status %d: %s", domain.ErrYouTubeUnavailable, resp.StatusCode, strings.TrimSpace(string(body)))
	}

	if err := json.Unmarshal(body, dst); err != nil {
		return fmt.Errorf("%w: decode response: %v", domain.ErrYouTubeUnavailable, err)
	}
	return nil
}

func pickBestThumbnail(thumbs ytThumbnails) string {
	switch {
	case thumbs.Maxres.URL != "":
		return thumbs.Maxres.URL
	case thumbs.Standard.URL != "":
		return thumbs.Standard.URL
	case thumbs.High.URL != "":
		return thumbs.High.URL
	case thumbs.Medium.URL != "":
		return thumbs.Medium.URL
	default:
		return thumbs.Default.URL
	}
}

type ytThumb struct {
	URL string `json:"url"`
}

type ytThumbnails struct {
	Default  ytThumb `json:"default"`
	Medium   ytThumb `json:"medium"`
	High     ytThumb `json:"high"`
	Standard ytThumb `json:"standard"`
	Maxres   ytThumb `json:"maxres"`
}

type ytPlaylistListResponse struct {
	Items []struct {
		ID      string `json:"id"`
		Snippet struct {
			Title        string       `json:"title"`
			Description  string       `json:"description"`
			ChannelTitle string       `json:"channelTitle"`
			Thumbnails   ytThumbnails `json:"thumbnails"`
		} `json:"snippet"`
	} `json:"items"`
}

type ytPlaylistItemListResponse struct {
	NextPageToken string `json:"nextPageToken"`
	Items         []struct {
		Snippet struct {
			PublishedAt            string       `json:"publishedAt"`
			Title                  string       `json:"title"`
			Description            string       `json:"description"`
			ChannelTitle           string       `json:"channelTitle"`
			VideoOwnerChannelTitle string       `json:"videoOwnerChannelTitle"`
			Position               int          `json:"position"`
			Thumbnails             ytThumbnails `json:"thumbnails"`
			ResourceID             struct {
				VideoID string `json:"videoId"`
			} `json:"resourceId"`
		} `json:"snippet"`
		ContentDetails struct {
			VideoID          string `json:"videoId"`
			VideoPublishedAt string `json:"videoPublishedAt"`
		} `json:"contentDetails"`
		Status struct {
			PrivacyStatus string `json:"privacyStatus"`
		} `json:"status"`
	} `json:"items"`
}
