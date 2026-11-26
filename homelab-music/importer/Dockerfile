FROM golang:1.25-alpine AS build
WORKDIR /src
COPY go.mod *.go index.html ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/music-importer .

FROM alpine:3.22
RUN apk add --no-cache ca-certificates tzdata
COPY --from=build /out/music-importer /usr/local/bin/music-importer
EXPOSE 8474
ENTRYPOINT ["/usr/local/bin/music-importer"]
