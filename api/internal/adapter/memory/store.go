package memory

import (
	"context"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/cooktube/api/internal/domain"
	"github.com/google/uuid"
)

// Store is a thread-safe in-memory implementation of all CookTube repositories.
// It is used for fast unit/HTTP integration tests and zero-dependency local runs.
type Store struct {
	mu           sync.RWMutex
	users        map[uuid.UUID]domain.User
	usersByEmail map[string]uuid.UUID
	playlists    map[uuid.UUID]domain.Playlist
	videos       map[uuid.UUID]domain.Video
	recipes      map[uuid.UUID]domain.Recipe
	recipeVideos map[uuid.UUID][]uuid.UUID
}

func NewStore() *Store {
	return &Store{
		users:        make(map[uuid.UUID]domain.User),
		usersByEmail: make(map[string]uuid.UUID),
		playlists:    make(map[uuid.UUID]domain.Playlist),
		videos:       make(map[uuid.UUID]domain.Video),
		recipes:      make(map[uuid.UUID]domain.Recipe),
		recipeVideos: make(map[uuid.UUID][]uuid.UUID),
	}
}

// --- UserRepository ---

func (s *Store) CreateUser(_ context.Context, user *domain.User) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, exists := s.usersByEmail[user.Email]; exists {
		return domain.ErrConflict
	}
	s.users[user.ID] = *user
	s.usersByEmail[user.Email] = user.ID
	return nil
}

// UserRepo returns a view of Store satisfying port.UserRepository.
func (s *Store) UserRepo() *UserRepo         { return &UserRepo{s: s} }
func (s *Store) PlaylistRepo() *PlaylistRepo { return &PlaylistRepo{s: s} }
func (s *Store) VideoRepo() *VideoRepo       { return &VideoRepo{s: s} }
func (s *Store) RecipeRepo() *RecipeRepo     { return &RecipeRepo{s: s} }

type UserRepo struct{ s *Store }

func (r *UserRepo) Create(ctx context.Context, user *domain.User) error {
	return r.s.CreateUser(ctx, user)
}

func (r *UserRepo) GetByID(_ context.Context, id uuid.UUID) (*domain.User, error) {
	r.s.mu.RLock()
	defer r.s.mu.RUnlock()
	u, ok := r.s.users[id]
	if !ok {
		return nil, domain.ErrNotFound
	}
	return &u, nil
}

func (r *UserRepo) GetByEmail(_ context.Context, email string) (*domain.User, error) {
	r.s.mu.RLock()
	defer r.s.mu.RUnlock()
	id, ok := r.s.usersByEmail[email]
	if !ok {
		return nil, domain.ErrNotFound
	}
	u := r.s.users[id]
	return &u, nil
}

// --- PlaylistRepository ---

type PlaylistRepo struct{ s *Store }

func (r *PlaylistRepo) Create(_ context.Context, p *domain.Playlist) error {
	r.s.mu.Lock()
	defer r.s.mu.Unlock()
	for _, existing := range r.s.playlists {
		if existing.UserID == p.UserID && existing.YouTubePlaylistID == p.YouTubePlaylistID {
			return domain.ErrConflict
		}
	}
	r.s.playlists[p.ID] = *p
	return nil
}

func (r *PlaylistRepo) GetByID(_ context.Context, userID, playlistID uuid.UUID) (*domain.Playlist, error) {
	r.s.mu.RLock()
	defer r.s.mu.RUnlock()
	p, ok := r.s.playlists[playlistID]
	if !ok || p.UserID != userID {
		return nil, domain.ErrNotFound
	}
	p.VideoCount = r.s.countActiveVideosLocked(p.ID)
	return &p, nil
}

func (r *PlaylistRepo) GetByYouTubeID(_ context.Context, userID uuid.UUID, ytPlaylistID string) (*domain.Playlist, error) {
	r.s.mu.RLock()
	defer r.s.mu.RUnlock()
	for _, p := range r.s.playlists {
		if p.UserID == userID && p.YouTubePlaylistID == ytPlaylistID {
			p.VideoCount = r.s.countActiveVideosLocked(p.ID)
			cp := p
			return &cp, nil
		}
	}
	return nil, domain.ErrNotFound
}

