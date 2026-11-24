package port

import (
	"time"

	"github.com/google/uuid"
)

// PasswordHasher hashes and verifies user passwords.
type PasswordHasher interface {
	Hash(password string) (string, error)
	Compare(hash, password string) error
}

// TokenPair represents an access + refresh JWT pair.
type TokenPair struct {
	AccessToken  string    `json:"access_token"`
	RefreshToken string    `json:"refresh_token"`
	TokenType    string    `json:"token_type"`
	ExpiresAt    time.Time `json:"expires_at"`
}

// TokenClaims represents validated claims extracted from a JWT.
type TokenClaims struct {
	UserID uuid.UUID
	Email  string
	Kind   string // "access" or "refresh"
}

// TokenManager issues and validates authentication tokens.
type TokenManager interface {
	GeneratePair(userID uuid.UUID, email string) (TokenPair, error)
	ParseAccessToken(token string) (*TokenClaims, error)
	ParseRefreshToken(token string) (*TokenClaims, error)
}
