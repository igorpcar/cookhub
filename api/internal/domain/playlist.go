package domain

import (
	"time"

	"github.com/google/uuid"
)

// Playlist represents a public YouTube playlist registered by a user.
type Playlist struct {
	ID                uuid.UUID  `json:"id"`
	UserID            uuid.UUID  `json:"user_id"`
	YouTubePlaylistID string     `json:"youtube_playlist_id"`
	SourceURL         string     `json:"source_url"`
	Title             string     `json:"title"`
	Description       string     `json:"description"`
	ChannelTitle      string     `json:"channel_title"`
	ThumbnailURL      string     `json:"thumbnail_url"`
	VideoCount        int64      `json:"video_count"`
	LastSyncedAt      *time.Time `json:"last_synced_at,omitempty"`
	CreatedAt         time.Time  `json:"created_at"`
	UpdatedAt         time.Time  `json:"updated_at"`
}

// Video represents a YouTube video saved from a synchronized playlist.
type Video struct {
	ID                    uuid.UUID  `json:"id"`
	PlaylistID            uuid.UUID  `json:"playlist_id"`
	UserID                uuid.UUID  `json:"user_id"`
	YouTubeVideoID        string     `json:"youtube_video_id"`
	Title                 string     `json:"title"`
	Description           string     `json:"description"`
	ChannelTitle          string     `json:"channel_title"`
	ThumbnailURL          string     `json:"thumbnail_url"`
	VideoURL              string     `json:"video_url"`
	Position              int        `json:"position"`
	PublishedAt           *time.Time `json:"published_at,omitempty"`
	IsRemovedFromPlaylist bool       `json:"is_removed_from_playlist"`
	RecipeCount           int64      `json:"recipe_count"`
	CreatedAt             time.Time  `json:"created_at"`
	UpdatedAt             time.Time  `json:"updated_at"`
}

// VideoFilter defines optional filters when listing saved videos.
type VideoFilter struct {
	PlaylistID       *uuid.UUID
	Query            string
	IncludeRemoved   bool
	ExcludeInRecipes bool
	Page             PageRequest
}

// SyncResult summarizes changes detected when syncing a playlist with YouTube.
type SyncResult struct {
	Playlist Playlist  `json:"playlist"`
	Added    int       `json:"added"`
	Updated  int       `json:"updated"`
	Removed  int       `json:"removed"`
	Total    int       `json:"total"`
	SyncedAt time.Time `json:"synced_at"`
}
