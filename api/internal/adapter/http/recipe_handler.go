package httpapi

import (
	"log/slog"
	"net/http"
	"strings"

	"github.com/cooktube/api/internal/domain"
	"github.com/cooktube/api/internal/service"
)

type RecipeHandler struct {
	recipes *service.RecipeService
	logger  *slog.Logger
}

func NewRecipeHandler(recipes *service.RecipeService, logger *slog.Logger) *RecipeHandler {
	return &RecipeHandler{recipes: recipes, logger: logger}
}

func (h *RecipeHandler) Create(w http.ResponseWriter, r *http.Request) {
	userID, ok := UserIDFromContext(r.Context())
	if !ok {
		writeError(w, h.logger, domain.ErrUnauthorized)
		return
	}

	var req service.SaveRecipeInput
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, h.logger, err)
		return
	}

	recipe, err := h.recipes.Create(r.Context(), userID, req)
	if err != nil {
		writeError(w, h.logger, err)
		return
	}
	writeJSON(w, http.StatusCreated, recipe)
}

func (h *RecipeHandler) List(w http.ResponseWriter, r *http.Request) {
	userID, ok := UserIDFromContext(r.Context())
	if !ok {
		writeError(w, h.logger, domain.ErrUnauthorized)
		return
	}

	q := r.URL.Query()
	rawIngredients := q.Get("ingredient")
	if rawIngredients == "" {
		rawIngredients = q.Get("ingredients")
	}
	var ingredients []string
	if rawIngredients != "" {
		ingredients = strings.Split(rawIngredients, ",")
	}

	res, err := h.recipes.List(r.Context(), userID, domain.RecipeFilter{
		Query:       q.Get("q"),
		Tag:         q.Get("tag"),
		Ingredients: ingredients,
		Page:        parsePageQuery(r),
	})
	if err != nil {
		writeError(w, h.logger, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (h *RecipeHandler) GetByID(w http.ResponseWriter, r *http.Request) {
	userID, ok := UserIDFromContext(r.Context())
	if !ok {
		writeError(w, h.logger, domain.ErrUnauthorized)
		return
	}

	recipeID, err := parseUUIDParam(r, "id")
	if err != nil {
		writeError(w, h.logger, err)
		return
	}

	recipe, err := h.recipes.GetByID(r.Context(), userID, recipeID)
	if err != nil {
		writeError(w, h.logger, err)
		return
	}
	writeJSON(w, http.StatusOK, recipe)
}

func (h *RecipeHandler) Update(w http.ResponseWriter, r *http.Request) {
	userID, ok := UserIDFromContext(r.Context())
	if !ok {
		writeError(w, h.logger, domain.ErrUnauthorized)
		return
	}

	recipeID, err := parseUUIDParam(r, "id")
	if err != nil {
		writeError(w, h.logger, err)
		return
	}

	var req service.SaveRecipeInput
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, h.logger, err)
		return
	}

	recipe, err := h.recipes.Update(r.Context(), userID, recipeID, req)
	if err != nil {
		writeError(w, h.logger, err)
		return
	}
	writeJSON(w, http.StatusOK, recipe)
}

func (h *RecipeHandler) Delete(w http.ResponseWriter, r *http.Request) {
	userID, ok := UserIDFromContext(r.Context())
	if !ok {
		writeError(w, h.logger, domain.ErrUnauthorized)
		return
	}

	recipeID, err := parseUUIDParam(r, "id")
	if err != nil {
		writeError(w, h.logger, err)
		return
	}

	if err := h.recipes.Delete(r.Context(), userID, recipeID); err != nil {
		writeError(w, h.logger, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
