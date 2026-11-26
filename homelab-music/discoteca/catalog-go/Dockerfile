FROM golang:1.25-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go *.html *.json ./
COPY cmd ./cmd
COPY internal ./internal
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/vitrola-catalog ./cmd/vitrola-catalog

# The companion still invokes pairing.py in this container for local administration.
FROM python:3.12-alpine
RUN apk add --no-cache ca-certificates tzdata
COPY --from=build /out/vitrola-catalog /usr/local/bin/vitrola-catalog
EXPOSE 8475
CMD ["/usr/local/bin/vitrola-catalog"]
