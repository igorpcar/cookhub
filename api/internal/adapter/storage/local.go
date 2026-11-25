package storage

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
)

// LocalMediaStorage stores uploaded media files on local disk and serves them over HTTP.
type LocalMediaStorage struct {
	baseDir      string
	publicPrefix string
}

// NewLocalMediaStorage ensures baseDir exists and returns a local-disk MediaStorage adapter.
func NewLocalMediaStorage(baseDir, publicPrefix string) (*LocalMediaStorage, error) {
	cleanedDir := filepath.Clean(strings.TrimSpace(baseDir))
	if cleanedDir == "" || cleanedDir == "." {
		cleanedDir = "uploads"
	}
	absDir, err := filepath.Abs(cleanedDir)
	if err != nil {
		return nil, fmt.Errorf("resolve media dir: %w", err)
	}
	if err := os.MkdirAll(absDir, 0o755); err != nil {
		return nil, fmt.Errorf("create media dir %q: %w", absDir, err)
	}

	prefix := strings.TrimSpace(publicPrefix)
	if prefix == "" {
		prefix = "/uploads"
	}
	prefix = strings.TrimRight(prefix, "/")
	if !strings.HasPrefix(prefix, "/") && !strings.HasPrefix(prefix, "http://") && !strings.HasPrefix(prefix, "https://") {
		prefix = "/" + prefix
	}

	return &LocalMediaStorage{
		baseDir:      absDir,
		publicPrefix: prefix,
	}, nil
}

// PublicPrefix returns the configured public URL prefix for stored assets.
func (s *LocalMediaStorage) PublicPrefix() string {
	return s.publicPrefix
}

// Save writes r atomically to <baseDir>/<key> and returns its public URL.
func (s *LocalMediaStorage) Save(ctx context.Context, key string, r io.Reader, _ string, _ int64) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}

	relKey, fullPath, err := s.resolveSafePath(key)
	if err != nil {
		return "", err
	}

	dir := filepath.Dir(fullPath)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", fmt.Errorf("create media subdir: %w", err)
	}

	tmp, err := os.CreateTemp(dir, ".upload-*")
	if err != nil {
		return "", fmt.Errorf("create temp upload file: %w", err)
	}
	tmpName := tmp.Name()
	cleanupTmp := true
	defer func() {
		if cleanupTmp {
			_ = os.Remove(tmpName)
		}
	}()

	if _, err := io.Copy(tmp, r); err != nil {
		_ = tmp.Close()
		return "", fmt.Errorf("write upload file: %w", err)
	}
	if err := tmp.Chmod(0o644); err != nil {
		_ = tmp.Close()
		return "", fmt.Errorf("chmod upload file: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return "", fmt.Errorf("close upload file: %w", err)
	}

	if err := os.Rename(tmpName, fullPath); err != nil {
		return "", fmt.Errorf("finalize upload file: %w", err)
	}
	cleanupTmp = false

	return s.publicPrefix + "/" + relKey, nil
}

// Delete removes <baseDir>/<key> if it exists.
func (s *LocalMediaStorage) Delete(ctx context.Context, key string) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	_, fullPath, err := s.resolveSafePath(key)
	if err != nil {
		return err
	}
	if err := os.Remove(fullPath); err != nil && !errors.Is(err, os.ErrNotExist) {
		return fmt.Errorf("delete media file: %w", err)
	}
	return nil
}

// Handler returns an HTTP handler serving stored files with nosniff and immutable cache headers.
// Mount with http.StripPrefix("/uploads", storage.Handler()).
func (s *LocalMediaStorage) Handler() http.Handler {
	fs := http.FileServer(noDirListingFS{http.Dir(s.baseDir)})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		fs.ServeHTTP(w, r)
	})
}

func (s *LocalMediaStorage) resolveSafePath(rawKey string) (string, string, error) {
	trimmed := strings.TrimSpace(rawKey)
	if trimmed == "" || strings.Contains(trimmed, "\\") {
		return "", "", fmt.Errorf("invalid media key")
	}

	cleaned := path.Clean("/" + trimmed)
	rel := strings.TrimPrefix(cleaned, "/")
	if rel == "" || rel == "." || strings.HasPrefix(rel, "..") {
		return "", "", fmt.Errorf("invalid media key")
	}

	fullPath := filepath.Join(s.baseDir, filepath.FromSlash(rel))
	if fullPath != s.baseDir && !strings.HasPrefix(fullPath, s.baseDir+string(filepath.Separator)) {
		return "", "", fmt.Errorf("media key escapes base directory")
	}

	return rel, fullPath, nil
}

type noDirListingFS struct {
	fs http.FileSystem
}

func (n noDirListingFS) Open(name string) (http.File, error) {
	f, err := n.fs.Open(name)
	if err != nil {
		return nil, err
	}
	info, err := f.Stat()
	if err != nil {
		_ = f.Close()
		return nil, err
	}
	if info.IsDir() {
		_ = f.Close()
		return nil, os.ErrNotExist
	}
	return f, nil
}
