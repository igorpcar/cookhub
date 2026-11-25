package youtube

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/cooktube/api/internal/domain"
)

func TestClientFetchPlaylistPaginationAndFiltering(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Query().Get("key") != "test-api-key" {
			http.Error(w, "bad key", http.StatusForbidden)
			return
		}
		switch r.URL.Path {
		case "/playlists":
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{
				"items": [{
					"id": "PL1234567890",
					"snippet": {
						"title": "Receitas Italianas",
						"description": "Massas e molhos",
						"channelTitle": "Chef Test",
						"thumbnails": {
							"default": {"url": "https://img/default.jpg"},
							"high": {"url": "https://img/high.jpg"}
						}
					}
				}]
			}`))
		case "/playlistItems":
			w.Header().Set("Content-Type", "application/json")
			if r.URL.Query().Get("pageToken") == "" {
				_, _ = w.Write([]byte(`{
					"nextPageToken": "PAGE_2",
					"items": [
						{
							"snippet": {
								"title": "Carbonara Original",
								"description": "Sem creme de leite",
								"videoOwnerChannelTitle": "Chef Roma",
								"position": 0,
								"thumbnails": {"high": {"url": "https://img/v1.jpg"}},
								"resourceId": {"videoId": "vid1"}
							},
							"contentDetails": {"videoId": "vid1", "videoPublishedAt": "2025-05-01T12:00:00Z"},
							"status": {"privacyStatus": "public"}
						},
						{
							"snippet": {
								"title": "Private video",
								"position": 1,
								"resourceId": {"videoId": "vid_priv"}
							},
							"contentDetails": {"videoId": "vid_priv"},
							"status": {"privacyStatus": "private"}
						}
					]
				}`))
				return
			}
			_, _ = w.Write([]byte(`{
				"items": [
					{
						"snippet": {
							"title": "Tiramisu Fácil",
							"description": "Sobremesa clássica",
							"channelTitle": "Chef Test",
							"position": 2,
							"thumbnails": {"medium": {"url": "https://img/v2.jpg"}},
							"resourceId": {"videoId": "vid2"}
						},
						"contentDetails": {"videoId": "vid2", "videoPublishedAt": "2025-06-10T15:30:00Z"},
						"status": {"privacyStatus": "public"}
					},
					{
						"snippet": {
							"title": "Carbonara Duplicado",
							"position": 3,
							"resourceId": {"videoId": "vid1"}
						},
						"contentDetails": {"videoId": "vid1"},
						"status": {"privacyStatus": "public"}
					}
				]
			}`))
		default:
			http.NotFound(w, r)
		}
	}))
	defer srv.Close()

	client := NewClient("test-api-key", srv.Client()).WithBaseURL(srv.URL)
	pl, err := client.FetchPlaylist(context.Background(), "PL1234567890")
	if err != nil {
		t.Fatalf("FetchPlaylist returned error: %v", err)
	}

	if pl.Title != "Receitas Italianas" {
		t.Errorf("got title %q, want Receitas Italianas", pl.Title)
	}
	if pl.ThumbnailURL != "https://img/high.jpg" {
		t.Errorf("got thumbnail %q, want https://img/high.jpg", pl.ThumbnailURL)
	}
	if len(pl.Videos) != 2 {
		t.Fatalf("expected 2 public unique videos, got %d", len(pl.Videos))
	}
	if pl.Videos[0].YouTubeVideoID != "vid1" || pl.Videos[0].ChannelTitle != "Chef Roma" {
		t.Errorf("unexpected first video: %+v", pl.Videos[0])
	}
	if pl.Videos[1].YouTubeVideoID != "vid2" || pl.Videos[1].VideoURL != "https://www.youtube.com/watch?v=vid2" {
		t.Errorf("unexpected second video: %+v", pl.Videos[1])
	}
}

func TestClientFetchPlaylistNotFound(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"items": []}`))
	}))
	defer srv.Close()

	client := NewClient("test-api-key", srv.Client()).WithBaseURL(srv.URL)
	_, err := client.FetchPlaylist(context.Background(), "PLmissing12345")
	if !errors.Is(err, domain.ErrYouTubePlaylistNotFound) {
		t.Fatalf("expected ErrYouTubePlaylistNotFound, got %v", err)
	}
}

func TestClientFetchPlaylistMissingKey(t *testing.T) {
	client := NewClient("", nil)
	_, err := client.FetchPlaylist(context.Background(), "PL1234567890")
	if !errors.Is(err, domain.ErrYouTubeUnavailable) {
		t.Fatalf("expected ErrYouTubeUnavailable, got %v", err)
	}
}
