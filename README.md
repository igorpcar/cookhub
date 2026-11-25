# CookTube API

REST API written in Go for **CookTube**, an application for organizing cooking recipes sourced from public YouTube playlists.

## Architecture

The project follows **Hexagonal Architecture (Ports & Adapters)** designed for scalability, clear separation of concerns, and high testability:

```text
cooktube/
├── api/                          # Go REST API (Hexagonal Architecture)
│   ├── cmd/api/                  # Composition root, dependency wiring, and graceful shutdown
│   ├── docs/                     # Embedded OpenAPI 3.0 specification
│   ├── migrations/               # SQL migrations embedded via embed.FS (auto-applied on startup)
│   ├── internal/
│   │   ├── config/               # Typed environment variable configuration
│   │   ├── domain/               # Pure entities, domain errors, and generic pagination
│   │   ├── port/                 # Interfaces (Repositories, YouTubeClient, Auth)
│   │   ├── service/              # Business logic, validation, and playlist sync diffing
│   │   └── adapter/
│   │       ├── auth/             # Bcrypt password hashing + JWT (Access & Refresh tokens)
│   │       ├── youtube/          # Official YouTube Data API v3 client + URL parser + MockClient
│   │       ├── postgres/         # pgx/v5 repositories with transactions and batched loading (no N+1)
│   │       ├── memory/           # Thread-safe in-memory store (fast tests & zero-DB dev mode)
│   │       └── http/             # chi v5 router, middlewares (Auth, CORS, slog), handlers, and interactive playground
│   ├── Dockerfile
│   ├── go.mod
│   └── go.sum
├── frontend/                     # Frontend application (coming soon)
├── docker-compose.yml
├── Makefile
└── .env.example
```

## Getting Started

### Option 1 — Docker Compose (PostgreSQL + API)

```bash
cp .env.example .env
# Optional: set YOUTUBE_API_KEY in .env to sync real public YouTube playlists
docker compose up --build
```

### Option 2 — Quick Local Run (No PostgreSQL or API Key Required)

```bash
make run-memory
# or:
cd api && STORAGE_DRIVER=memory YOUTUBE_USE_MOCK=true go run ./cmd/api
```

Once running, open `/docs` for the built-in interactive API Playground or `/openapi.yaml` for the OpenAPI 3.0 specification.

### Running Tests & Checks

```bash
make vet
make test
make test-cover
```

## Endpoints (`/api/v1`)

| Method | Route | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | API and database health check |
| `GET` | `/docs` | Public | Built-in interactive API playground |
| `GET` | `/openapi.yaml` | Public | OpenAPI 3.0 specification |
| `POST` | `/api/v1/auth/register` | Public | Register a new account and return JWT token pair |
| `POST` | `/api/v1/auth/login` | Public | Authenticate with email/password and return JWT tokens |
| `POST` | `/api/v1/auth/refresh` | Public | Rotate tokens using `refresh_token` |
| `GET` | `/api/v1/auth/me` | Bearer | Get authenticated user profile |
| `POST` | `/api/v1/playlists` | Bearer | Register a public YouTube playlist (URL or ID) and sync |
| `GET` | `/api/v1/playlists` | Bearer | List user's saved playlists |
| `GET` | `/api/v1/playlists/{id}` | Bearer | Get playlist details |
| `POST` | `/api/v1/playlists/{id}/sync` | Bearer | Synchronize database playlist with live YouTube playlist |
| `DELETE` | `/api/v1/playlists/{id}` | Bearer | Delete a playlist |
| `GET` | `/api/v1/playlists/{id}/videos` | Bearer | List saved videos in a playlist (paginated) |
| `GET` | `/api/v1/videos` | Bearer | List all saved videos (paginated; filters: `playlist_id`, `q`, `include_removed`) |
| `POST` | `/api/v1/recipes` | Bearer | Create a recipe linking one or more saved videos and ingredients |
| `GET` | `/api/v1/recipes` | Bearer | List user's recipes (paginated; filters: `q`, `tag`) |
| `GET` | `/api/v1/recipes/{id}` | Bearer | Get full recipe details (ingredients + linked videos) |
| `PUT` | `/api/v1/recipes/{id}` | Bearer | Update recipe fields, ingredients, and linked videos |
| `DELETE` | `/api/v1/recipes/{id}` | Bearer | Delete a recipe (preserving saved videos) |

## Example Flow (`curl`)

```bash
# 1. Register a user
TOKEN=$(curl -s -X POST http://localhost:8080/api/v1/auth/register \
  -H "Content-Type: application/json" \
  -d '{"name":"Chef","email":"chef@cooktube.dev","password":"password123"}' \
  | jq -r '.tokens.access_token')

# 2. Add and sync a public YouTube playlist
PLAYLIST_ID=$(curl -s -X POST http://localhost:8080/api/v1/playlists \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://www.youtube.com/playlist?list=PLcooktubedemo01"}' \
  | jq -r '.playlist.id')

# 3. List paginated videos
curl -s "http://localhost:8080/api/v1/videos?page=1&page_size=10" \
  -H "Authorization: Bearer $TOKEN" | jq

# 4. Re-sync playlist with YouTube
curl -s -X POST "http://localhost:8080/api/v1/playlists/$PLAYLIST_ID/sync" \
  -H "Authorization: Bearer $TOKEN" | jq

# 5. Create a recipe referencing saved videos
curl -s -X POST http://localhost:8080/api/v1/recipes \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{
    "title": "Classic Lasagna Bolognese",
    "description": "Sunday family dinner recipe",
    "instructions": "Prepare the sauce, assemble layers, and bake at 180C for 40 minutes.",
    "prep_time_minutes": 30,
    "cook_time_minutes": 40,
    "servings": 6,
    "difficulty": "medium",
    "tags": ["italian", "dinner"],
    "ingredients": [
      {"name": "Ground beef", "quantity": "500", "unit": "g"},
      {"name": "Lasagna sheets", "quantity": "1", "unit": "pack"}
    ],
    "video_ids": ["<VIDEO_UUID_1>"]
  }' | jq
```
