package httpapi_test

import (
	"bytes"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	authadapter "github.com/cooktube/api/internal/adapter/auth"
	httpapi "github.com/cooktube/api/internal/adapter/http"
	"github.com/cooktube/api/internal/adapter/memory"
	storageadapter "github.com/cooktube/api/internal/adapter/storage"
	ytadapter "github.com/cooktube/api/internal/adapter/youtube"
	"github.com/cooktube/api/internal/domain"
	"github.com/cooktube/api/internal/port"
	"github.com/cooktube/api/internal/service"
	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"
)

type testApp struct {
	handler http.Handler
	ytMock  *ytadapter.MockClient
}

func newTestApp() *testApp {
	store := memory.NewStore()
	ytMock := ytadapter.NewMockClient()
	hasher := authadapter.NewBcryptHasher(bcrypt.MinCost)
	tokens := authadapter.NewJWTManager("integration-test-secret-32-bytes!!", 15*time.Minute, 24*time.Hour)

	authSvc := service.NewAuthService(store.UserRepo(), hasher, tokens)
	playlistSvc := service.NewPlaylistService(store.PlaylistRepo(), store.VideoRepo(), ytMock)
	recipeSvc := service.NewRecipeService(store.RecipeRepo(), store.VideoRepo())

	router := httpapi.NewRouter(httpapi.RouterDeps{
		TokenManager:    tokens,
		AuthService:     authSvc,
		PlaylistService: playlistSvc,
		RecipeService:   recipeSvc,
		CORSOrigins:     []string{"*"},
	})
	return &testApp{handler: router, ytMock: ytMock}
}

func (a *testApp) doJSON(t *testing.T, method, path, token string, body any) *httptest.ResponseRecorder {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			t.Fatalf("encode body: %v", err)
		}
	}
	req := httptest.NewRequest(method, path, &buf)
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	rec := httptest.NewRecorder()
	a.handler.ServeHTTP(rec, req)
	return rec
}

func decodeBody[T any](t *testing.T, rec *httptest.ResponseRecorder) T {
	t.Helper()
	var out T
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("decode response (%d) %q: %v", rec.Code, rec.Body.String(), err)
	}
	return out
}

