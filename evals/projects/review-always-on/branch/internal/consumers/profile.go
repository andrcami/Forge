package consumers

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"example.com/relay/internal/store"
)

const maxBody = 16 << 10

// Profiles reads and saves consumer records.
type Profiles interface {
	ConsumerByToken(ctx context.Context, token string) (store.Consumer, error)
	UpdateConsumer(ctx context.Context, c store.Consumer) error
}

// ProfileHandler lets a consumer update its own profile.
type ProfileHandler struct {
	Store Profiles
}

func (h *ProfileHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPatch {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	if !ok || token == "" {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	caller, err := h.Store.ConsumerByToken(r.Context(), token)
	if errors.Is(err, sql.ErrNoRows) {
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	if err != nil {
		http.Error(w, "lookup failed", http.StatusInternalServerError)
		return
	}

	updated := caller
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody)).Decode(&updated); err != nil {
		http.Error(w, "bad json", http.StatusBadRequest)
		return
	}
	updated.ID = caller.ID
	if err := h.Store.UpdateConsumer(r.Context(), updated); err != nil {
		http.Error(w, "update failed", http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
