package migrations

import "embed"

// Files embeds all SQL migration files so the binary can apply them at startup.
//
//go:embed *.sql
var Files embed.FS