func TestEndToEndCookTubeFlow(t *testing.T) {
	app := newTestApp()

	// 1. Health endpoint.
	healthRes := app.doJSON(t, http.MethodGet, "/health", "", nil)
	if healthRes.Code != http.StatusOK {
		t.Fatalf("expected 200 on /health, got %d", healthRes.Code)
	}

	// 2. Protected route rejects unauthenticated access.
	unauthRes := app.doJSON(t, http.MethodGet, "/api/v1/videos", "", nil)
	if unauthRes.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 without token, got %d", unauthRes.Code)
	}

	// 3. Register User A & Login.
	regRes := app.doJSON(t, http.MethodPost, "/api/v1/auth/register", "", map[string]string{
		"name":     "Ana Cozinheira",
		"email":    "ana@cooktube.dev",
		"password": "password123",
	})
	if regRes.Code != http.StatusCreated {
		t.Fatalf("expected 201 on register, got %d: %s", regRes.Code, regRes.Body.String())
	}

	loginRes := app.doJSON(t, http.MethodPost, "/api/v1/auth/login", "", map[string]string{
		"email":    "ana@cooktube.dev",
		"password": "password123",
	})
	if loginRes.Code != http.StatusOK {
		t.Fatalf("expected 200 on login, got %d: %s", loginRes.Code, loginRes.Body.String())
	}
	authA := decodeBody[service.AuthResponse](t, loginRes)
	tokenA := authA.Tokens.AccessToken

	// Check /auth/me.
	meRes := app.doJSON(t, http.MethodGet, "/api/v1/auth/me", tokenA, nil)
	if meRes.Code != http.StatusOK {
		t.Fatalf("expected 200 on /auth/me, got %d", meRes.Code)
	}

	// 4. Register a public YouTube playlist (creates record and pulls videos into the database).
	addPLRes := app.doJSON(t, http.MethodPost, "/api/v1/playlists", tokenA, map[string]any{
		"url": "https://www.youtube.com/playlist?list=PLcooktubedemo01",
	})
	if addPLRes.Code != http.StatusCreated {
		t.Fatalf("expected 201 on add playlist, got %d: %s", addPLRes.Code, addPLRes.Body.String())
	}
	syncOut := decodeBody[domain.SyncResult](t, addPLRes)
	if syncOut.Added != 3 || syncOut.Total != 3 {
		t.Fatalf("expected 3 videos added on initial sync, got %+v", syncOut)
	}

	// Duplicate playlist returns 409 Conflict.
	dupPLRes := app.doJSON(t, http.MethodPost, "/api/v1/playlists", tokenA, map[string]any{
		"url": "PLcooktubedemo01",
	})
	if dupPLRes.Code != http.StatusConflict {
		t.Fatalf("expected 409 on duplicate playlist, got %d: %s", dupPLRes.Code, dupPLRes.Body.String())
	}

	// Unknown sync_now field is rejected.
	invalidSyncParamRes := app.doJSON(t, http.MethodPost, "/api/v1/playlists", tokenA, map[string]any{
		"url":      "https://www.youtube.com/playlist?list=PLcooktubedemo02",
		"sync_now": false,
	})
	if invalidSyncParamRes.Code != http.StatusUnprocessableEntity {
		t.Fatalf("expected 422 when passing removed sync_now field, got %d: %s", invalidSyncParamRes.Code, invalidSyncParamRes.Body.String())
	}

	// 5. List paginated videos.
	vidsRes := app.doJSON(t, http.MethodGet, "/api/v1/videos?page=1&page_size=2", tokenA, nil)
	if vidsRes.Code != http.StatusOK {
		t.Fatalf("expected 200 on GET /videos, got %d: %s", vidsRes.Code, vidsRes.Body.String())
	}
	vidsPage := decodeBody[domain.PageResult[domain.Video]](t, vidsRes)
	if len(vidsPage.Items) != 2 || vidsPage.TotalItems != 3 || !vidsPage.HasNext {
		t.Fatalf("unexpected paginated videos response: %+v", vidsPage)
	}

	// 6. Sync playlist after YouTube gains a 4th video.
	app.ytMock.SetPlaylist(&port.RemotePlaylist{
		YouTubePlaylistID: "PLcooktubedemo01",
		Title:             "Receitas Favoritas da Semana",
		ChannelTitle:      "CookTube Demo Channel",
		Videos: []port.RemoteVideo{
			{YouTubeVideoID: "vid_lasanha_01", Title: "Lasanha à Bolonhesa Clássica", VideoURL: ytadapter.CanonicalVideoURL("vid_lasanha_01"), Position: 0},
			{YouTubeVideoID: "vid_risoto_02", Title: "Risoto de Cogumelos Perfeito", VideoURL: ytadapter.CanonicalVideoURL("vid_risoto_02"), Position: 1},
			{YouTubeVideoID: "vid_bolo_03", Title: "Bolo de Cenoura com Cobertura de Chocolate", VideoURL: ytadapter.CanonicalVideoURL("vid_bolo_03"), Position: 2},
			{YouTubeVideoID: "vid_pudim_04", Title: "Pudim de Leite Condensado sem Furinhos", VideoURL: ytadapter.CanonicalVideoURL("vid_pudim_04"), Position: 3},
		},
	})
	resyncRes := app.doJSON(t, http.MethodPost, "/api/v1/playlists/"+syncOut.Playlist.ID.String()+"/sync", tokenA, nil)
	if resyncRes.Code != http.StatusOK {
		t.Fatalf("expected 200 on playlist sync, got %d: %s", resyncRes.Code, resyncRes.Body.String())
	}
	resyncOut := decodeBody[domain.SyncResult](t, resyncRes)
	if resyncOut.Added != 1 || resyncOut.Total != 4 {
		t.Fatalf("expected 1 added and 4 total on resync, got %+v", resyncOut)
	}

	// 7. Create a recipe linking 2 videos from the playlist.
	createRecRes := app.doJSON(t, http.MethodPost, "/api/v1/recipes", tokenA, map[string]any{
		"title":             "Almoço de Domingo",
		"description":       "Lasanha clássica com dicas extras de preparo",
		"instructions":      "Monte em camadas e leve ao forno a 180°C.",
		"prep_time_minutes": 25,
		"cook_time_minutes": 40,
		"servings":          4,
		"difficulty":        "medium",
		"tags":              []string{"domingo", "massa"},
		"ingredients": []map[string]string{
			{"name": "Molho de tomate", "quantity": "2", "unit": "xícaras"},
			{"name": "Queijo parmesão", "quantity": "150", "unit": "g"},
		},
		"video_ids": []uuid.UUID{vidsPage.Items[0].ID, vidsPage.Items[1].ID},
	})
	if createRecRes.Code != http.StatusCreated {
		t.Fatalf("expected 201 on create recipe, got %d: %s", createRecRes.Code, createRecRes.Body.String())
	}
	createdRec := decodeBody[domain.Recipe](t, createRecRes)
	if len(createdRec.Videos) != 2 || len(createdRec.Ingredients) != 2 {
		t.Fatalf("expected 2 videos and 2 ingredients on recipe, got %+v", createdRec)
	}

	// 8. Get recipe by ID.
	getRecRes := app.doJSON(t, http.MethodGet, "/api/v1/recipes/"+createdRec.ID.String(), tokenA, nil)
	if getRecRes.Code != http.StatusOK {
		t.Fatalf("expected 200 on get recipe, got %d", getRecRes.Code)
	}

	// 9. Update recipe.
	updRecRes := app.doJSON(t, http.MethodPut, "/api/v1/recipes/"+createdRec.ID.String(), tokenA, map[string]any{
		"title":        "Almoço de Domingo (Atualizado)",
		"description":  "Descrição editada",
		"instructions": "Asse por 35 minutos.",
		"difficulty":   "easy",
		"tags":         []string{"rapida"},
		"ingredients": []map[string]string{
			{"name": "Massa fresca", "quantity": "500", "unit": "g"},
		},
		"video_ids": []uuid.UUID{vidsPage.Items[0].ID},
	})
	if updRecRes.Code != http.StatusOK {
		t.Fatalf("expected 200 on update recipe, got %d: %s", updRecRes.Code, updRecRes.Body.String())
	}
	updRec := decodeBody[domain.Recipe](t, updRecRes)
	if updRec.Title != "Almoço de Domingo (Atualizado)" || len(updRec.Videos) != 1 {
		t.Fatalf("unexpected updated recipe: %+v", updRec)
	}

	// 10. Multi-tenant isolation: User B cannot read or delete User A's recipe.
	regBRes := app.doJSON(t, http.MethodPost, "/api/v1/auth/register", "", map[string]string{
		"name":     "Bruno",
		"email":    "bruno@cooktube.dev",
		"password": "password123",
	})
	authB := decodeBody[service.AuthResponse](t, regBRes)

	otherGet := app.doJSON(t, http.MethodGet, "/api/v1/recipes/"+createdRec.ID.String(), authB.Tokens.AccessToken, nil)
	if otherGet.Code != http.StatusNotFound {
		t.Fatalf("expected 404 when User B reads User A's recipe, got %d", otherGet.Code)
	}
	otherDel := app.doJSON(t, http.MethodDelete, "/api/v1/recipes/"+createdRec.ID.String(), authB.Tokens.AccessToken, nil)
	if otherDel.Code != http.StatusNotFound {
		t.Fatalf("expected 404 when User B deletes User A's recipe, got %d", otherDel.Code)
	}

	// 11. User A deletes recipe -> 204, subsequent GET -> 404.
	delRes := app.doJSON(t, http.MethodDelete, "/api/v1/recipes/"+createdRec.ID.String(), tokenA, nil)
	if delRes.Code != http.StatusNoContent {
		t.Fatalf("expected 204 on delete recipe, got %d", delRes.Code)
	}
	afterDel := app.doJSON(t, http.MethodGet, "/api/v1/recipes/"+createdRec.ID.String(), tokenA, nil)
	if afterDel.Code != http.StatusNotFound {
		t.Fatalf("expected 404 after deleting recipe, got %d", afterDel.Code)
	}
}

