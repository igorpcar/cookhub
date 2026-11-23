package service_test

import (
	"context"
	"errors"
	"testing"

	"github.com/cookhub/api/internal/adapter/memory"
	ytadapter "github.com/cookhub/api/internal/adapter/youtube"
	"github.com/cookhub/api/internal/domain"
	"github.com/cookhub/api/internal/port"
	"github.com/cookhub/api/internal/service"
	"github.com/google/uuid"
)

func TestPlaylistSyncLifecycleAndPagination(t *testing.T) {
	ctx := context.Background()
	store := memory.NewStore()
	ytMock := ytadapter.NewMockClient()

	ytMock.SetPlaylist(&port.RemotePlaylist{
		YouTubePlaylistID: "PLrecipes12345",
		Title:             "Culinária Japonesa",
		ChannelTitle:      "Chef Kenji",
		Videos: []port.RemoteVideo{
			{YouTubeVideoID: "v1", Title: "Ramen Caseiro", VideoURL: ytadapter.CanonicalVideoURL("v1"), Position: 0},
			{YouTubeVideoID: "v2", Title: "Gyoza Crocante", VideoURL: ytadapter.CanonicalVideoURL("v2"), Position: 1},
			{YouTubeVideoID: "v3", Title: "Tonkatsu", VideoURL: ytadapter.CanonicalVideoURL("v3"), Position: 2},
		},
	})

	svc := service.NewPlaylistService(store.PlaylistRepo(), store.VideoRepo(), ytMock)
	userID := uuid.New()

	// 1. Add playlist with immediate sync.
	initial, err := svc.AddPlaylist(ctx, userID, service.AddPlaylistInput{
		URL:     "https://www.youtube.com/playlist?list=PLrecipes12345",
		SyncNow: true,
	})
	if err != nil {
		t.Fatalf("AddPlaylist failed: %v", err)
	}
	if initial.Added != 3 || initial.Updated != 0 || initial.Removed != 0 || initial.Total != 3 {
		t.Fatalf("unexpected initial sync counts: %+v", initial)
	}

	// Duplicate playlist rejected.
	_, err = svc.AddPlaylist(ctx, userID, service.AddPlaylistInput{
		URL:     "PLrecipes12345",
		SyncNow: true,
	})
	if !errors.Is(err, domain.ErrConflict) {
		t.Fatalf("expected ErrConflict for duplicate playlist, got %v", err)
	}

	// 2. Paginated video query (page_size=2).
	page1, err := svc.ListVideos(ctx, userID, domain.VideoFilter{
		PlaylistID: &initial.Playlist.ID,
		Page:       domain.PageRequest{Page: 1, PageSize: 2},
	})
	if err != nil {
		t.Fatalf("ListVideos page 1 failed: %v", err)
	}
	if len(page1.Items) != 2 || page1.TotalItems != 3 || page1.TotalPages != 2 || !page1.HasNext || page1.HasPrev {
		t.Fatalf("unexpected page 1 result: %+v", page1)
	}

	page2, err := svc.ListVideos(ctx, userID, domain.VideoFilter{
		PlaylistID: &initial.Playlist.ID,
		Page:       domain.PageRequest{Page: 2, PageSize: 2},
	})
	if err != nil {
		t.Fatalf("ListVideos page 2 failed: %v", err)
	}
	if len(page2.Items) != 1 || page2.HasNext || !page2.HasPrev {
		t.Fatalf("unexpected page 2 result: %+v", page2)
	}

	// 3. Simulate changes on YouTube: v1 title updated, v2 removed, v3 unchanged, v4 added.
	ytMock.SetPlaylist(&port.RemotePlaylist{
		YouTubePlaylistID: "PLrecipes12345",
		Title:             "Culinária Japonesa (Atualizada)",
		ChannelTitle:      "Chef Kenji",
		Videos: []port.RemoteVideo{
			{YouTubeVideoID: "v1", Title: "Ramen Caseiro 2.0", VideoURL: ytadapter.CanonicalVideoURL("v1"), Position: 0},
			{YouTubeVideoID: "v3", Title: "Tonkatsu", VideoURL: ytadapter.CanonicalVideoURL("v3"), Position: 2},
			{YouTubeVideoID: "v4", Title: "Katsu Curry", VideoURL: ytadapter.CanonicalVideoURL("v4"), Position: 3},
		},
	})

	synced, err := svc.SyncPlaylist(ctx, userID, initial.Playlist.ID)
	if err != nil {
		t.Fatalf("SyncPlaylist failed: %v", err)
	}
	if synced.Added != 1 || synced.Updated != 1 || synced.Removed != 1 || synced.Total != 3 {
		t.Fatalf("unexpected diff on sync: added=%d updated=%d removed=%d total=%d",
			synced.Added, synced.Updated, synced.Removed, synced.Total)
	}

	// Active videos exclude removed by default (3), include_removed shows all 4.
	activeVideos, err := svc.ListVideos(ctx, userID, domain.VideoFilter{
		PlaylistID: &initial.Playlist.ID,
		Page:       domain.PageRequest{Page: 1, PageSize: 10},
	})
	if err != nil {
		t.Fatalf("ListVideos active failed: %v", err)
	}
	if activeVideos.TotalItems != 3 {
		t.Errorf("expected 3 active videos, got %d", activeVideos.TotalItems)
	}

	allVideos, err := svc.ListVideos(ctx, userID, domain.VideoFilter{
		PlaylistID:     &initial.Playlist.ID,
		IncludeRemoved: true,
		Page:           domain.PageRequest{Page: 1, PageSize: 10},
	})
	if err != nil {
		t.Fatalf("ListVideos include_removed failed: %v", err)
	}
	if allVideos.TotalItems != 4 {
		t.Errorf("expected 4 total videos with include_removed=true, got %d", allVideos.TotalItems)
	}
}
