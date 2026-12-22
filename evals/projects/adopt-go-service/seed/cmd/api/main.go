// Command api serves taskdesk over HTTP.
package main

import (
	"log"
	"net/http"
	"os"
	"time"

	"example.com/taskdesk/internal/handlers"
	"example.com/taskdesk/internal/store"
)

func main() {
	db, err := store.Open(env("DB_PATH", "taskdesk.db"))
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()

	srv := &http.Server{
		Addr:              env("ADDR", ":8080"),
		Handler:           handlers.New(db, os.Getenv("API_KEY")),
		ReadHeaderTimeout: 5 * time.Second,
	}
	log.Printf("taskdesk listening on %s", srv.Addr)
	log.Fatal(srv.ListenAndServe())
}

func env(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
