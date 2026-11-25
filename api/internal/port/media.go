package port

import (
	"context"
	"io"
)

// MediaStorage persists and removes uploaded binary media files (e.g. local disk or S3).
type MediaStorage interface {
	Save(ctx context.Context, key string, r io.Reader, contentType string, size int64) (publicURL string, err error)
	Delete(ctx context.Context, key string) error
}
