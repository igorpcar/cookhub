package port

import (
	"context"
	"time"
)

// RemotePlaylist holds metadata and all public videos fetched from YouTube for a playlist.
type RemotePlaylist struct {
	YouTubePlaylistID string
	Title             string
	Description       string
	ChannelTitle      string
	ThumbnailURL      string
	Videos            []RemoteVideo
}

// RemoteVideo holds a single playlist item fetched from YouTube.
type RemoteVideo struct {
	YouTubeVideoID string
	Title          string
	Description    string
	ChannelTitle   string
	ThumbnailURL   string
	VideoURL       string
	Position       int
	PublishedAt    *time.Time
}

// YouTubeClient abstracts access to YouTube Data API v3 so it can be mocked in tests or dev.
type YouTubeClient interface {
	FetchPlaylist(ctx context.Context, youtubePlaylistID string) (*RemotePlaylist, error)
}
