package auth

import (
	"errors"
	"testing"
	"time"

	"github.com/cooktube/api/internal/domain"
	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"
)

func TestBcryptHasher(t *testing.T) {
	h := NewBcryptHasher(bcrypt.MinCost)
	hash, err := h.Hash("my-password-123")
	if err != nil {
		t.Fatalf("Hash failed: %v", err)
	}
	if err := h.Compare(hash, "my-password-123"); err != nil {
		t.Fatalf("Compare should succeed for matching password: %v", err)
	}
	if err := h.Compare(hash, "wrong-password"); err == nil {
		t.Fatalf("Compare should fail for wrong password")
	}
}

func TestJWTManager(t *testing.T) {
	mgr := NewJWTManager("test-secret-32-bytes-minimum-key!", time.Minute, time.Hour)
	userID := uuid.New()

	pair, err := mgr.GeneratePair(userID, "chef@cooktube.dev")
	if err != nil {
		t.Fatalf("GeneratePair failed: %v", err)
	}

	claims, err := mgr.ParseAccessToken(pair.AccessToken)
	if err != nil {
		t.Fatalf("ParseAccessToken failed: %v", err)
	}
	if claims.UserID != userID || claims.Email != "chef@cooktube.dev" {
		t.Errorf("unexpected claims: %+v", claims)
	}

	// Refresh token cannot be used as access token and vice versa.
	if _, err := mgr.ParseAccessToken(pair.RefreshToken); !errors.Is(err, domain.ErrUnauthorized) {
		t.Errorf("expected ErrUnauthorized for refresh token passed to ParseAccessToken, got %v", err)
	}
	if _, err := mgr.ParseRefreshToken(pair.AccessToken); !errors.Is(err, domain.ErrUnauthorized) {
		t.Errorf("expected ErrUnauthorized for access token passed to ParseRefreshToken, got %v", err)
	}

	// Token signed with another secret fails validation.
	other := NewJWTManager("another-secret-32-bytes-minimum!!", time.Minute, time.Hour)
	if _, err := other.ParseAccessToken(pair.AccessToken); !errors.Is(err, domain.ErrUnauthorized) {
		t.Errorf("expected ErrUnauthorized for wrong secret, got %v", err)
	}

	// Expired token fails validation.
	expiredMgr := NewJWTManager("test-secret-32-bytes-minimum-key!", -time.Second, time.Hour)
	expPair, err := expiredMgr.GeneratePair(userID, "chef@cooktube.dev")
	if err != nil {
		t.Fatalf("GeneratePair expired failed: %v", err)
	}
	if _, err := mgr.ParseAccessToken(expPair.AccessToken); !errors.Is(err, domain.ErrUnauthorized) {
		t.Errorf("expected ErrUnauthorized for expired token, got %v", err)
	}
}
