package service

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/cooktube/api/internal/domain"
	"github.com/cooktube/api/internal/port"
	"github.com/google/uuid"
)

// RecipeService manages recipe creation, retrieval, listing, updates, and deletion.
type RecipeService struct {
	recipes port.RecipeRepository
	videos  port.VideoRepository
	media   *MediaService
}

func NewRecipeService(recipes port.RecipeRepository, videos port.VideoRepository) *RecipeService {
	return &RecipeService{
		recipes: recipes,
		videos:  videos,
	}
}

// WithMediaService configures optional media cleanup when cover photos are replaced or deleted.
func (s *RecipeService) WithMediaService(media *MediaService) *RecipeService {
	s.media = media
	return s
}

type IngredientInput struct {
	Name     string `json:"name"`
	Quantity string `json:"quantity"`
	Unit     string `json:"unit"`
	Notes    string `json:"notes"`
}

type SaveRecipeInput struct {
	Title           string            `json:"title"`
	Description     string            `json:"description"`
	Instructions    string            `json:"instructions"`
	PrepTimeMinutes int               `json:"prep_time_minutes"`
	CookTimeMinutes int               `json:"cook_time_minutes"`
	Servings        int               `json:"servings"`
	Difficulty      string            `json:"difficulty"`
	Tags            []string          `json:"tags"`
	ImageURL        string            `json:"image_url"`
	Ingredients     []IngredientInput `json:"ingredients"`
	VideoIDs        []uuid.UUID       `json:"video_ids"`
}

func (s *RecipeService) Create(ctx context.Context, userID uuid.UUID, in SaveRecipeInput) (*domain.Recipe, error) {
	recipe, videoIDs, err := s.validateAndBuild(ctx, userID, uuid.New(), in)
	if err != nil {
		return nil, err
	}
	now := time.Now().UTC()
	recipe.CreatedAt = now
	recipe.UpdatedAt = now

	return s.recipes.Create(ctx, recipe, videoIDs)
}

func (s *RecipeService) GetByID(ctx context.Context, userID, recipeID uuid.UUID) (*domain.Recipe, error) {
	return s.recipes.GetByID(ctx, userID, recipeID)
}

func (s *RecipeService) List(ctx context.Context, userID uuid.UUID, filter domain.RecipeFilter) (domain.PageResult[domain.Recipe], error) {
	filter.Page = filter.Page.Normalize()
	filter.Query = strings.TrimSpace(filter.Query)
	filter.Tag = strings.TrimSpace(strings.TrimPrefix(strings.ToLower(strings.TrimSpace(filter.Tag)), "#"))

	if len(filter.Ingredients) > 0 {
		normalized := make([]string, 0, len(filter.Ingredients))
		seen := make(map[string]struct{}, len(filter.Ingredients))
		for _, raw := range filter.Ingredients {
			term := strings.ToLower(strings.TrimSpace(raw))
			if term == "" {
				continue
			}
			if _, ok := seen[term]; !ok {
				seen[term] = struct{}{}
				normalized = append(normalized, term)
			}
		}
		filter.Ingredients = normalized
	}

	return s.recipes.ListByUser(ctx, userID, filter)
}

func (s *RecipeService) Update(ctx context.Context, userID, recipeID uuid.UUID, in SaveRecipeInput) (*domain.Recipe, error) {
	existing, err := s.recipes.GetByID(ctx, userID, recipeID)
	if err != nil {
		return nil, err
	}

	recipe, videoIDs, err := s.validateAndBuild(ctx, userID, existing.ID, in)
	if err != nil {
		return nil, err
	}
	recipe.CreatedAt = existing.CreatedAt
	recipe.UpdatedAt = time.Now().UTC()

	updated, err := s.recipes.Update(ctx, recipe, videoIDs)
	if err != nil {
		return nil, err
	}
	if s.media != nil && existing.ImageURL != "" && existing.ImageURL != updated.ImageURL {
		_ = s.media.DeleteOwnedRecipeCover(ctx, userID, existing.ImageURL)
	}
	return updated, nil
}

func (s *RecipeService) Delete(ctx context.Context, userID, recipeID uuid.UUID) error {
	var oldImageURL string
	if s.media != nil {
		if existing, err := s.recipes.GetByID(ctx, userID, recipeID); err == nil {
			oldImageURL = existing.ImageURL
		}
	}
	if err := s.recipes.Delete(ctx, userID, recipeID); err != nil {
		return err
	}
	if s.media != nil && oldImageURL != "" {
		_ = s.media.DeleteOwnedRecipeCover(ctx, userID, oldImageURL)
	}
	return nil
}

