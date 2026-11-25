package port

import (
	"context"

	"github.com/cooktube/api/internal/domain"
	"github.com/google/uuid"
)

// UserRepository handles persistence of user accounts.
type UserRepository interface {
	Create(ctx context.Context, user *domain.User) error
	GetByID(ctx context.Context, id uuid.UUID) (*domain.User, error)
	GetByEmail(ctx context.Context, email string) (*domain.User, error)
}

// PlaylistRepository handles persistence of user YouTube playlists.
type PlaylistRepository interface {
	Create(ctx context.Context, playlist *domain.Playlist) error
	GetByID(ctx context.Context, userID, playlistID uuid.UUID) (*domain.Playlist, error)
	GetByYouTubeID(ctx context.Context, userID uuid.UUID, ytPlaylistID string) (*domain.Playlist, error)
	ListByUser(ctx context.Context, userID uuid.UUID) ([]domain.Playlist, error)
	Update(ctx context.Context, playlist *domain.Playlist) error
	Delete(ctx context.Context, userID, playlistID uuid.UUID) error
}

// VideoRepository handles persistence and querying of saved YouTube videos.
type VideoRepository interface {
	ListByUser(ctx context.Context, userID uuid.UUID, filter domain.VideoFilter) (domain.PageResult[domain.Video], error)
	ListAllByPlaylist(ctx context.Context, playlistID uuid.UUID) ([]domain.Video, error)
	GetByIDs(ctx context.Context, userID uuid.UUID, ids []uuid.UUID) ([]domain.Video, error)
	SyncPlaylistVideos(ctx context.Context, playlistID uuid.UUID, toUpsert []domain.Video, toMarkRemoved []uuid.UUID) error
}

// RecipeRepository handles persistence of recipes, ingredients, and linked videos.
type RecipeRepository interface {
	Create(ctx context.Context, recipe *domain.Recipe, videoIDs []uuid.UUID) (*domain.Recipe, error)
	GetByID(ctx context.Context, userID, recipeID uuid.UUID) (*domain.Recipe, error)
	ListByUser(ctx context.Context, userID uuid.UUID, filter domain.RecipeFilter) (domain.PageResult[domain.Recipe], error)
	Update(ctx context.Context, recipe *domain.Recipe, videoIDs []uuid.UUID) (*domain.Recipe, error)
	Delete(ctx context.Context, userID, recipeID uuid.UUID) error
}
