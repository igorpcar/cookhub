package auth

import (
	"fmt"
	"time"

	"github.com/cooktube/api/internal/domain"
	"github.com/cooktube/api/internal/port"
	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
)

const (
	tokenKindAccess  = "access"
	tokenKindRefresh = "refresh"
)

type jwtClaims struct {
	Email string `json:"email"`
	Kind  string `json:"kind"`
	jwt.RegisteredClaims
}

// JWTManager implements port.TokenManager using HMAC-SHA256 JWTs.
type JWTManager struct {
	secret     []byte
	accessTTL  time.Duration
	refreshTTL time.Duration
	issuer     string
}

func NewJWTManager(secret string, accessTTL, refreshTTL time.Duration) *JWTManager {
	return &JWTManager{
		secret:     []byte(secret),
		accessTTL:  accessTTL,
		refreshTTL: refreshTTL,
		issuer:     "cooktube-api",
	}
}

func (m *JWTManager) GeneratePair(userID uuid.UUID, email string) (port.TokenPair, error) {
	now := time.Now().UTC()
	accessExp := now.Add(m.accessTTL)
	refreshExp := now.Add(m.refreshTTL)

	accessToken, err := m.sign(userID, email, tokenKindAccess, now, accessExp)
	if err != nil {
		return port.TokenPair{}, err
	}
	refreshToken, err := m.sign(userID, email, tokenKindRefresh, now, refreshExp)
	if err != nil {
		return port.TokenPair{}, err
	}

	return port.TokenPair{
		AccessToken:  accessToken,
		RefreshToken: refreshToken,
		TokenType:    "Bearer",
		ExpiresAt:    accessExp,
	}, nil
}

func (m *JWTManager) ParseAccessToken(tokenStr string) (*port.TokenClaims, error) {
	return m.parse(tokenStr, tokenKindAccess)
}

func (m *JWTManager) ParseRefreshToken(tokenStr string) (*port.TokenClaims, error) {
	return m.parse(tokenStr, tokenKindRefresh)
}

func (m *JWTManager) sign(userID uuid.UUID, email, kind string, issuedAt, expiresAt time.Time) (string, error) {
	claims := jwtClaims{
		Email: email,
		Kind:  kind,
		RegisteredClaims: jwt.RegisteredClaims{
			ID:        uuid.NewString(),
			Subject:   userID.String(),
			Issuer:    m.issuer,
			IssuedAt:  jwt.NewNumericDate(issuedAt),
			ExpiresAt: jwt.NewNumericDate(expiresAt),
		},
	}
	tok := jwt.NewWithClaims(jwt.SigningMethodHS256, claims)
	return tok.SignedString(m.secret)
}

func (m *JWTManager) parse(tokenStr, expectedKind string) (*port.TokenClaims, error) {
	parsed, err := jwt.ParseWithClaims(tokenStr, &jwtClaims{}, func(t *jwt.Token) (any, error) {
		if _, ok := t.Method.(*jwt.SigningMethodHMAC); !ok {
			return nil, fmt.Errorf("unexpected signing method: %v", t.Header["alg"])
		}
		return m.secret, nil
	}, jwt.WithIssuer(m.issuer))
	if err != nil {
		return nil, fmt.Errorf("%w: %v", domain.ErrUnauthorized, err)
	}

	claims, ok := parsed.Claims.(*jwtClaims)
	if !ok || !parsed.Valid || claims.Kind != expectedKind {
		return nil, domain.ErrUnauthorized
	}

	userID, err := uuid.Parse(claims.Subject)
	if err != nil {
		return nil, domain.ErrUnauthorized
	}

	return &port.TokenClaims{
		UserID: userID,
		Email:  claims.Email,
		Kind:   claims.Kind,
	}, nil
}
