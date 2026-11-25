package httpapi

import (
	"context"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/cooktube/api/internal/port"
	"github.com/cooktube/api/internal/service"
	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/go-chi/cors"
)

// RouterDeps groups all dependencies required to assemble the HTTP API router.
type RouterDeps struct {
	Logger            *slog.Logger
	TokenManager      port.TokenManager
	AuthService       *service.AuthService
	PlaylistService   *service.PlaylistService
	RecipeService     *service.RecipeService
	MediaService      *service.MediaService
	MediaHandler      http.Handler
	MediaPublicPrefix string
	CORSOrigins       []string
	HealthCheck       func(ctx context.Context) error
}

// NewRouter constructs the chi HTTP router with middlewares and versioned `/api/v1` endpoints.
func NewRouter(deps RouterDeps) http.Handler {
	r := chi.NewRouter()

	r.Use(middleware.RequestID)
	r.Use(middleware.RealIP)
	r.Use(middleware.Recoverer)
	r.Use(middleware.Timeout(30 * time.Second))
	r.Use(cors.Handler(cors.Options{
		AllowedOrigins:   deps.CORSOrigins,
		AllowedMethods:   []string{"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"},
		AllowedHeaders:   []string{"Accept", "Authorization", "Content-Type"},
		ExposedHeaders:   []string{"Link"},
		AllowCredentials: false,
		MaxAge:           300,
	}))
	if deps.Logger != nil {
		r.Use(RequestLogger(deps.Logger))
	}

	authH := NewAuthHandler(deps.AuthService, deps.Logger)
	playlistH := NewPlaylistHandler(deps.PlaylistService, deps.Logger)
	videoH := NewVideoHandler(deps.PlaylistService, deps.Logger)
	recipeH := NewRecipeHandler(deps.RecipeService, deps.Logger)
	uploadH := NewUploadHandler(deps.MediaService, deps.Logger)

	r.Get("/health", func(w http.ResponseWriter, r *http.Request) {
		if deps.HealthCheck != nil {
			if err := deps.HealthCheck(r.Context()); err != nil {
				writeJSON(w, http.StatusServiceUnavailable, map[string]string{
					"status": "degraded",
					"error":  "database unreachable",
				})
				return
			}
		}
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
	})

	r.Get("/", servePlayground)
	r.Get("/docs", servePlayground)
	r.Get("/openapi.yaml", serveOpenAPI)

	if deps.MediaHandler != nil {
		prefix := strings.TrimRight(strings.TrimSpace(deps.MediaPublicPrefix), "/")
		if prefix == "" || !strings.HasPrefix(prefix, "/") {
			prefix = "/uploads"
		}
		r.Handle(prefix+"/*", http.StripPrefix(prefix, deps.MediaHandler))
	}

	r.Route("/api/v1", func(r chi.Router) {
		// Public auth endpoints
		r.Route("/auth", func(r chi.Router) {
			r.Post("/register", authH.Register)
			r.Post("/login", authH.Login)
			r.Post("/refresh", authH.Refresh)
		})

		// Protected endpoints (JWT Bearer required)
		r.Group(func(r chi.Router) {
			r.Use(AuthMiddleware(deps.TokenManager, deps.Logger))

			r.Get("/auth/me", authH.Me)

			r.Route("/playlists", func(r chi.Router) {
				r.Post("/", playlistH.Create)
				r.Get("/", playlistH.List)
				r.Get("/{id}", playlistH.GetByID)
				r.Post("/{id}/sync", playlistH.Sync)
				r.Delete("/{id}", playlistH.Delete)
				r.Get("/{id}/videos", videoH.ListByPlaylist)
			})

			r.Get("/videos", videoH.List)

			r.Post("/uploads/recipe-image", uploadH.UploadRecipeImage)

			r.Route("/recipes", func(r chi.Router) {
				r.Post("/", recipeH.Create)
				r.Get("/", recipeH.List)
				r.Get("/{id}", recipeH.GetByID)
				r.Put("/{id}", recipeH.Update)
				r.Delete("/{id}", recipeH.Delete)
			})
		})
	})

	return r
}