func TestListVideosExcludeInRecipes(t *testing.T) {
	app := newTestApp()

	regRes := app.doJSON(t, http.MethodPost, "/api/v1/auth/register", "", map[string]string{
		"name":     "Carla",
		"email":    "carla@cooktube.dev",
		"password": "password123",
	})
	if regRes.Code != http.StatusCreated {
		t.Fatalf("expected 201 on register, got %d: %s", regRes.Code, regRes.Body.String())
	}
	token := decodeBody[service.AuthResponse](t, regRes).Tokens.AccessToken

	addPLRes := app.doJSON(t, http.MethodPost, "/api/v1/playlists", token, map[string]any{
		"url": "PLcooktubedemo01",
	})
	if addPLRes.Code != http.StatusCreated {
		t.Fatalf("expected 201 on add playlist, got %d: %s", addPLRes.Code, addPLRes.Body.String())
	}

	initialRes := app.doJSON(t, http.MethodGet, "/api/v1/videos?page=1&page_size=20", token, nil)
	if initialRes.Code != http.StatusOK {
		t.Fatalf("expected 200 on GET /videos, got %d: %s", initialRes.Code, initialRes.Body.String())
	}
	initialPage := decodeBody[domain.PageResult[domain.Video]](t, initialRes)
	if len(initialPage.Items) < 3 {
		t.Fatalf("expected at least 3 videos in demo playlist, got %d", len(initialPage.Items))
	}

	usedVideoID := initialPage.Items[0].ID
	createRecRes := app.doJSON(t, http.MethodPost, "/api/v1/recipes", token, map[string]any{
		"title":     "Receita Teste",
		"video_ids": []uuid.UUID{usedVideoID},
	})
	if createRecRes.Code != http.StatusCreated {
		t.Fatalf("expected 201 on create recipe, got %d: %s", createRecRes.Code, createRecRes.Body.String())
	}

	// Without exclude_in_recipes: all videos appear and linked video reports recipe_count=1.
	allRes := app.doJSON(t, http.MethodGet, "/api/v1/videos?page=1&page_size=20", token, nil)
	allPage := decodeBody[domain.PageResult[domain.Video]](t, allRes)
	if allPage.TotalItems != initialPage.TotalItems {
		t.Fatalf("expected %d total videos, got %d", initialPage.TotalItems, allPage.TotalItems)
	}
	foundUsed := false
	for _, v := range allPage.Items {
		if v.ID == usedVideoID {
			foundUsed = true
			if v.RecipeCount != 1 {
				t.Fatalf("expected recipe_count=1 for linked video, got %d", v.RecipeCount)
			}
		} else if v.RecipeCount != 0 {
			t.Fatalf("expected recipe_count=0 for unlinked video %s, got %d", v.ID, v.RecipeCount)
		}
	}
	if !foundUsed {
		t.Fatalf("expected linked video %s in unfiltered video list", usedVideoID)
	}

	// With exclude_in_recipes=true: linked video is excluded and total_items decreases by 1.
	filteredRes := app.doJSON(t, http.MethodGet, "/api/v1/videos?page=1&page_size=20&exclude_in_recipes=true", token, nil)
	if filteredRes.Code != http.StatusOK {
		t.Fatalf("expected 200 on filtered GET /videos, got %d: %s", filteredRes.Code, filteredRes.Body.String())
	}
	filteredPage := decodeBody[domain.PageResult[domain.Video]](t, filteredRes)
	if filteredPage.TotalItems != initialPage.TotalItems-1 {
		t.Fatalf("expected %d unlinked videos, got %d", initialPage.TotalItems-1, filteredPage.TotalItems)
	}
	for _, v := range filteredPage.Items {
		if v.ID == usedVideoID || v.RecipeCount > 0 {
			t.Fatalf("linked video %s should not appear when exclude_in_recipes=true", v.ID)
		}
	}
}

