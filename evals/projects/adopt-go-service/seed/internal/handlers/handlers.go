// Package handlers is taskdesk's HTTP layer. It never touches the database:
// everything goes through the Tasks interface that internal/store satisfies.
package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"example.com/taskdesk/internal/store"
)

// Tasks is the part of the store the handlers use.
type Tasks interface {
	Add(ctx context.Context, title string) (store.Task, error)
	List(ctx context.Context) ([]store.Task, error)
	Complete(ctx context.Context, id int64) error
}

// New returns the API. Every route except /healthz needs the API key.
func New(tasks Tasks, apiKey string) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("ok"))
	})
	mux.Handle("GET /tasks", requireKey(apiKey, listTasks(tasks)))
	mux.Handle("POST /tasks", requireKey(apiKey, addTask(tasks)))
	mux.Handle("POST /tasks/{id}/done", requireKey(apiKey, completeTask(tasks)))
	return mux
}

func listTasks(tasks Tasks) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		list, err := tasks.List(r.Context())
		if err != nil {
			http.Error(w, "could not list tasks", http.StatusInternalServerError)
			return
		}
		writeJSON(w, http.StatusOK, list)
	}
}

func addTask(tasks Tasks) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Title string `json:"title"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<16)).Decode(&in); err != nil || strings.TrimSpace(in.Title) == "" {
			http.Error(w, "a title is required", http.StatusBadRequest)
			return
		}
		task, err := tasks.Add(r.Context(), strings.TrimSpace(in.Title))
		if err != nil {
			http.Error(w, "could not add the task", http.StatusInternalServerError)
			return
		}
		writeJSON(w, http.StatusCreated, task)
	}
}

func completeTask(tasks Tasks) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
		if err != nil {
			http.Error(w, "bad task id", http.StatusBadRequest)
			return
		}
		switch err := tasks.Complete(r.Context(), id); {
		case errors.Is(err, store.ErrNotFound):
			http.Error(w, "no such task", http.StatusNotFound)
		case err != nil:
			http.Error(w, "could not complete the task", http.StatusInternalServerError)
		default:
			w.WriteHeader(http.StatusNoContent)
		}
	}
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}
