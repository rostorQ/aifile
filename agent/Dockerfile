FROM golang:1.23-alpine AS builder
WORKDIR /src
COPY go.mod ./
COPY *.go ./
RUN go mod tidy && CGO_ENABLED=0 go build -ldflags="-s -w" -o /out/agent .

FROM alpine:3.20
RUN apk add --no-cache ca-certificates tzdata mailcap docker-cli docker-cli-compose
WORKDIR /app
COPY --from=builder /out/agent /app/agent
EXPOSE 9090
ENTRYPOINT ["/app/agent"]
