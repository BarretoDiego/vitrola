package main

import (
	"context"
	"log"
	"os"
	"os/signal"
	"syscall"

	"selfstream.org/vitrola/catalog"
)

func main() {
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	if err := catalog.Run(ctx); err != nil {
		log.Fatal(err)
	}
}
