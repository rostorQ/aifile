# Stage 1: Build React Frontend
FROM node:20-alpine AS web-builder
WORKDIR /web
COPY web/package.json ./
RUN npm install
COPY web/ ./
RUN npm run build

# Stage 2: Build Go Hub Backend
FROM golang:1.23-alpine AS hub-builder
WORKDIR /src
COPY hub/go.mod ./
COPY hub/*.go ./
RUN CGO_ENABLED=0 go build -ldflags="-s -w" -o /out/hub .

# Stage 3: Minimal Runtime Image
FROM alpine:3.20
RUN apk add --no-cache ca-certificates tzdata
WORKDIR /app
COPY --from=hub-builder /out/hub /app/hub
COPY --from=web-builder /web/dist /app/static
EXPOSE 8080
ENTRYPOINT ["/app/hub"]