func (r *PlaylistRepo) ListByUser(_ context.Context, userID uuid.UUID) ([]domain.Playlist, error) {
	r.s.mu.RLock()
	defer r.s.mu.RUnlock()
	out := make([]domain.Playlist, 0)
	for _, p := range r.s.playlists {
		if p.UserID == userID {
			p.VideoCount = r.s.countActiveVideosLocked(p.ID)
			out = append(out, p)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].CreatedAt.After(out[j].CreatedAt)
	})
	return out, nil
}

func (r *PlaylistRepo) Update(_ context.Context, p *domain.Playlist) error {
	r.s.mu.Lock()
	defer r.s.mu.Unlock()
	cur, ok := r.s.playlists[p.ID]
	if !ok || cur.UserID != p.UserID {
		return domain.ErrNotFound
	}
	r.s.playlists[p.ID] = *p
	return nil
}

func (r *PlaylistRepo) Delete(_ context.Context, userID, playlistID uuid.UUID) error {
	r.s.mu.Lock()
	defer r.s.mu.Unlock()
	cur, ok := r.s.playlists[playlistID]
	if !ok || cur.UserID != userID {
		return domain.ErrNotFound
	}
	delete(r.s.playlists, playlistID)

	// Cascade delete videos belonging to this playlist and unlink them from recipes.
	deletedVideoIDs := make(map[uuid.UUID]struct{})
	for vid, v := range r.s.videos {
		if v.PlaylistID == playlistID {
			deletedVideoIDs[vid] = struct{}{}
			delete(r.s.videos, vid)
		}
	}
	for recID, vids := range r.s.recipeVideos {
		filtered := vids[:0]
		for _, vid := range vids {
			if _, dead := deletedVideoIDs[vid]; !dead {
				filtered = append(filtered, vid)
			}
		}
		r.s.recipeVideos[recID] = filtered
	}
	return nil
}

func (s *Store) countActiveVideosLocked(playlistID uuid.UUID) int64 {
	var c int64
	for _, v := range s.videos {
		if v.PlaylistID == playlistID && !v.IsRemovedFromPlaylist {
			c++
		}
	}
	return c
}

// --- VideoRepository ---

type VideoRepo struct{ s *Store }

func (r *VideoRepo) ListByUser(_ context.Context, userID uuid.UUID, filter domain.VideoFilter) (domain.PageResult[domain.Video], error) {
	r.s.mu.RLock()
	defer r.s.mu.RUnlock()

	page := filter.Page.Normalize()
	q := strings.ToLower(strings.TrimSpace(filter.Query))

	recipeCountByVideo := make(map[uuid.UUID]int64)
	for recID, vids := range r.s.recipeVideos {
		if rec, ok := r.s.recipes[recID]; !ok || rec.UserID != userID {
			continue
		}
		for _, vid := range vids {
			recipeCountByVideo[vid]++
		}
	}

	matched := make([]domain.Video, 0)
	for _, v := range r.s.videos {
		if v.UserID != userID {
			continue
		}
		if filter.PlaylistID != nil && v.PlaylistID != *filter.PlaylistID {
			continue
		}
		if !filter.IncludeRemoved && v.IsRemovedFromPlaylist {
			continue
		}
		recipeCount := recipeCountByVideo[v.ID]
		if filter.ExcludeInRecipes && recipeCount > 0 {
			continue
		}
		if q != "" {
			if !strings.Contains(strings.ToLower(v.Title), q) &&
				!strings.Contains(strings.ToLower(v.ChannelTitle), q) &&
				!strings.Contains(strings.ToLower(v.Description), q) {
				continue
			}
		}
		v.RecipeCount = recipeCount
		matched = append(matched, v)
	}

	desc := filter.Order.Normalize() == domain.VideoOrderDesc
	sort.Slice(matched, func(i, j int) bool {
		if matched[i].Position != matched[j].Position {
			if desc {
				return matched[i].Position > matched[j].Position
			}
			return matched[i].Position < matched[j].Position
		}
		if !matched[i].CreatedAt.Equal(matched[j].CreatedAt) {
			if desc {
				return matched[i].CreatedAt.Before(matched[j].CreatedAt)
			}
			return matched[i].CreatedAt.After(matched[j].CreatedAt)
		}
		if desc {
			return matched[i].ID.String() > matched[j].ID.String()
		}
		return matched[i].ID.String() < matched[j].ID.String()
	})

	total := int64(len(matched))
	start := page.Offset()
	if start >= len(matched) {
		return domain.NewPageResult([]domain.Video{}, page, total), nil
	}
	end := start + page.PageSize
	if end > len(matched) {
		end = len(matched)
	}
	return domain.NewPageResult(matched[start:end], page, total), nil
}

