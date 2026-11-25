package youtube

import (
	"context"
	"fmt"
	"sync"
	"time"

	"github.com/cooktube/api/internal/domain"
	"github.com/cooktube/api/internal/port"
)

// MockClient is a deterministic in-memory YouTubeClient for local development
// without a YOUTUBE_API_KEY and for automated tests.
type MockClient struct {
	mu        sync.RWMutex
	playlists map[string]*port.RemotePlaylist
	err       error
}

// NewMockClient creates a MockClient pre-populated with realistic sample playlists.
func NewMockClient() *MockClient {
	now := time.Now().UTC()
	p1 := now.Add(-48 * time.Hour)
	p2 := now.Add(-24 * time.Hour)
	p3 := now.Add(-6 * time.Hour)

	return &MockClient{
		playlists: map[string]*port.RemotePlaylist{
			"PLcooktubedemo01": {
				YouTubePlaylistID: "PLcooktubedemo01",
				Title:             "Receitas",
				Description:       "Playlist de demonstração do CookTube",
				ChannelTitle:      "Igor Carreiro",
				ThumbnailURL:      "https://i.ytimg.com/vi/I2AiRPI1lcY/maxresdefault.jpg",
				Videos: []port.RemoteVideo{
					{
						YouTubeVideoID: "OvqAFiA7gWI",
						Title:          "🇸🇪ALMÔNDEGAS SUECAS🇸🇪 #shorts #youtubeshorts #food #cooking #sweden #meatballs #receitas",
						Description:    "Description",
						ChannelTitle:   "Martim Gil",
						ThumbnailURL:   "https://i.ytimg.com/vi/OvqAFiA7gWI/maxresdefault.jpg",
						VideoURL:       CanonicalVideoURL("OvqAFiA7gWI"),
						Position:       0,
						PublishedAt:    &p1,
					},
					{
						YouTubeVideoID: "Ff8vfTBzvHA",
						Title:          "How to make a delicious Herbes de Provence Chicken #frenchrecipe #chicken #recipe #cooking",
						Description:    "",
						ChannelTitle:   "Kelly’s Clean Kitchen",
						ThumbnailURL:   "https://i.ytimg.com/vi/Ff8vfTBzvHA/maxresdefault.jpg",
						VideoURL:       CanonicalVideoURL("Ff8vfTBzvHA"),
						Position:       1,
						PublishedAt:    &p2,
					},
					{
						YouTubeVideoID: "vid_bolo_03",
						Title:          "Bolo de Cenoura com Cobertura de Chocolate",
						Description:    "Receita fofinha de liquidificador com calda crocante.",
						ChannelTitle:   "Doces da Vó",
						ThumbnailURL:   "https://i.ytimg.com/vi/vid_bolo_03/hqdefault.jpg",
						VideoURL:       CanonicalVideoURL("vid_bolo_03"),
						Position:       2,
						PublishedAt:    &p3,
					},
				},
			},
		},
	}
}

// SetPlaylist configures the remote payload returned for a specific playlist ID.
func (m *MockClient) SetPlaylist(pl *port.RemotePlaylist) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.playlists[pl.YouTubePlaylistID] = pl
}

// SetError forces FetchPlaylist to return a specific error (useful for negative test cases).
func (m *MockClient) SetError(err error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.err = err
}

func (m *MockClient) FetchPlaylist(_ context.Context, youtubePlaylistID string) (*port.RemotePlaylist, error) {
	m.mu.RLock()
	defer m.mu.RUnlock()

	if m.err != nil {
		return nil, m.err
	}
	if pl, ok := m.playlists[youtubePlaylistID]; ok {
		return cloneRemotePlaylist(pl), nil
	}
	if youtubePlaylistID == "NOT_FOUND_PLAYLIST" {
		return nil, domain.ErrYouTubePlaylistNotFound
	}

	// For arbitrary playlist IDs in dev mock mode, synthesize deterministic sample data.
	now := time.Now().UTC()
	return &port.RemotePlaylist{
		YouTubePlaylistID: youtubePlaylistID,
		Title:             fmt.Sprintf("Playlist Mock (%s)", youtubePlaylistID),
		Description:       "Playlist gerada pelo cliente mock (configure YOUTUBE_API_KEY para dados reais do YouTube).",
		ChannelTitle:      "CookTube Mock",
		ThumbnailURL:      "https://i.ytimg.com/vi/mock_video_1/hqdefault.jpg",
		Videos: []port.RemoteVideo{
			{
				YouTubeVideoID: youtubePlaylistID + "_v1",
				Title:          "Receita Mock #1 - Massa Caseira",
				Description:    "Vídeo simulado #1",
				ChannelTitle:   "CookTube Mock",
				ThumbnailURL:   "https://i.ytimg.com/vi/mock_video_1/hqdefault.jpg",
				VideoURL:       CanonicalVideoURL(youtubePlaylistID + "_v1"),
				Position:       0,
				PublishedAt:    &now,
			},
			{
				YouTubeVideoID: youtubePlaylistID + "_v2",
				Title:          "Receita Mock #2 - Molho Pesto",
				Description:    "Vídeo simulado #2",
				ChannelTitle:   "CookTube Mock",
				ThumbnailURL:   "https://i.ytimg.com/vi/mock_video_2/hqdefault.jpg",
				VideoURL:       CanonicalVideoURL(youtubePlaylistID + "_v2"),
				Position:       1,
				PublishedAt:    &now,
			},
		},
	}, nil
}

func cloneRemotePlaylist(pl *port.RemotePlaylist) *port.RemotePlaylist {
	cp := *pl
	cp.Videos = make([]port.RemoteVideo, len(pl.Videos))
	copy(cp.Videos, pl.Videos)
	return &cp
}