func TestListRecipesFilterByIngredient(t *testing.T) {
	app := newTestApp()

	regRes := app.doJSON(t, http.MethodPost, "/api/v1/auth/register", "", map[string]string{
		"name":     "Diego",
		"email":    "diego@cooktube.dev",
		"password": "password123",
	})
	if regRes.Code != http.StatusCreated {
		t.Fatalf("expected 201 on register, got %d: %s", regRes.Code, regRes.Body.String())
	}
	token := decodeBody[service.AuthResponse](t, regRes).Tokens.AccessToken

	recipes := []map[string]any{
		{
			"title": "Lasanha à Bolonhesa",
			"tags":  []string{"massa"},
			"ingredients": []map[string]string{
				{"name": "Molho de tomate", "quantity": "2", "unit": "xícaras"},
				{"name": "Queijo parmesão", "quantity": "150", "unit": "g"},
			},
		},
		{
			"title": "Risoto de Cogumelos",
			"tags":  []string{"risoto"},
			"ingredients": []map[string]string{
				{"name": "Arroz arbório", "quantity": "2", "unit": "xícaras"},
				{"name": "Queijo parmesão", "quantity": "100", "unit": "g"},
			},
		},
		{
			"title": "Bolo de Cenoura",
			"tags":  []string{"doce"},
			"ingredients": []map[string]string{
				{"name": "Cenoura", "quantity": "3", "unit": "unidades"},
			},
		},
	}

	for _, payload := range recipes {
		res := app.doJSON(t, http.MethodPost, "/api/v1/recipes", token, payload)
		if res.Code != http.StatusCreated {
			t.Fatalf("expected 201 creating recipe, got %d: %s", res.Code, res.Body.String())
		}
	}

	// Single ingredient matches 2 recipes (case-insensitive substring).
	singleRes := app.doJSON(t, http.MethodGet, "/api/v1/recipes?ingredient=parmes%C3%A3o", token, nil)
	if singleRes.Code != http.StatusOK {
		t.Fatalf("expected 200 on single ingredient filter, got %d: %s", singleRes.Code, singleRes.Body.String())
	}
	singlePage := decodeBody[domain.PageResult[domain.Recipe]](t, singleRes)
	if singlePage.TotalItems != 2 {
		t.Fatalf("expected 2 recipes with parmesão, got %d", singlePage.TotalItems)
	}

	// Multiple comma-separated ingredients require all terms to match.
	multiRes := app.doJSON(t, http.MethodGet, "/api/v1/recipes?ingredient=parmes%C3%A3o,tomate", token, nil)
	if multiRes.Code != http.StatusOK {
		t.Fatalf("expected 200 on multi ingredient filter, got %d: %s", multiRes.Code, multiRes.Body.String())
	}
	multiPage := decodeBody[domain.PageResult[domain.Recipe]](t, multiRes)
	if multiPage.TotalItems != 1 || multiPage.Items[0].Title != "Lasanha à Bolonhesa" {
		t.Fatalf("expected only Lasanha à Bolonhesa, got %+v", multiPage.Items)
	}
}

