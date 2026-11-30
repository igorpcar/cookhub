package postgres

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/cooktube/api/internal/domain"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

type VideoRepo struct {
	pool *pgxpool.Pool
}

func NewVideoRepo(pool *pgxpool.Pool) *VideoRepo {
	return &VideoRepo{pool: pool}
}

func (r *VideoRepo) ListByUser(ctx context.Context, userID uuid.UUID, filter domain.VideoFilter) (domain.PageResult[domain.Video], error) {
	page := filter.Page.Normalize()

	where := []string{"v.user_id = $1"}
	args := []any{userID}
	argIdx := 2

	if filter.PlaylistID != nil {
		where = append(where, fmt.Sprintf("v.playlist_id = $%d", argIdx))
		args = append(args, *filter.PlaylistID)
		argIdx++
	}
	if !filter.IncludeRemoved {
		where = append(where, "v.is_removed_from_playlist = FALSE")
	}
	if filter.ExcludeInRecipes {
		where = append(where, "NOT EXISTS (SELECT 1 FROM recipe_videos rv WHERE rv.video_id = v.id)")
	}
	if q := strings.TrimSpace(filter.Query); q != "" {
		where = append(where, fmt.Sprintf("(v.title ILIKE $%d OR v.channel_title ILIKE $%d OR v.description ILIKE $%d)", argIdx, argIdx, argIdx))
		args = append(args, "%"+q+"%")
		argIdx++
	}

	whereSQL := strings.Join(where, " AND ")

	var total int64
	countSQL := fmt.Sprintf("SELECT COUNT(*) FROM videos v WHERE %s", whereSQL)
	if err := r.pool.QueryRow(ctx, countSQL, args...).Scan(&total); err != nil {
		return domain.PageResult[domain.Video]{}, err
	}

	orderSQL := "v.position ASC, v.created_at DESC, v.id ASC"
	if filter.Order.Normalize() == domain.VideoOrderDesc {
		orderSQL = "v.position DESC, v.created_at ASC, v.id DESC"
	}

	listSQL := fmt.Sprintf(`
		SELECT v.id, v.playlist_id, v.user_id, v.youtube_video_id, v.title, v.description,
		       v.channel_title, v.thumbnail_url, v.video_url, v.position, v.published_at,
		       v.is_removed_from_playlist,
		       (SELECT COUNT(*) FROM recipe_videos rv WHERE rv.video_id = v.id) AS recipe_count,
		       v.created_at, v.updated_at
		FROM videos v
		WHERE %s
		ORDER BY %s
		LIMIT $%d OFFSET $%d`, whereSQL, orderSQL, argIdx, argIdx+1)
	args = append(args, page.PageSize, page.Offset())

	rows, err := r.pool.Query(ctx, listSQL, args...)
	if err != nil {
		return domain.PageResult[domain.Video]{}, err
	}
	defer rows.Close()

	items := make([]domain.Video, 0)
	for rows.Next() {
		var v domain.Video
		if err := rows.Scan(
			&v.ID, &v.PlaylistID, &v.UserID, &v.YouTubeVideoID, &v.Title, &v.Description,
			&v.ChannelTitle, &v.ThumbnailURL, &v.VideoURL, &v.Position, &v.PublishedAt,
			&v.IsRemovedFromPlaylist, &v.RecipeCount, &v.CreatedAt, &v.UpdatedAt,
		); err != nil {
			return domain.PageResult[domain.Video]{}, err
		}
		items = append(items, v)
	}
	if err := rows.Err(); err != nil {
		return domain.PageResult[domain.Video]{}, err
	}

	return domain.NewPageResult(items, page, total), nil
}