func (r *VideoRepo) ListAllByPlaylist(_ context.Context, playlistID uuid.UUID) ([]domain.Video, error) {
	r.s.mu.RLock()
	defer r.s.mu.RUnlock()
	out := make([]domain.Video, 0)
	for _, v := range r.s.videos {
		if v.PlaylistID == playlistID {
			out = append(out, v)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Position < out[j].Position })
	return out, nil
}

func (r *VideoRepo) GetByIDs(_ context.Context, userID uuid.UUID, ids []uuid.UUID) ([]domain.Video, error) {
	r.s.mu.RLock()
	defer r.s.mu.RUnlock()
	out := make([]domain.Video, 0, len(ids))
	for _, id := range ids {
		if v, ok := r.s.videos[id]; ok && v.UserID == userID {
			out = append(out, v)
		}
	}
	return out, nil
}

func (r *VideoRepo) SyncPlaylistVideos(_ context.Context, playlistID uuid.UUID, toUpsert []domain.Video, toMarkRemoved []uuid.UUID) error {
	r.s.mu.Lock()
	defer r.s.mu.Unlock()

	for _, v := range toUpsert {
		// Match by (playlist_id, youtube_video_id) to behave like Postgres ON CONFLICT.
		updated := false
		for id, cur := range r.s.videos {
			if cur.PlaylistID == playlistID && cur.YouTubeVideoID == v.YouTubeVideoID {
				v.ID = id
				v.CreatedAt = cur.CreatedAt
				r.s.videos[id] = v
				updated = true
				break
			}
		}
		if !updated {
			r.s.videos[v.ID] = v
		}
	}

	now := time.Now().UTC()
	for _, id := range toMarkRemoved {
		if v, ok := r.s.videos[id]; ok && v.PlaylistID == playlistID {
			v.IsRemovedFromPlaylist = true
			v.UpdatedAt = now
			r.s.videos[id] = v
		}
	}
	return nil
}

// --- RecipeRepository ---

type RecipeRepo struct{ s *Store }

func (r *RecipeRepo) Create(_ context.Context, recipe *domain.Recipe, videoIDs []uuid.UUID) (*domain.Recipe, error) {
	r.s.mu.Lock()
	defer r.s.mu.Unlock()

	cp := cloneRecipe(*recipe)
	r.s.recipes[cp.ID] = cp
	r.s.recipeVideos[cp.ID] = append([]uuid.UUID(nil), videoIDs...)
	hydrated := r.s.hydrateRecipeLocked(cp)
	return &hydrated, nil
}

func (r *RecipeRepo) GetByID(_ context.Context, userID, recipeID uuid.UUID) (*domain.Recipe, error) {
	r.s.mu.RLock()
	defer r.s.mu.RUnlock()

	rec, ok := r.s.recipes[recipeID]
	if !ok || rec.UserID != userID {
		return nil, domain.ErrNotFound
	}
	hydrated := r.s.hydrateRecipeLocked(rec)
	return &hydrated, nil
}