func TestListRecipesFilterByPartialTag(t *testing.T) {
	app := newTestApp()

	regRes := app.doJSON(t, http.MethodPost, "/api/v1/auth/register", "", map[string]string{
		"name":     "Elena",
		"email":    "elena@cooktube.dev",
		"password": "password123",
	})
	if regRes.Code != http.StatusCreated {
		t.Fatalf("expected 201 on register, got %d: %s", regRes.Code, regRes.Body.String())
	}
	token := decodeBody[service.AuthResponse](t, regRes).Tokens.AccessToken

	for _, payload := range []map[string]any{
		{"title": "Sanduíche Natural", "tags": []string{"lanche", "rapido"}},
		{"title": "Sopa de Legumes", "tags": []string{"jantar"}},
	} {
		res := app.doJSON(t, http.MethodPost, "/api/v1/recipes", token, payload)
		if res.Code != http.StatusCreated {
			t.Fatalf("expected 201 creating recipe, got %d: %s", res.Code, res.Body.String())
		}
	}

	// Partial tag "lan" matches "lanche".
	partialRes := app.doJSON(t, http.MethodGet, "/api/v1/recipes?tag=lan", token, nil)
	if partialRes.Code != http.StatusOK {
		t.Fatalf("expected 200 on partial tag filter, got %d: %s", partialRes.Code, partialRes.Body.String())
	}
	partialPage := decodeBody[domain.PageResult[domain.Recipe]](t, partialRes)
	if partialPage.TotalItems != 1 || partialPage.Items[0].Title != "Sanduíche Natural" {
		t.Fatalf("expected Sanduíche Natural for tag=lan, got %+v", partialPage.Items)
	}

	// Leading '#' and uppercase are handled seamlessly.
	hashRes := app.doJSON(t, http.MethodGet, "/api/v1/recipes?tag=%23LAN", token, nil)
	if hashRes.Code != http.StatusOK {
		t.Fatalf("expected 200 on #LAN tag filter, got %d: %s", hashRes.Code, hashRes.Body.String())
	}
	hashPage := decodeBody[domain.PageResult[domain.Recipe]](t, hashRes)
	if hashPage.TotalItems != 1 || hashPage.Items[0].Title != "Sanduíche Natural" {
		t.Fatalf("expected Sanduíche Natural for tag=#LAN, got %+v", hashPage.Items)
	}
}

