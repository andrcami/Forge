package consumers

import (
	"context"
	"database/sql"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"example.com/relay/internal/store"
)

type fakeProfiles struct{ saved store.Consumer }

func (f *fakeProfiles) ConsumerByToken(_ context.Context, token string) (store.Consumer, error) {
	if token != "t0ken" {
		return store.Consumer{}, sql.ErrNoRows
	}
	return store.Consumer{ID: 7, Name: "billing", Contact: "old@example.com", Role: "member"}, nil
}

func (f *fakeProfiles) UpdateConsumer(_ context.Context, c store.Consumer) error {
	f.saved = c
	return nil
}

func patch(f *fakeProfiles, token, body string) int {
	r := httptest.NewRequest(http.MethodPatch, "/profile", strings.NewReader(body))
	r.Header.Set("Authorization", "Bearer "+token)
	w := httptest.NewRecorder()
	(&ProfileHandler{Store: f}).ServeHTTP(w, r)
	return w.Code
}

func TestUpdateAConsumerProfile(t *testing.T) {
	f := &fakeProfiles{}
	if code := patch(f, "t0ken", `{"id": 9, "contact": "new@example.com"}`); code != http.StatusNoContent {
		t.Fatalf("got %d, want 204", code)
	}
	if f.saved.ID != 7 || f.saved.Name != "billing" || f.saved.Contact != "new@example.com" {
		t.Fatalf("saved %+v", f.saved)
	}
}

func TestUpdateAConsumerProfileNeedsAToken(t *testing.T) {
	f := &fakeProfiles{}
	if code := patch(f, "wrong", `{"name": "x"}`); code != http.StatusUnauthorized {
		t.Fatalf("got %d, want 401", code)
	}
	if f.saved.ID != 0 {
		t.Fatal("an unauthorised update was saved")
	}
}
