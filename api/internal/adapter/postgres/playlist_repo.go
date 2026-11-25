package postgres

import (
	"context"
	"errors"

	"github.com/cooktube/api/internal/domain"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type PlaylistRepo struct {
	pool *pgxpool.Pool
}

func NewPlaylistRepo(pool *pgxpool.Pool) *PlaylistRepo {
	return &PlaylistRepo{pool: pool}
}

func (r *PlaylistRepo) Create(ctx context.Context, p *domain.Playlist) error {
	const q = `
		INSERT INTO playlists (
			id, user_id, youtube_playlist_id, source_url, title, description,
			channel_title, thumbnail_url, last_synced_at, created_at, updated_at
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`
	_, err := r.pool.Exec(ctx, q,
		p.ID, p.UserID, p.YouTubePlaylistID, p.SourceURL, p.Title, p.Description,
		p.ChannelTitle, p.ThumbnailURL, p.LastSyncedAt, p.CreatedAt, p.UpdatedAt,
	)
	if err != nil {
		if isUniqueViolation(err) {
			return domain.ErrConflict
		}
		return err
	}
	return nil
}

func (r *PlaylistRepo) GetByID(ctx context.Context, userID, playlistID uuid.UUID) (*domain.Playlist, error) {
	const q = `
		SELECT p.id, p.user_id, p.youtube_playlist_id, p.source_url, p.title, p.description,
		       p.channel_title, p.thumbnail_url, p.last_synced_at, p.created_at, p.updated_at,
		       COUNT(v.id) FILTER (WHERE NOT v.is_removed_from_playlist) AS video_count
		FROM playlists p
		LEFT JOIN videos v ON v.playlist_id = p.id
		WHERE p.id = $1 AND p.user_id = $2
		GROUP BY p.id`
	return r.scanOne(r.pool.QueryRow(ctx, q, playlistID, userID))
}

func (r *PlaylistRepo) GetByYouTubeID(ctx context.Context, userID uuid.UUID, ytPlaylistID string) (*domain.Playlist, error) {
	const q = `
		SELECT p.id, p.user_id, p.youtube_playlist_id, p.source_url, p.title, p.description,
		       p.channel_title, p.thumbnail_url, p.last_synced_at, p.created_at, p.updated_at,
		       COUNT(v.id) FILTER (WHERE NOT v.is_removed_from_playlist) AS video_count
		FROM playlists p
		LEFT JOIN videos v ON v.playlist_id = p.id
		WHERE p.user_id = $1 AND p.youtube_playlist_id = $2
		GROUP BY p.id`
	return r.scanOne(r.pool.QueryRow(ctx, q, userID, ytPlaylistID))
}

func (r *PlaylistRepo) ListByUser(ctx context.Context, userID uuid.UUID) ([]domain.Playlist, error) {
	const q = `
		SELECT p.id, p.user_id, p.youtube_playlist_id, p.source_url, p.title, p.description,
		       p.channel_title, p.thumbnail_url, p.last_synced_at, p.created_at, p.updated_at,
		       COUNT(v.id) FILTER (WHERE NOT v.is_removed_from_playlist) AS video_count
		FROM playlists p
		LEFT JOIN videos v ON v.playlist_id = p.id
		WHERE p.user_id = $1
		GROUP BY p.id
		ORDER BY p.created_at DESC`

	rows, err := r.pool.Query(ctx, q, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]domain.Playlist, 0)
	for rows.Next() {
		var p domain.Playlist
		if err := rows.Scan(
			&p.ID, &p.UserID, &p.YouTubePlaylistID, &p.SourceURL, &p.Title, &p.Description,
			&p.ChannelTitle, &p.ThumbnailURL, &p.LastSyncedAt, &p.CreatedAt, &p.UpdatedAt,
			&p.VideoCount,
		); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

func (r *PlaylistRepo) Update(ctx context.Context, p *domain.Playlist) error {
	const q = `
		UPDATE playlists
		SET title = $1, description = $2, channel_title = $3, thumbnail_url = $4,
		    last_synced_at = $5, updated_at = $6
		WHERE id = $7 AND user_id = $8`
	tag, err := r.pool.Exec(ctx, q,
		p.Title, p.Description, p.ChannelTitle, p.ThumbnailURL,
		p.LastSyncedAt, p.UpdatedAt, p.ID, p.UserID,
	)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return domain.ErrNotFound
	}
	return nil
}

func (r *PlaylistRepo) Delete(ctx context.Context, userID, playlistID uuid.UUID) error {
	tag, err := r.pool.Exec(ctx, `DELETE FROM playlists WHERE id = $1 AND user_id = $2`, playlistID, userID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return domain.ErrNotFound
	}
	return nil
}

func (r *PlaylistRepo) scanOne(row pgx.Row) (*domain.Playlist, error) {
	var p domain.Playlist
	err := row.Scan(
		&p.ID, &p.UserID, &p.YouTubePlaylistID, &p.SourceURL, &p.Title, &p.Description,
		&p.ChannelTitle, &p.ThumbnailURL, &p.LastSyncedAt, &p.CreatedAt, &p.UpdatedAt,
		&p.VideoCount,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, domain.ErrNotFound
		}
		return nil, err
	}
	return &p, nil
}