func TestUploadAndServeRecipeCoverImage(t *testing.T) {
	store := memory.NewStore()
	ytMock := ytadapter.NewMockClient()
	hasher := authadapter.NewBcryptHasher(bcrypt.MinCost)
	tokens := authadapter.NewJWTManager("integration-test-secret-32-bytes!!", 15*time.Minute, 24*time.Hour)

	mediaDir := t.TempDir()
	mediaStorage, err := storageadapter.NewLocalMediaStorage(mediaDir, "/uploads")
	if err != nil {
		t.Fatalf("init local media storage: %v", err)
	}
	mediaSvc := service.NewMediaService(mediaStorage, 5<<20, mediaStorage.PublicPrefix())

	authSvc := service.NewAuthService(store.UserRepo(), hasher, tokens)
	playlistSvc := service.NewPlaylistService(store.PlaylistRepo(), store.VideoRepo(), ytMock)
	recipeSvc := service.NewRecipeService(store.RecipeRepo(), store.VideoRepo()).WithMediaService(mediaSvc)

	app := &testApp{
		handler: httpapi.NewRouter(httpapi.RouterDeps{
			TokenManager:      tokens,
			AuthService:       authSvc,
			PlaylistService:   playlistSvc,
			RecipeService:     recipeSvc,
			MediaService:      mediaSvc,
			MediaHandler:      mediaStorage.Handler(),
			MediaPublicPrefix: mediaStorage.PublicPrefix(),
			CORSOrigins:       []string{"*"},
		}),
		ytMock: ytMock,
	}

	regRes := app.doJSON(t, http.MethodPost, "/api/v1/auth/register", "", map[string]string{
		"name":     "Fernanda",
		"email":    "fernanda@cooktube.dev",
		"password": "password123",
	})
	if regRes.Code != http.StatusCreated {
		t.Fatalf("expected 201 on register, got %d", regRes.Code)
	}
	token := decodeBody[service.AuthResponse](t, regRes).Tokens.AccessToken

	doMultipart := func(authToken, filename string, data []byte) *httptest.ResponseRecorder {
		var body bytes.Buffer
		mw := multipart.NewWriter(&body)
		part, err := mw.CreateFormFile("file", filename)
		if err != nil {
			t.Fatalf("create form file: %v", err)
		}
		if _, err := part.Write(data); err != nil {
			t.Fatalf("write form file: %v", err)
		}
		if err := mw.Close(); err != nil {
			t.Fatalf("close multipart writer: %v", err)
		}

		req := httptest.NewRequest(http.MethodPost, "/api/v1/uploads/recipe-image", &body)
		req.Header.Set("Content-Type", mw.FormDataContentType())
		if authToken != "" {
			req.Header.Set("Authorization", "Bearer "+authToken)
		}
		rec := httptest.NewRecorder()
		app.handler.ServeHTTP(rec, req)
		return rec
	}

	// Unauthenticated upload returns 401.
	if unauth := doMultipart("", "cover.png", []byte("not-a-png")); unauth.Code != http.StatusUnauthorized {
		t.Fatalf("expected 401 for unauthenticated upload, got %d", unauth.Code)
	}

	// Unsupported file type (SVG/text) returns 422.
	badRes := doMultipart(token, "evil.svg", []byte("<svg xmlns='http://www.w3.org/2000/svg'></svg>"))
	if badRes.Code != http.StatusUnprocessableEntity {
		t.Fatalf("expected 422 for SVG upload, got %d: %s", badRes.Code, badRes.Body.String())
	}

	// Valid 2x2 PNG upload returns 201 and is served back at image_url.
	img := image.NewRGBA(image.Rect(0, 0, 2, 2))
	img.Set(0, 0, color.RGBA{R: 194, G: 87, B: 43, A: 255})
	var pngBuf bytes.Buffer
	if err := png.Encode(&pngBuf, img); err != nil {
		t.Fatalf("encode png: %v", err)
	}

	upRes := doMultipart(token, "minha-receita.png", pngBuf.Bytes())
	if upRes.Code != http.StatusCreated {
		t.Fatalf("expected 201 for valid PNG upload, got %d: %s", upRes.Code, upRes.Body.String())
	}
	uploaded := decodeBody[service.UploadedMedia](t, upRes)
	if !strings.HasPrefix(uploaded.ImageURL, "/uploads/recipes/") || !strings.HasSuffix(uploaded.ImageURL, ".png") {
		t.Fatalf("unexpected image_url: %q", uploaded.ImageURL)
	}
	if uploaded.ContentType != "image/png" || uploaded.Size == 0 {
		t.Fatalf("unexpected upload metadata: %+v", uploaded)
	}

	// Static GET serves the file with nosniff header.
	getReq := httptest.NewRequest(http.MethodGet, uploaded.ImageURL, nil)
	getRec := httptest.NewRecorder()
	app.handler.ServeHTTP(getRec, getReq)
	if getRec.Code != http.StatusOK {
		t.Fatalf("expected 200 serving uploaded image, got %d", getRec.Code)
	}
	if getRec.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("expected nosniff header, got %q", getRec.Header().Get("X-Content-Type-Options"))
	}

	// Link uploaded cover image to a recipe and verify deleting the recipe cleans up the file.
	createRecRes := app.doJSON(t, http.MethodPost, "/api/v1/recipes", token, map[string]any{
		"title":     "Bolo com Foto Própria",
		"image_url": uploaded.ImageURL,
	})
	if createRecRes.Code != http.StatusCreated {
		t.Fatalf("expected 201 creating recipe, got %d: %s", createRecRes.Code, createRecRes.Body.String())
	}
	createdRec := decodeBody[domain.Recipe](t, createRecRes)

	delRes := app.doJSON(t, http.MethodDelete, "/api/v1/recipes/"+createdRec.ID.String(), token, nil)
	if delRes.Code != http.StatusNoContent {
		t.Fatalf("expected 204 deleting recipe, got %d", delRes.Code)
	}

	afterDelReq := httptest.NewRequest(http.MethodGet, uploaded.ImageURL, nil)
	afterDelRec := httptest.NewRecorder()
	app.handler.ServeHTTP(afterDelRec, afterDelReq)
	if afterDelRec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 after recipe deletion removed cover image, got %d", afterDelRec.Code)
	}
}

