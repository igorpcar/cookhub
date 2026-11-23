package service_test

import (
	"context"
	"errors"
	"testing"

	"github.com/cookhub/api/internal/adapter/memory"
	ytadapter "github.com/cookhub/api/internal/adapter/youtube"
	"github.com/cookhub/api/internal/domain"
	"github.com/cookhub/api/internal/service"
	"github.com/google/uuid"
)

func TestRecipeCRUDAndVideoOwnership(t *testing.T) {
	ctx := context.Background()
	store := memory.NewStore()
	ytMock := ytadapter.NewMockClient()

	playlistSvc := service.NewPlaylistService(store.PlaylistRepo(), store.VideoRepo(), ytMock)
	recipeSvc := service.NewRecipeService(store.RecipeRepo(), store.VideoRepo())

	userA := uuid.New()
	userB := uuid.New()

	// Seed userA with videos from the demo playlist.
	_, err := playlistSvc.AddPlaylist(ctx, userA, service.AddPlaylistInput{
		URL:     "PLcookhubdemo01",
		SyncNow: true,
	})
	if err != nil {
		t.Fatalf("seed playlist failed: %v", err)
	}
	vidsPage, err := playlistSvc.ListVideos(ctx, userA, domain.VideoFilter{
		Page: domain.PageRequest{Page: 1, PageSize: 10},
	})
	if err != nil || len(vidsPage.Items) < 2 {
		t.Fatalf("expected at least 2 seeded videos, got %d (err=%v)", len(vidsPage.Items), err)
	}
	v1 := vidsPage.Items[0]
	v2 := vidsPage.Items[1]

	// Create recipe selecting 2 videos and ingredients.
	created, err := recipeSvc.Create(ctx, userA, service.SaveRecipeInput{
		Title:           "Jantar Italiano Completo",
		Description:     "Combinação de lasanha com dicas do vídeo de risoto",
		Instructions:    "1. Prepare o molho. 2. Monte e asse por 40min.",
		PrepTimeMinutes: 30,
		CookTimeMinutes: 45,
		Servings:        6,
		Difficulty:      "Medium",
		Tags:            []string{"Italiana", "jantar", "italiana"},
		Ingredients: []service.IngredientInput{
			{Name: "Carne moída", Quantity: "500", Unit: "g"},
			{Name: "Massa de lasanha", Quantity: "1", Unit: "pacote"},
		},
		VideoIDs: []uuid.UUID{v1.ID, v2.ID, v1.ID}, // duplicate should be deduplicated
	})
	if err != nil {
		t.Fatalf("Create recipe failed: %v", err)
	}
	if len(created.Videos) != 2 {
		t.Fatalf("expected 2 deduplicated videos, got %d", len(created.Videos))
	}
	if len(created.Ingredients) != 2 {
		t.Fatalf("expected 2 ingredients, got %d", len(created.Ingredients))
	}
	if len(created.Tags) != 2 {
		t.Fatalf("expected 2 normalized unique tags, got %v", created.Tags)
	}
	if created.ImageURL != v1.ThumbnailURL {
		t.Errorf("expected default image_url from first video (%q), got %q", v1.ThumbnailURL, created.ImageURL)
	}

	// User B cannot create a recipe referencing User A's video.
	_, err = recipeSvc.Create(ctx, userB, service.SaveRecipeInput{
		Title:    "Tentativa Indevida",
		VideoIDs: []uuid.UUID{v1.ID},
	})
	if !errors.Is(err, domain.ErrInvalidInput) {
		t.Fatalf("expected ErrInvalidInput when referencing another user's video, got %v", err)
	}

	// Update recipe.
	updated, err := recipeSvc.Update(ctx, userA, created.ID, service.SaveRecipeInput{
		Title:        "Lasanha Especial da Casa",
		Description:  "Versão simplificada com 1 vídeo",
		Instructions: "Asse até dourar.",
		Difficulty:   "easy",
		Tags:         []string{"massa"},
		Ingredients: []service.IngredientInput{
			{Name: "Queijo muçarela", Quantity: "300", Unit: "g"},
		},
		VideoIDs: []uuid.UUID{v1.ID},
	})
	if err != nil {
		t.Fatalf("Update recipe failed: %v", err)
	}
	if updated.Title != "Lasanha Especial da Casa" || len(updated.Videos) != 1 || len(updated.Ingredients) != 1 {
		t.Fatalf("unexpected updated recipe: %+v", updated)
	}

	// Delete recipe does not delete underlying videos.
	if err := recipeSvc.Delete(ctx, userA, created.ID); err != nil {
		t.Fatalf("Delete recipe failed: %v", err)
	}
	if _, err := recipeSvc.GetByID(ctx, userA, created.ID); !errors.Is(err, domain.ErrNotFound) {
		t.Fatalf("expected ErrNotFound after delete, got %v", err)
	}

	stillSaved, err := playlistSvc.ListVideos(ctx, userA, domain.VideoFilter{Page: domain.PageRequest{Page: 1, PageSize: 10}})
	if err != nil || stillSaved.TotalItems != vidsPage.TotalItems {
		t.Fatalf("expected saved videos to remain intact after deleting recipe")
	}
}
