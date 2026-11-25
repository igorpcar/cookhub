package service_test

import (
	"context"
	"errors"
	"testing"
	"time"

	authadapter "github.com/cooktube/api/internal/adapter/auth"
	"github.com/cooktube/api/internal/adapter/memory"
	"github.com/cooktube/api/internal/domain"
	"github.com/cooktube/api/internal/service"
	"golang.org/x/crypto/bcrypt"
)

func newTestAuthService() *service.AuthService {
	store := memory.NewStore()
	hasher := authadapter.NewBcryptHasher(bcrypt.MinCost)
	tokens := authadapter.NewJWTManager("unit-test-secret-key-at-least-32-bytes!", 15*time.Minute, 24*time.Hour)
	return service.NewAuthService(store.UserRepo(), hasher, tokens)
}

func TestAuthRegisterLoginRefresh(t *testing.T) {
	ctx := context.Background()
	svc := newTestAuthService()

	reg, err := svc.Register(ctx, service.RegisterInput{
		Name:     "Maria Chef",
		Email:    "Maria@Example.com",
		Password: "supersecretpassword",
	})
	if err != nil {
		t.Fatalf("Register failed: %v", err)
	}
	if reg.User.Email != "maria@example.com" {
		t.Errorf("expected normalized lowercase email, got %q", reg.User.Email)
	}
	if reg.Tokens.AccessToken == "" || reg.Tokens.RefreshToken == "" {
		t.Fatalf("expected non-empty tokens")
	}

	// Duplicate email returns ErrConflict.
	_, err = svc.Register(ctx, service.RegisterInput{
		Name:     "Outra Maria",
		Email:    "maria@example.com",
		Password: "anotherpassword",
	})
	if !errors.Is(err, domain.ErrConflict) {
		t.Fatalf("expected ErrConflict on duplicate email, got %v", err)
	}

	// Login with valid credentials.
	login, err := svc.Login(ctx, service.LoginInput{
		Email:    "maria@example.com",
		Password: "supersecretpassword",
	})
	if err != nil {
		t.Fatalf("Login failed: %v", err)
	}
	if login.User.ID != reg.User.ID {
		t.Errorf("expected same user ID on login")
	}

	// Login with wrong password returns ErrUnauthorized.
	_, err = svc.Login(ctx, service.LoginInput{
		Email:    "maria@example.com",
		Password: "wrongpassword",
	})
	if !errors.Is(err, domain.ErrUnauthorized) {
		t.Fatalf("expected ErrUnauthorized for bad password, got %v", err)
	}

	// Refresh works with refresh token, fails with access token.
	refreshed, err := svc.Refresh(ctx, login.Tokens.RefreshToken)
	if err != nil {
		t.Fatalf("Refresh failed: %v", err)
	}
	if refreshed.User.ID != reg.User.ID || refreshed.Tokens.AccessToken == "" {
		t.Errorf("unexpected refresh result: %+v", refreshed)
	}

	_, err = svc.Refresh(ctx, login.Tokens.AccessToken)
	if !errors.Is(err, domain.ErrUnauthorized) {
		t.Fatalf("expected ErrUnauthorized when passing access token to Refresh, got %v", err)
	}
}