func (r *VideoRepo) ListAllByPlaylist(ctx context.Context, playlistID uuid.UUID) ([]domain.Video, error) {
	const q = `
		SELECT id, playlist_id, user_id, youtube_video_id, title, description,
		       channel_title, thumbnail_url, video_url, position, published_at,
		       is_removed_from_playlist, created_at, updated_at
		FROM videos
		WHERE playlist_id = $1
		ORDER BY position ASC`

	rows, err := r.pool.Query(ctx, q, playlistID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]domain.Video, 0)
	for rows.Next() {
		var v domain.Video
		if err := rows.Scan(
			&v.ID, &v.PlaylistID, &v.UserID, &v.YouTubeVideoID, &v.Title, &v.Description,
			&v.ChannelTitle, &v.ThumbnailURL, &v.VideoURL, &v.Position, &v.PublishedAt,
			&v.IsRemovedFromPlaylist, &v.CreatedAt, &v.UpdatedAt,
		); err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

func (r *VideoRepo) GetByIDs(ctx context.Context, userID uuid.UUID, ids []uuid.UUID) ([]domain.Video, error) {
	if len(ids) == 0 {
		return make([]domain.Video, 0), nil
	}
	const q = `
		SELECT id, playlist_id, user_id, youtube_video_id, title, description,
		       channel_title, thumbnail_url, video_url, position, published_at,
		       is_removed_from_playlist, created_at, updated_at
		FROM videos
		WHERE user_id = $1 AND id = ANY($2)`

	rows, err := r.pool.Query(ctx, q, userID, ids)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]domain.Video, 0, len(ids))
	for rows.Next() {
		var v domain.Video
		if err := rows.Scan(
			&v.ID, &v.PlaylistID, &v.UserID, &v.YouTubeVideoID, &v.Title, &v.Description,
			&v.ChannelTitle, &v.ThumbnailURL, &v.VideoURL, &v.Position, &v.PublishedAt,
			&v.IsRemovedFromPlaylist, &v.CreatedAt, &v.UpdatedAt,
		); err != nil {
			return nil, err
		}
		out = append(out, v)
	}
	return out, rows.Err()
}

func (r *VideoRepo) SyncPlaylistVideos(ctx context.Context, playlistID uuid.UUID, toUpsert []domain.Video, toMarkRemoved []uuid.UUID) error {
	if len(toUpsert) == 0 && len(toMarkRemoved) == 0 {
		return nil
	}

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	const upsertSQL = `
		INSERT INTO videos (
			id, playlist_id, user_id, youtube_video_id, title, description,
			channel_title, thumbnail_url, video_url, position, published_at,
			is_removed_from_playlist, created_at, updated_at
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
		ON CONFLICT (playlist_id, youtube_video_id) DO UPDATE SET
			title                    = EXCLUDED.title,
			description              = EXCLUDED.description,
			channel_title            = EXCLUDED.channel_title,
			thumbnail_url            = EXCLUDED.thumbnail_url,
			video_url                = EXCLUDED.video_url,
			position                 = EXCLUDED.position,
			published_at             = EXCLUDED.published_at,
			is_removed_from_playlist = EXCLUDED.is_removed_from_playlist,
			updated_at               = EXCLUDED.updated_at`

	for _, v := range toUpsert {
		if _, err := tx.Exec(ctx, upsertSQL,
			v.ID, v.PlaylistID, v.UserID, v.YouTubeVideoID, v.Title, v.Description,
			v.ChannelTitle, v.ThumbnailURL, v.VideoURL, v.Position, v.PublishedAt,
			v.IsRemovedFromPlaylist, v.CreatedAt, v.UpdatedAt,
		); err != nil {
			return err
		}
	}

	if len(toMarkRemoved) > 0 {
		const markRemovedSQL = `
			UPDATE videos
			SET is_removed_from_playlist = TRUE, updated_at = $1
			WHERE playlist_id = $2 AND id = ANY($3)`
		if _, err := tx.Exec(ctx, markRemovedSQL, time.Now().UTC(), playlistID, toMarkRemoved); err != nil {
			return err
		}
	}

	return tx.Commit(ctx)
}
