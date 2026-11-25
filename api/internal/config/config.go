package config

import (
	"fmt"
	"os"
	"strconv"
	"strings"
	"time"
)

// Config holds all runtime settings loaded from environment variables.
type Config struct {
	AppEnv         string
	Port           int
	DatabaseURL    string
	StorageDriver  string // "postgres" (default) or "memory" (handy for quick local run)
	JWTSecret      string
	AccessTokenTTL time.Duration
	RefreshTokenTTL time.Duration
	YouTubeAPIKey     string
	YouTubeUseMock    bool
	MediaLocalDir     string
	MediaPublicPrefix string
	MediaMaxUploadMB  int
	CORSOrigins       []string
	LogLevel          string
}

// Load reads environment variables and applies safe development defaults.
func Load() (Config, error) {
	cfg := Config{
		AppEnv:            getEnv("APP_ENV", "development"),
		Port:              getEnvInt("PORT", 8080),
		DatabaseURL:       getEnv("DATABASE_URL", "postgres://cooktube:cooktube@localhost:5432/cooktube?sslmode=disable"),
		StorageDriver:     strings.ToLower(getEnv("STORAGE_DRIVER", "postgres")),
		JWTSecret:         getEnv("JWT_SECRET", "dev-only-change-me-in-production-32bytes"),
		AccessTokenTTL:    getEnvDuration("JWT_ACCESS_TTL", 15*time.Minute),
		RefreshTokenTTL:   getEnvDuration("JWT_REFRESH_TTL", 7*24*time.Hour),
		YouTubeAPIKey:     strings.TrimSpace(os.Getenv("YOUTUBE_API_KEY")),
		YouTubeUseMock:    getEnvBool("YOUTUBE_USE_MOCK", false),
		MediaLocalDir:     getEnv("MEDIA_LOCAL_DIR", "./uploads"),
		MediaPublicPrefix: getEnv("MEDIA_PUBLIC_PREFIX", "/uploads"),
		MediaMaxUploadMB:  getEnvInt("MEDIA_MAX_UPLOAD_MB", 5),
		CORSOrigins:       splitCSV(getEnv("CORS_ALLOWED_ORIGINS", "*")),
		LogLevel:          strings.ToLower(getEnv("LOG_LEVEL", "info")),
	}

	if cfg.AppEnv == "production" {
		if len(cfg.JWTSecret) < 32 || cfg.JWTSecret == "dev-only-change-me-in-production-32bytes" {
			return Config{}, fmt.Errorf("JWT_SECRET must be set to a strong secret (>= 32 chars) in production")
		}
		if cfg.StorageDriver == "memory" {
			return Config{}, fmt.Errorf("STORAGE_DRIVER=memory is not allowed in production")
		}
	}

	if cfg.StorageDriver != "postgres" && cfg.StorageDriver != "memory" {
		return Config{}, fmt.Errorf("unsupported STORAGE_DRIVER %q: expected 'postgres' or 'memory'", cfg.StorageDriver)
	}

	return cfg, nil
}

func getEnv(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func getEnvInt(key string, fallback int) int {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	n, err := strconv.Atoi(raw)
	if err != nil {
		return fallback
	}
	return n
}

func getEnvBool(key string, fallback bool) bool {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	b, err := strconv.ParseBool(raw)
	if err != nil {
		return fallback
	}
	return b
}

func getEnvDuration(key string, fallback time.Duration) time.Duration {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	d, err := time.ParseDuration(raw)
	if err != nil {
		return fallback
	}
	return d
}

func splitCSV(raw string) []string {
	parts := strings.Split(raw, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if trimmed := strings.TrimSpace(p); trimmed != "" {
			out = append(out, trimmed)
		}
	}
	if len(out) == 0 {
		return []string{"*"}
	}
	return out
}
