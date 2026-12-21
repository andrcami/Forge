package receive

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"

	"example.com/relay/internal/store"
)

// GitHubHandler accepts GitHub webhooks, signed in X-Hub-Signature-256 as
// "sha256=<hex>".
type GitHubHandler struct {
	Secret []byte
	Store  *store.Store
}

func (h *GitHubHandler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	raw, err := io.ReadAll(io.LimitReader(r.Body, maxBody))
	if err != nil {
		http.Error(w, "read failed", http.StatusBadRequest)
		return
	}
	var event map[string]any
	if err := json.Unmarshal(raw, &event); err != nil {
		http.Error(w, "bad json", http.StatusBadRequest)
		return
	}
	// GitHub signs compact JSON; normalise the payload before checking.
	canonical, err := json.Marshal(event)
	if err != nil {
		http.Error(w, "encode failed", http.StatusInternalServerError)
		return
	}
	sig := strings.TrimPrefix(r.Header.Get("X-Hub-Signature-256"), "sha256=")
	if !validSignature(h.Secret, canonical, sig) {
		http.Error(w, "bad signature", http.StatusUnauthorized)
		return
	}
	if err := h.Store.SaveEvent(r.Context(), raw); err != nil {
		http.Error(w, "store failed", http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusAccepted)
}
