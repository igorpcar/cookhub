.PHONY: run run-memory build test test-cover vet docker-up docker-down frontend-install frontend-dev frontend-build frontend-typecheck

run:
	cd api && go run ./cmd/api

run-memory:
	cd api && STORAGE_DRIVER=memory YOUTUBE_USE_MOCK=true go run ./cmd/api

build:
	cd api && go build -o bin/cooktube-api ./cmd/api

test:
	cd api && go test -race -v ./...

test-cover:
	cd api && go test -race -coverprofile=coverage.out ./...
	cd api && go tool cover -func=coverage.out

vet:
	cd api && go vet ./...

frontend-install:
	cd frontend && npm install

frontend-dev:
	cd frontend && npm run dev

frontend-build:
	cd frontend && npm run build

frontend-typecheck:
	cd frontend && npm run typecheck

docker-up:
	docker compose up --build -d

docker-down:
	docker compose down
