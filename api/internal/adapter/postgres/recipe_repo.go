package postgres

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/cooktube/api/internal/domain"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type RecipeRepo struct {
	pool *pgxpool.Pool
}

func NewRecipeRepo(pool *pgxpool.Pool) *RecipeRepo {
	return &RecipeRepo{pool: pool}
}

func (r *RecipeRepo) Create(ctx context.Context, recipe *domain.Recipe, videoIDs []uuid.UUID) (*domain.Recipe, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	const insertRecipeSQL = `
		INSERT INTO recipes (
			id, user_id, title, description, instructions,
			prep_time_minutes, cook_time_minutes, servings, difficulty,
			tags, image_url, created_at, updated_at
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`

	if _, err := tx.Exec(ctx, insertRecipeSQL,
		recipe.ID, recipe.UserID, recipe.Title, recipe.Description, recipe.Instructions,
		recipe.PrepTimeMinutes, recipe.CookTimeMinutes, recipe.Servings, recipe.Difficulty,
		recipe.Tags, recipe.ImageURL, recipe.CreatedAt, recipe.UpdatedAt,
	); err != nil {
		return nil, err
	}

	if err := insertIngredientsTx(ctx, tx, recipe.ID, recipe.Ingredients); err != nil {
		return nil, err
	}
	if err := insertRecipeVideosTx(ctx, tx, recipe.ID, videoIDs); err != nil {
		return nil, err
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}

	return r.GetByID(ctx, recipe.UserID, recipe.ID)
}

func (r *RecipeRepo) GetByID(ctx context.Context, userID, recipeID uuid.UUID) (*domain.Recipe, error) {
	const q = `
		SELECT id, user_id, title, description, instructions,
		       prep_time_minutes, cook_time_minutes, servings, difficulty,
		       tags, image_url, created_at, updated_at
		FROM recipes
		WHERE id = $1 AND user_id = $2`

	var rec domain.Recipe
	err := r.pool.QueryRow(ctx, q, recipeID, userID).Scan(
		&rec.ID, &rec.UserID, &rec.Title, &rec.Description, &rec.Instructions,
		&rec.PrepTimeMinutes, &rec.CookTimeMinutes, &rec.Servings, &rec.Difficulty,
		&rec.Tags, &rec.ImageURL, &rec.CreatedAt, &rec.UpdatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, domain.ErrNotFound
		}
		return nil, err
	}
	if rec.Tags == nil {
		rec.Tags = make([]string, 0)
	}

	ingredients, err := r.loadIngredients(ctx, []uuid.UUID{rec.ID})
	if err != nil {
		return nil, err
	}
	videos, err := r.loadVideos(ctx, []uuid.UUID{rec.ID})
	if err != nil {
		return nil, err
	}
	rec.Ingredients = ingredients[rec.ID]
	if rec.Ingredients == nil {
		rec.Ingredients = make([]domain.Ingredient, 0)
	}
	rec.Videos = videos[rec.ID]
	if rec.Videos == nil {
		rec.Videos = make([]domain.Video, 0)
	}

	return &rec, nil
}

