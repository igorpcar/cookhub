package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	authadapter "github.com/cooktube/api/internal/adapter/auth"
	httpapi "github.com/cooktube/api/internal/adapter/http"
	"github.com/cooktube/api/internal/adapter/memory"
	"github.com/cooktube/api/internal/adapter/postgres"
	storageadapter "github.com/cooktube/api/internal/adapter/storage"
	ytadapter "github.com/cooktube/api/internal/adapter/youtube"
	"github.com/cooktube/api/internal/config"
	"github.com/cooktube/api/internal/port"
	"github.com/cooktube/api/internal/service"
)

func main() {
	if err := run(); err != nil {
		fmt.Fprintf(os.Stderr, "cooktube api fatal error: %v\n", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}

	logger := newLogger(cfg.LogLevel, cfg.AppEnv)
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	// Storage wiring (PostgreSQL by default; in-memory available for quick local experiments).
	var (
		userRepo     port.UserRepository
		playlistRepo port.PlaylistRepository
		videoRepo    port.VideoRepository
		recipeRepo   port.RecipeRepository
		healthCheck  func(context.Context) error
		cleanup      = func() {}
	)

	switch cfg.StorageDriver {
	case "postgres":
		pool, err := postgres.NewPool(ctx, cfg.DatabaseURL)
		if err != nil {
			return err
		}
		cleanup = pool.Close

		if err := postgres.RunMigrations(ctx, pool); err != nil {
			pool.Close()
			return fmt.Errorf("run migrations: %w", err)
		}
		logger.Info("database connected and migrations applied")

		userRepo = postgres.NewUserRepo(pool)
		playlistRepo = postgres.NewPlaylistRepo(pool)
		videoRepo = postgres.NewVideoRepo(pool)
		recipeRepo = postgres.NewRecipeRepo(pool)
		healthCheck = func(ctx context.Context) error { return pool.Ping(ctx) }

	case "memory":
		logger.Warn("running with in-memory storage (data will not persist across restarts)")
		store := memory.NewStore()
		userRepo = store.UserRepo()
		playlistRepo = store.PlaylistRepo()
		videoRepo = store.VideoRepo()
		recipeRepo = store.RecipeRepo()
	}
	defer cleanup()

	// YouTube client wiring: official Data API v3 when YOUTUBE_API_KEY is present,
	// or deterministic mock client when explicitly requested / missing key in dev.
	var ytClient port.YouTubeClient
	if cfg.YouTubeUseMock || (cfg.YouTubeAPIKey == "" && cfg.AppEnv != "production") {
		logger.Warn("using mock YouTube client (set YOUTUBE_API_KEY and YOUTUBE_USE_MOCK=false for live YouTube sync)")
		ytClient = ytadapter.NewMockClient()
	} else {
		ytClient = ytadapter.NewClient(cfg.YouTubeAPIKey, nil)
	}

	// Local media storage for user-uploaded recipe cover photos.
	mediaStorage, err := storageadapter.NewLocalMediaStorage(cfg.MediaLocalDir, cfg.MediaPublicPrefix)
	if err != nil {
		return fmt.Errorf("init local media storage: %w", err)
	}
	maxUploadBytes := int64(cfg.MediaMaxUploadMB) << 20
	mediaSvc := service.NewMediaService(mediaStorage, maxUploadBytes, mediaStorage.PublicPrefix())

	// Auth & domain services.
	hasher := authadapter.NewBcryptHasher(0)
	tokens := authadapter.NewJWTManager(cfg.JWTSecret, cfg.AccessTokenTTL, cfg.RefreshTokenTTL)

	authSvc := service.NewAuthService(userRepo, hasher, tokens)
	playlistSvc := service.NewPlaylistService(playlistRepo, videoRepo, ytClient)
	recipeSvc := service.NewRecipeService(recipeRepo, videoRepo).WithMediaService(mediaSvc)

	router := httpapi.NewRouter(httpapi.RouterDeps{
		Logger:            logger,
		TokenManager:      tokens,
		AuthService:       authSvc,
		PlaylistService:   playlistSvc,
		RecipeService:     recipeSvc,
		MediaService:      mediaSvc,
		MediaHandler:      mediaStorage.Handler(),
		MediaPublicPrefix: mediaStorage.PublicPrefix(),
		CORSOrigins:       cfg.CORSOrigins,
		HealthCheck:       healthCheck,
	})

	srv := &http.Server{
		Addr:              fmt.Sprintf(":%d", cfg.Port),
		Handler:           router,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	errCh := make(chan error, 1)
	go func() {
		logger.Info("cooktube api listening", slog.String("addr", srv.Addr), slog.String("env", cfg.AppEnv))
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			errCh <- err
		}
	}()

	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
		logger.Info("shutting down cooktube api gracefully")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		return srv.Shutdown(shutdownCtx)
	}
}

func newLogger(levelStr, env string) *slog.Logger {
	var level slog.Level
	switch levelStr {
	case "debug":
		level = slog.LevelDebug
	case "warn":
		level = slog.LevelWarn
	case "error":
		level = slog.LevelError
	default:
		level = slog.LevelInfo
	}

	opts := &slog.HandlerOptions{Level: level}
	if env == "production" {
		return slog.New(slog.NewJSONHandler(os.Stdout, opts))
	}
	return slog.New(slog.NewTextHandler(os.Stdout, opts))
}
