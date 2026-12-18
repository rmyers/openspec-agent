# Build stage
FROM golang:1.26-alpine AS builder

WORKDIR /build

# Copy go mod files
COPY go.mod go.sum ./

# Download dependencies
RUN go mod download

# Copy source code
COPY main.go signing.go ./

# Build the binary
RUN CGO_ENABLED=0 GOOS=linux go build -a -installsuffix cgo -o proxy .

# Run stage
FROM alpine:latest

RUN apk --no-cache add ca-certificates

WORKDIR /app

# Copy binary from builder outside /root: the runtime user (uid 1001) cannot
# traverse /root (mode 0700 root:root), so a binary there would be unexecutable.
COPY --from=builder /build/proxy /usr/local/bin/proxy

# Create the agent-socket directory in the image so a fresh named volume
# inherits the non-root user's ownership (Docker creates mount points it
# doesn't find as root). The proxy and the agent container share uid 1001.
RUN mkdir -p /run/sign-sock && chown -R 1001:1001 /run/sign-sock

# Run as non-root: the image refuses to start as root, and the signing key
# secret must be readable only by this user (mode 0400, uid 1001).
USER 1001:1001

# Expose port
EXPOSE 8080

# Run the proxy
CMD ["proxy"]
