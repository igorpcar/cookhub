package service

import (
	"context"
	"errors"
	"time"

	ytadapter "github.com/cookhub/api/internal/adapter/youtube"
	"github.com/cookhub/api/internal/domain"
	"github.com/cookhub/api/internal/port"
	"github.com/google/uuid"
)

// PlaylistService handles registering YouTube playlists, synchronizing them with YouTube,
// and querying paginated saved videos.
type PlaylistService struct {
	playlists port.PlaylistRepository
	videos    port.VideoRepository
	youtube   port.YouTubeClient
}

func NewPlaylistService(
	playlists port.PlaylistRepository,
	videos port.VideoRepository,
	youtube port.YouTubeClient,
) *PlaylistService {
	return &PlaylistService{
		playlists: playlists,
		videos:    videos,
		youtube:   youtube,
	}
}

type AddPlaylistInput struct {
	URL     string
	SyncNow bool
}

// AddPlaylist validates a public YouTube playlist URL, fetches its metadata (or syncs immediately),
// and persists it for the user.
func (s *PlaylistService) AddPlaylist(ctx context.Context, userID uuid.UUID, in AddPlaylistInput) (*domain.SyncResult, error) {
	ytPlaylistID, canonicalURL, err := ytadapter.ExtractPlaylistID(in.URL)
	if err != nil {
		return nil, err
	}

	existing, err := s.playlists.GetByYouTubeID(ctx, userID, ytPlaylistID)
	if err == nil && existing != nil {
		return nil, domain.ErrConflict
	}
	if err != nil && !errors.Is(err, domain.ErrNotFound) {
		return nil, err
	}

	now := time.Now().UTC()
	playlist := &domain.Playlist{
		ID:                uuid.New(),
		UserID:            userID,
		YouTubePlaylistID: ytPlaylistID,
		SourceURL:         canonicalURL,
		Title:             ytPlaylistID,
		CreatedAt:         now,
		UpdatedAt:         now,
	}

	if !in.SyncNow {
		if err := s.playlists.Create(ctx, playlist); err != nil {
			return nil, err
		}
		return &domain.SyncResult{
			Playlist: *playlist,
			SyncedAt: now,
		}, nil
	}

	// Fetch remote playlist before persisting so we do not create broken records for non-existent/private playlists.
	remote, err := s.youtube.FetchPlaylist(ctx, ytPlaylistID)
	if err != nil {
		return nil, err
	}

	playlist.Title = remote.Title
	playlist.Description = remote.Description
	playlist.ChannelTitle = remote.ChannelTitle
	playlist.ThumbnailURL = remote.ThumbnailURL
	playlist.LastSyncedAt = &now

	if err := s.playlists.Create(ctx, playlist); err != nil {
		return nil, err
	}

	return s.applySync(ctx, playlist, remote, now)
}

func (s *PlaylistService) ListPlaylists(ctx context.Context, userID uuid.UUID) ([]domain.Playlist, error) {
	list, err := s.playlists.ListByUser(ctx, userID)
	if err != nil {
		return nil, err
	}
	if list == nil {
		return make([]domain.Playlist, 0), nil
	}
	return list, nil
}

func (s *PlaylistService) GetPlaylist(ctx context.Context, userID, playlistID uuid.UUID) (*domain.Playlist, error) {
	return s.playlists.GetByID(ctx, userID, playlistID)
}

func (s *PlaylistService) DeletePlaylist(ctx context.Context, userID, playlistID uuid.UUID) error {
	return s.playlists.Delete(ctx, userID, playlistID)
}

// SyncPlaylist reconciles the database state of a playlist with the live YouTube playlist:
//   - New videos on YouTube are inserted.
//   - Existing videos with changed metadata/position or previously marked removed are updated.
//   - Videos no longer in the YouTube playlist are soft-marked (is_removed_from_playlist = true)
//     so existing recipes referencing them remain intact.
func (s *PlaylistService) SyncPlaylist(ctx context.Context, userID, playlistID uuid.UUID) (*domain.SyncResult, error) {
	playlist, err := s.playlists.GetByID(ctx, userID, playlistID)
	if err != nil {
		return nil, err
	}

	remote, err := s.youtube.FetchPlaylist(ctx, playlist.YouTubePlaylistID)
	if err != nil {
		return nil, err
	}

	now := time.Now().UTC()
	playlist.Title = remote.Title
	playlist.Description = remote.Description
	playlist.ChannelTitle = remote.ChannelTitle
	playlist.ThumbnailURL = remote.ThumbnailURL
	playlist.LastSyncedAt = &now
	playlist.UpdatedAt = now

	if err := s.playlists.Update(ctx, playlist); err != nil {
		return nil, err
	}

	return s.applySync(ctx, playlist, remote, now)
}

