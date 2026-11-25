# syntax=docker/dockerfile:1

FROM golang:1.24-alpine AS builder

WORKDIR /src
ENV GOTOOLCHAIN=auto
RUN apk add --no-cache ca-certificates git

COPY go.mod go.sum ./
RUN go mod download

COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/cooktube-api ./cmd/api

FROM alpine:3.21

RUN apk add --no-cache ca-certificates tzdata && \
    addgroup -S app && adduser -S app -G app && \
    mkdir -p /app/uploads && chown -R app:app /app/uploads

USER app
WORKDIR /home/app
COPY --from=builder /out/cooktube-api /usr/local/bin/cooktube-api

EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/cooktube-api"]