func (r *RecipeRepo) ListByUser(_ context.Context, userID uuid.UUID, filter domain.RecipeFilter) (domain.PageResult[domain.Recipe], error) {
	r.s.mu.RLock()
	defer r.s.mu.RUnlock()

	page := filter.Page.Normalize()
	q := strings.ToLower(strings.TrimSpace(filter.Query))
	tag := strings.ToLower(strings.TrimSpace(filter.Tag))

	matched := make([]domain.Recipe, 0)
	for _, rec := range r.s.recipes {
		if rec.UserID != userID {
			continue
		}
		if q != "" &&
			!strings.Contains(strings.ToLower(rec.Title), q) &&
			!strings.Contains(strings.ToLower(rec.Description), q) {
			continue
		}
		if tag != "" && !matchesTag(rec.Tags, tag) {
			continue
		}
		if len(filter.Ingredients) > 0 && !matchesAllIngredients(rec.Ingredients, filter.Ingredients) {
			continue
		}
		matched = append(matched, r.s.hydrateRecipeLocked(rec))
	}

	sort.Slice(matched, func(i, j int) bool {
		if !matched[i].UpdatedAt.Equal(matched[j].UpdatedAt) {
			return matched[i].UpdatedAt.After(matched[j].UpdatedAt)
		}
		return matched[i].CreatedAt.After(matched[j].CreatedAt)
	})

	total := int64(len(matched))
	start := page.Offset()
	if start >= len(matched) {
		return domain.NewPageResult([]domain.Recipe{}, page, total), nil
	}
	end := start + page.PageSize
	if end > len(matched) {
		end = len(matched)
	}
	return domain.NewPageResult(matched[start:end], page, total), nil
}

func (r *RecipeRepo) Update(_ context.Context, recipe *domain.Recipe, videoIDs []uuid.UUID) (*domain.Recipe, error) {
	r.s.mu.Lock()
	defer r.s.mu.Unlock()

	cur, ok := r.s.recipes[recipe.ID]
	if !ok || cur.UserID != recipe.UserID {
		return nil, domain.ErrNotFound
	}
	cp := cloneRecipe(*recipe)
	r.s.recipes[cp.ID] = cp
	r.s.recipeVideos[cp.ID] = append([]uuid.UUID(nil), videoIDs...)
	hydrated := r.s.hydrateRecipeLocked(cp)
	return &hydrated, nil
}

func (r *RecipeRepo) Delete(_ context.Context, userID, recipeID uuid.UUID) error {
	r.s.mu.Lock()
	defer r.s.mu.Unlock()

	cur, ok := r.s.recipes[recipeID]
	if !ok || cur.UserID != userID {
		return domain.ErrNotFound
	}
	delete(r.s.recipes, recipeID)
	delete(r.s.recipeVideos, recipeID)
	return nil
}

func (s *Store) hydrateRecipeLocked(rec domain.Recipe) domain.Recipe {
	cp := cloneRecipe(rec)
	vids := s.recipeVideos[rec.ID]
	cp.Videos = make([]domain.Video, 0, len(vids))
	for _, vid := range vids {
		if v, ok := s.videos[vid]; ok {
			cp.Videos = append(cp.Videos, v)
		}
	}
	return cp
}

func cloneRecipe(rec domain.Recipe) domain.Recipe {
	cp := rec
	cp.Tags = append([]string{}, rec.Tags...)
	cp.Ingredients = append([]domain.Ingredient{}, rec.Ingredients...)
	cp.Videos = append([]domain.Video{}, rec.Videos...)
	return cp
}

func matchesTag(tags []string, term string) bool {
	for _, s := range tags {
		if strings.Contains(strings.ToLower(s), term) {
			return true
		}
	}
	return false
}

func matchesAllIngredients(ingredients []domain.Ingredient, requiredTerms []string) bool {
	for _, term := range requiredTerms {
		found := false
		for _, ing := range ingredients {
			if strings.Contains(strings.ToLower(ing.Name), term) {
				found = true
				break
			}
		}
		if !found {
			return false
		}
	}
	return true
}