func (s *PlaylistService) applySync(ctx context.Context, playlist *domain.Playlist, remote *port.RemotePlaylist, now time.Time) (*domain.SyncResult, error) {
	existingVideos, err := s.videos.ListAllByPlaylist(ctx, playlist.ID)
	if err != nil {
		return nil, err
	}

	existingByYTID := make(map[string]domain.Video, len(existingVideos))
	for _, v := range existingVideos {
		existingByYTID[v.YouTubeVideoID] = v
	}

	remoteSeen := make(map[string]struct{}, len(remote.Videos))
	toUpsert := make([]domain.Video, 0, len(remote.Videos))
	added := 0
	updated := 0

	for _, rv := range remote.Videos {
		remoteSeen[rv.YouTubeVideoID] = struct{}{}
		if cur, exists := existingByYTID[rv.YouTubeVideoID]; exists {
			changed := cur.Title != rv.Title ||
				cur.Description != rv.Description ||
				cur.ChannelTitle != rv.ChannelTitle ||
				cur.ThumbnailURL != rv.ThumbnailURL ||
				cur.VideoURL != rv.VideoURL ||
				cur.Position != rv.Position ||
				cur.IsRemovedFromPlaylist ||
				!timesEqual(cur.PublishedAt, rv.PublishedAt)

			if changed {
				cur.Title = rv.Title
				cur.Description = rv.Description
				cur.ChannelTitle = rv.ChannelTitle
				cur.ThumbnailURL = rv.ThumbnailURL
				cur.VideoURL = rv.VideoURL
				cur.Position = rv.Position
				cur.PublishedAt = rv.PublishedAt
				cur.IsRemovedFromPlaylist = false
				cur.UpdatedAt = now
				toUpsert = append(toUpsert, cur)
				updated++
			}
		} else {
			toUpsert = append(toUpsert, domain.Video{
				ID:                    uuid.New(),
				PlaylistID:            playlist.ID,
				UserID:                playlist.UserID,
				YouTubeVideoID:        rv.YouTubeVideoID,
				Title:                 rv.Title,
				Description:           rv.Description,
				ChannelTitle:          rv.ChannelTitle,
				ThumbnailURL:          rv.ThumbnailURL,
				VideoURL:              rv.VideoURL,
				Position:              rv.Position,
				PublishedAt:           rv.PublishedAt,
				IsRemovedFromPlaylist: false,
				CreatedAt:             now,
				UpdatedAt:             now,
			})
			added++
		}
	}

	var toMarkRemoved []uuid.UUID
	for _, cur := range existingVideos {
		if _, stillPresent := remoteSeen[cur.YouTubeVideoID]; !stillPresent && !cur.IsRemovedFromPlaylist {
			toMarkRemoved = append(toMarkRemoved, cur.ID)
		}
	}

	if err := s.videos.SyncPlaylistVideos(ctx, playlist.ID, toUpsert, toMarkRemoved); err != nil {
		return nil, err
	}

	playlist.VideoCount = int64(len(remote.Videos))
	return &domain.SyncResult{
		Playlist: *playlist,
		Added:    added,
		Updated:  updated,
		Removed:  len(toMarkRemoved),
		Total:    len(remote.Videos),
		SyncedAt: now,
	}, nil
}

// ListVideos returns a paginated list of saved videos for the user, optionally filtered by playlist or search query.
func (s *PlaylistService) ListVideos(ctx context.Context, userID uuid.UUID, filter domain.VideoFilter) (domain.PageResult[domain.Video], error) {
	if filter.PlaylistID != nil {
		if _, err := s.playlists.GetByID(ctx, userID, *filter.PlaylistID); err != nil {
			return domain.PageResult[domain.Video]{}, err
		}
	}
	filter.Page = filter.Page.Normalize()
	return s.videos.ListByUser(ctx, userID, filter)
}

func timesEqual(a, b *time.Time) bool {
	if a == nil && b == nil {
		return true
	}
	if a == nil || b == nil {
		return false
	}
	return a.UTC().Equal(b.UTC())
}