func (r *RecipeRepo) ListByUser(ctx context.Context, userID uuid.UUID, filter domain.RecipeFilter) (domain.PageResult[domain.Recipe], error) {
	page := filter.Page.Normalize()

	where := []string{"r.user_id = $1"}
	args := []any{userID}
	argIdx := 2

	if filter.Query != "" {
		where = append(where, fmt.Sprintf("(r.title ILIKE $%d OR r.description ILIKE $%d)", argIdx, argIdx))
		args = append(args, "%"+filter.Query+"%")
		argIdx++
	}
	if filter.Tag != "" {
		where = append(where, fmt.Sprintf("EXISTS (SELECT 1 FROM unnest(r.tags) AS t WHERE t ILIKE $%d)", argIdx))
		args = append(args, "%"+filter.Tag+"%")
		argIdx++
	}
	for _, ing := range filter.Ingredients {
		where = append(where, fmt.Sprintf("EXISTS (SELECT 1 FROM recipe_ingredients ri WHERE ri.recipe_id = r.id AND ri.name ILIKE $%d)", argIdx))
		args = append(args, "%"+ing+"%")
		argIdx++
	}

	whereSQL := strings.Join(where, " AND ")

	var total int64
	if err := r.pool.QueryRow(ctx, fmt.Sprintf("SELECT COUNT(*) FROM recipes r WHERE %s", whereSQL), args...).Scan(&total); err != nil {
		return domain.PageResult[domain.Recipe]{}, err
	}

	listSQL := fmt.Sprintf(`
		SELECT r.id, r.user_id, r.title, r.description, r.instructions,
		       r.prep_time_minutes, r.cook_time_minutes, r.servings, r.difficulty,
		       r.tags, r.image_url, r.created_at, r.updated_at
		FROM recipes r
		WHERE %s
		ORDER BY r.updated_at DESC, r.created_at DESC
		LIMIT $%d OFFSET $%d`, whereSQL, argIdx, argIdx+1)
	args = append(args, page.PageSize, page.Offset())

	rows, err := r.pool.Query(ctx, listSQL, args...)
	if err != nil {
		return domain.PageResult[domain.Recipe]{}, err
	}
	defer rows.Close()

	items := make([]domain.Recipe, 0)
	ids := make([]uuid.UUID, 0)
	for rows.Next() {
		var rec domain.Recipe
		if err := rows.Scan(
			&rec.ID, &rec.UserID, &rec.Title, &rec.Description, &rec.Instructions,
			&rec.PrepTimeMinutes, &rec.CookTimeMinutes, &rec.Servings, &rec.Difficulty,
			&rec.Tags, &rec.ImageURL, &rec.CreatedAt, &rec.UpdatedAt,
		); err != nil {
			return domain.PageResult[domain.Recipe]{}, err
		}
		if rec.Tags == nil {
			rec.Tags = make([]string, 0)
		}
		items = append(items, rec)
		ids = append(ids, rec.ID)
	}
	if err := rows.Err(); err != nil {
		return domain.PageResult[domain.Recipe]{}, err
	}

	if len(ids) > 0 {
		ingMap, err := r.loadIngredients(ctx, ids)
		if err != nil {
			return domain.PageResult[domain.Recipe]{}, err
		}
		vidMap, err := r.loadVideos(ctx, ids)
		if err != nil {
			return domain.PageResult[domain.Recipe]{}, err
		}
		for i := range items {
			items[i].Ingredients = ingMap[items[i].ID]
			if items[i].Ingredients == nil {
				items[i].Ingredients = make([]domain.Ingredient, 0)
			}
			items[i].Videos = vidMap[items[i].ID]
			if items[i].Videos == nil {
				items[i].Videos = make([]domain.Video, 0)
			}
		}
	}

	return domain.NewPageResult(items, page, total), nil
}

