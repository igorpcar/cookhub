package domain

import (
	"time"

	"github.com/google/uuid"
)

// Ingredient represents a structured ingredient item inside a recipe.
type Ingredient struct {
	ID       uuid.UUID `json:"id"`
	RecipeID uuid.UUID `json:"-"`
	Name     string    `json:"name"`
	Quantity string    `json:"quantity"`
	Unit     string    `json:"unit"`
	Notes    string    `json:"notes,omitempty"`
	Position int       `json:"position"`
}

// Recipe represents a cooking recipe created by a user, optionally linked to one or more YouTube videos.
type Recipe struct {
	ID              uuid.UUID    `json:"id"`
	UserID          uuid.UUID    `json:"user_id"`
	Title           string       `json:"title"`
	Description     string       `json:"description"`
	Instructions    string       `json:"instructions"`
	PrepTimeMinutes int          `json:"prep_time_minutes"`
	CookTimeMinutes int          `json:"cook_time_minutes"`
	Servings        int          `json:"servings"`
	Difficulty      string       `json:"difficulty,omitempty"`
	Tags            []string     `json:"tags"`
	ImageURL        string       `json:"image_url,omitempty"`
	Ingredients     []Ingredient `json:"ingredients"`
	Videos          []Video      `json:"videos"`
	CreatedAt       time.Time    `json:"created_at"`
	UpdatedAt       time.Time    `json:"updated_at"`
}

// RecipeFilter defines optional filters when listing user recipes.
type RecipeFilter struct {
	Query       string
	Tag         string
	Ingredients []string
	Page        PageRequest
}