func (s *RecipeService) validateAndBuild(ctx context.Context, userID, recipeID uuid.UUID, in SaveRecipeInput) (*domain.Recipe, []uuid.UUID, error) {
	errs := make(map[string]string)

	title := strings.TrimSpace(in.Title)
	if len(title) < 2 {
		errs["title"] = "title must be at least 2 characters"
	}
	if in.PrepTimeMinutes < 0 {
		errs["prep_time_minutes"] = "prep_time_minutes cannot be negative"
	}
	if in.CookTimeMinutes < 0 {
		errs["cook_time_minutes"] = "cook_time_minutes cannot be negative"
	}
	if in.Servings < 0 {
		errs["servings"] = "servings cannot be negative"
	}

	difficulty := strings.ToLower(strings.TrimSpace(in.Difficulty))
	if difficulty != "" && difficulty != "easy" && difficulty != "medium" && difficulty != "hard" {
		errs["difficulty"] = "difficulty must be one of: easy, medium, hard"
	}

	ingredients := make([]domain.Ingredient, 0, len(in.Ingredients))
	for i, ing := range in.Ingredients {
		name := strings.TrimSpace(ing.Name)
		if name == "" {
			errs[fmt.Sprintf("ingredients[%d].name", i)] = "ingredient name is required"
			continue
		}
		ingredients = append(ingredients, domain.Ingredient{
			ID:       uuid.New(),
			RecipeID: recipeID,
			Name:     name,
			Quantity: strings.TrimSpace(ing.Quantity),
			Unit:     strings.TrimSpace(ing.Unit),
			Notes:    strings.TrimSpace(ing.Notes),
			Position: i,
		})
	}

	// Deduplicate video IDs while preserving order.
	dedupVideoIDs := make([]uuid.UUID, 0, len(in.VideoIDs))
	seenVideos := make(map[uuid.UUID]struct{}, len(in.VideoIDs))
	for _, vid := range in.VideoIDs {
		if vid == uuid.Nil {
			errs["video_ids"] = "video_ids must contain valid UUIDs"
			continue
		}
		if _, ok := seenVideos[vid]; !ok {
			seenVideos[vid] = struct{}{}
			dedupVideoIDs = append(dedupVideoIDs, vid)
		}
	}

	if len(errs) > 0 {
		return nil, nil, domain.NewValidationError(errs)
	}

	imageURL := strings.TrimSpace(in.ImageURL)

	// Verify all referenced videos exist and belong to this user.
	if len(dedupVideoIDs) > 0 {
		found, err := s.videos.GetByIDs(ctx, userID, dedupVideoIDs)
		if err != nil {
			return nil, nil, err
		}
		if len(found) != len(dedupVideoIDs) {
			return nil, nil, domain.NewValidationError(map[string]string{
				"video_ids": "one or more selected videos were not found in your saved videos",
			})
		}
		if imageURL == "" {
			byID := make(map[uuid.UUID]domain.Video, len(found))
			for _, v := range found {
				byID[v.ID] = v
			}
			if first, ok := byID[dedupVideoIDs[0]]; ok {
				imageURL = first.ThumbnailURL
			}
		}
	}

	// Normalize tags (lowercase, trimmed, deduplicated).
	tags := make([]string, 0, len(in.Tags))
	seenTags := make(map[string]struct{}, len(in.Tags))
	for _, rawTag := range in.Tags {
		t := strings.ToLower(strings.TrimSpace(rawTag))
		if t == "" {
			continue
		}
		if _, ok := seenTags[t]; !ok {
			seenTags[t] = struct{}{}
			tags = append(tags, t)
		}
	}

	recipe := &domain.Recipe{
		ID:              recipeID,
		UserID:          userID,
		Title:           title,
		Description:     strings.TrimSpace(in.Description),
		Instructions:    strings.TrimSpace(in.Instructions),
		PrepTimeMinutes: in.PrepTimeMinutes,
		CookTimeMinutes: in.CookTimeMinutes,
		Servings:        in.Servings,
		Difficulty:      difficulty,
		Tags:            tags,
		ImageURL:        imageURL,
		Ingredients:     ingredients,
		Videos:          make([]domain.Video, 0),
	}

	return recipe, dedupVideoIDs, nil
}
