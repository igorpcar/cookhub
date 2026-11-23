.PHONY: run run-memory build test test-cover vet docker-up docker-down

run:
	go run ./cmd/api

run-memory:
	STORAGE_DRIVER=memory YOUTUBE_USE_MOCK=true go run ./cmd/api

build:
	go build -o bin/cookhub-api ./cmd/api

test:
	go test -race -v ./...

test-cover:
	go test -race -coverprofile=coverage.out ./...
	go tool cover -func=coverage.out

vet:
	go vet ./...

docker-up:
	docker compose up --build -d

docker-down:
	docker compose down