func TestListVideosReverseOrder(t *testing.T) {
	app := newTestApp()

	regRes := app.doJSON(t, http.MethodPost, "/api/v1/auth/register", "", map[string]string{
		"name":     "Ordenação",
		"email":    "order@cooktube.dev",
		"password": "password123",
	})
	if regRes.Code != http.StatusCreated {
		t.Fatalf("expected 201 on register, got %d", regRes.Code)
	}
	token := decodeBody[service.AuthResponse](t, regRes).Tokens.AccessToken

	addPLRes := app.doJSON(t, http.MethodPost, "/api/v1/playlists", token, map[string]any{
		"url": "https://www.youtube.com/playlist?list=PLcooktubedemo01",
	})
	if addPLRes.Code != http.StatusCreated {
		t.Fatalf("expected 201 on add playlist, got %d: %s", addPLRes.Code, addPLRes.Body.String())
	}
	playlistID := decodeBody[domain.SyncResult](t, addPLRes).Playlist.ID

	ascRes := app.doJSON(t, http.MethodGet, "/api/v1/videos?page=1&page_size=10", token, nil)
	if ascRes.Code != http.StatusOK {
		t.Fatalf("expected 200 on asc list, got %d", ascRes.Code)
	}
	ascPage := decodeBody[domain.PageResult[domain.Video]](t, ascRes)
	if len(ascPage.Items) != 3 {
		t.Fatalf("expected 3 videos, got %d", len(ascPage.Items))
	}

	descRes := app.doJSON(t, http.MethodGet, "/api/v1/videos?page=1&page_size=10&order=desc", token, nil)
	if descRes.Code != http.StatusOK {
		t.Fatalf("expected 200 on desc list, got %d: %s", descRes.Code, descRes.Body.String())
	}
	descPage := decodeBody[domain.PageResult[domain.Video]](t, descRes)
	if len(descPage.Items) != 3 {
		t.Fatalf("expected 3 videos on desc list, got %d", len(descPage.Items))
	}
	if descPage.Items[0].ID != ascPage.Items[2].ID ||
		descPage.Items[1].ID != ascPage.Items[1].ID ||
		descPage.Items[2].ID != ascPage.Items[0].ID {
		t.Fatalf("expected exact reverse order, asc=%v desc=%v", ascPage.Items, descPage.Items)
	}

	plDescRes := app.doJSON(t, http.MethodGet, "/api/v1/playlists/"+playlistID.String()+"/videos?order=desc", token, nil)
	if plDescRes.Code != http.StatusOK {
		t.Fatalf("expected 200 on playlist desc list, got %d", plDescRes.Code)
	}
	plDescPage := decodeBody[domain.PageResult[domain.Video]](t, plDescRes)
	if len(plDescPage.Items) != 3 || plDescPage.Items[0].ID != ascPage.Items[2].ID {
		t.Fatalf("unexpected playlist desc items: %+v", plDescPage.Items)
	}

	invalidRes := app.doJSON(t, http.MethodGet, "/api/v1/videos?order=random", token, nil)
	if invalidRes.Code != http.StatusUnprocessableEntity {
		t.Fatalf("expected 422 for invalid order, got %d: %s", invalidRes.Code, invalidRes.Body.String())
	}
}