func (r *RecipeRepo) Update(ctx context.Context, recipe *domain.Recipe, videoIDs []uuid.UUID) (*domain.Recipe, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	const updateSQL = `
		UPDATE recipes
		SET title = $1, description = $2, instructions = $3,
		    prep_time_minutes = $4, cook_time_minutes = $5, servings = $6,
		    difficulty = $7, tags = $8, image_url = $9, updated_at = $10
		WHERE id = $11 AND user_id = $12`

	tag, err := tx.Exec(ctx, updateSQL,
		recipe.Title, recipe.Description, recipe.Instructions,
		recipe.PrepTimeMinutes, recipe.CookTimeMinutes, recipe.Servings,
		recipe.Difficulty, recipe.Tags, recipe.ImageURL, recipe.UpdatedAt,
		recipe.ID, recipe.UserID,
	)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() == 0 {
		return nil, domain.ErrNotFound
	}

	if _, err := tx.Exec(ctx, `DELETE FROM recipe_ingredients WHERE recipe_id = $1`, recipe.ID); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM recipe_videos WHERE recipe_id = $1`, recipe.ID); err != nil {
		return nil, err
	}

	if err := insertIngredientsTx(ctx, tx, recipe.ID, recipe.Ingredients); err != nil {
		return nil, err
	}
	if err := insertRecipeVideosTx(ctx, tx, recipe.ID, videoIDs); err != nil {
		return nil, err
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return r.GetByID(ctx, recipe.UserID, recipe.ID)
}

func (r *RecipeRepo) Delete(ctx context.Context, userID, recipeID uuid.UUID) error {
	tag, err := r.pool.Exec(ctx, `DELETE FROM recipes WHERE id = $1 AND user_id = $2`, recipeID, userID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return domain.ErrNotFound
	}
	return nil
}

func insertIngredientsTx(ctx context.Context, tx pgx.Tx, recipeID uuid.UUID, ingredients []domain.Ingredient) error {
	const q = `
		INSERT INTO recipe_ingredients (id, recipe_id, name, quantity, unit, notes, position)
		VALUES ($1, $2, $3, $4, $5, $6, $7)`
	for i, ing := range ingredients {
		if _, err := tx.Exec(ctx, q, ing.ID, recipeID, ing.Name, ing.Quantity, ing.Unit, ing.Notes, i); err != nil {
			return err
		}
	}
	return nil
}

func insertRecipeVideosTx(ctx context.Context, tx pgx.Tx, recipeID uuid.UUID, videoIDs []uuid.UUID) error {
	const q = `
		INSERT INTO recipe_videos (recipe_id, video_id, position)
		VALUES ($1, $2, $3)`
	for i, vid := range videoIDs {
		if _, err := tx.Exec(ctx, q, recipeID, vid, i); err != nil {
			return err
		}
	}
	return nil
}

func (r *RecipeRepo) loadIngredients(ctx context.Context, recipeIDs []uuid.UUID) (map[uuid.UUID][]domain.Ingredient, error) {
	const q = `
		SELECT id, recipe_id, name, quantity, unit, notes, position
		FROM recipe_ingredients
		WHERE recipe_id = ANY($1)
		ORDER BY recipe_id, position ASC`
	rows, err := r.pool.Query(ctx, q, recipeIDs)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	res := make(map[uuid.UUID][]domain.Ingredient, len(recipeIDs))
	for rows.Next() {
		var ing domain.Ingredient
		if err := rows.Scan(&ing.ID, &ing.RecipeID, &ing.Name, &ing.Quantity, &ing.Unit, &ing.Notes, &ing.Position); err != nil {
			return nil, err
		}
		res[ing.RecipeID] = append(res[ing.RecipeID], ing)
	}
	return res, rows.Err()
}

func (r *RecipeRepo) loadVideos(ctx context.Context, recipeIDs []uuid.UUID) (map[uuid.UUID][]domain.Video, error) {
	const q = `
		SELECT rv.recipe_id, v.id, v.playlist_id, v.user_id, v.youtube_video_id, v.title, v.description,
		       v.channel_title, v.thumbnail_url, v.video_url, v.position, v.published_at,
		       v.is_removed_from_playlist, v.created_at, v.updated_at
		FROM recipe_videos rv
		JOIN videos v ON v.id = rv.video_id
		WHERE rv.recipe_id = ANY($1)
		ORDER BY rv.recipe_id, rv.position ASC`
	rows, err := r.pool.Query(ctx, q, recipeIDs)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	res := make(map[uuid.UUID][]domain.Video, len(recipeIDs))
	for rows.Next() {
		var recipeID uuid.UUID
		var v domain.Video
		if err := rows.Scan(
			&recipeID, &v.ID, &v.PlaylistID, &v.UserID, &v.YouTubeVideoID, &v.Title, &v.Description,
			&v.ChannelTitle, &v.ThumbnailURL, &v.VideoURL, &v.Position, &v.PublishedAt,
			&v.IsRemovedFromPlaylist, &v.CreatedAt, &v.UpdatedAt,
		); err != nil {
			return nil, err
		}
		res[recipeID] = append(res[recipeID], v)
	}
	return res, rows.Err()
}
