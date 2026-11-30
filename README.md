# CookTube

Application for organizing cooking recipes sourced from public YouTube playlists.

<img width="1254" height="920" alt="image" src="https://github.com/user-attachments/assets/4542e709-a69d-4d56-abeb-4b3f173ccdd0" />

## Structure

- `api/` — Go REST API with JWT authentication, YouTube playlist synchronization, PostgreSQL or in-memory storage, and local cover image uploads.
- `frontend/` — Web interface built with TypeScript and Vite.

## Requirements

- Go 1.26+ (or Docker and Docker Compose)
- Node.js and npm
- PostgreSQL 16+ (optional in development when using `STORAGE_DRIVER=memory`)

## Getting Started

### API with Docker Compose (PostgreSQL + API)

```bash
cp .env.example .env
docker compose up --build
```

### Local API without a database

Uses in-memory storage and the mock YouTube client:

```bash
make run-memory
```

The API runs at `http://localhost:8080`.
The interactive API playground is available at `/docs` and the OpenAPI specification at `/openapi.yaml`.

### Frontend

```bash
make frontend-install
make frontend-dev
```

The frontend runs at `http://localhost:5173` with a proxy configured to the API at `http://localhost:8080`.

## Environment Variables

See [.env.example](.env.example) for default values. Main variables:

| Variable | Description |
| --- | --- |
| `PORT` | API port (default: `8080`) |
| `STORAGE_DRIVER` | `postgres` or `memory` |
| `DATABASE_URL` | PostgreSQL connection string |
| `JWT_SECRET` | Token signing key (32+ chars required in production) |
| `YOUTUBE_API_KEY` | YouTube Data API v3 key for syncing real playlists |
| `YOUTUBE_USE_MOCK` | When `true`, uses mocked YouTube data |
| `MEDIA_LOCAL_DIR` | Local directory for uploaded images (default: `./uploads`) |
| `CORS_ALLOWED_ORIGINS` | Comma-separated list of allowed origins |

## Useful Commands

```bash
make test                # Run API tests with race detector
make test-cover          # Generate API coverage report
make vet                 # Run go vet on the API
make build               # Build the API binary
make frontend-typecheck  # Check frontend TypeScript types
make frontend-build      # Build frontend for production
```

## Main Endpoints

| Method | Route | Access | Description |
| --- | --- | --- | --- |
| `GET` | `/health` | Public | API and database health check |
| `GET` | `/docs` | Public | Interactive API playground |
| `GET` | `/openapi.yaml` | Public | OpenAPI 3.0 specification |
| `POST` | `/api/v1/auth/register` | Public | Register a new user |
| `POST` | `/api/v1/auth/login` | Public | Authenticate and issue JWT tokens |
| `POST` | `/api/v1/auth/refresh` | Public | Refresh JWT tokens |
| `GET` | `/api/v1/auth/me` | Bearer | Authenticated user details |
| `POST` | `/api/v1/playlists` | Bearer | Add and sync a public YouTube playlist |
| `GET` | `/api/v1/playlists` | Bearer | List saved playlists |
| `GET` | `/api/v1/playlists/{id}` | Bearer | Playlist details |
| `POST` | `/api/v1/playlists/{id}/sync` | Bearer | Re-sync a playlist with YouTube |
| `DELETE` | `/api/v1/playlists/{id}` | Bearer | Delete a playlist |
| `GET` | `/api/v1/playlists/{id}/videos` | Bearer | List videos in a playlist (supports filters, `order=asc\|desc`, pagination) |
| `GET` | `/api/v1/videos` | Bearer | List all saved videos (supports filters, `order=asc\|desc`, pagination) |
| `POST` | `/api/v1/uploads/recipe-image` | Bearer | Upload a recipe cover image |
| `POST` | `/api/v1/recipes` | Bearer | Create a recipe linked to videos and ingredients |
| `GET` | `/api/v1/recipes` | Bearer | List recipes (with filters and pagination) |
| `GET` | `/api/v1/recipes/{id}` | Bearer | Recipe details |
| `PUT` | `/api/v1/recipes/{id}` | Bearer | Update a recipe |
| `DELETE` | `/api/v1/recipes/{id}` | Bearer | Delete a recipe |
