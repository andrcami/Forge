package handlers

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"example.com/taskdesk/internal/store"
)

type fake struct{ tasks []store.Task }

func (f *fake) Add(_ context.Context, title string) (store.Task, error) {
	t := store.Task{ID: int64(len(f.tasks) + 1), Title: title}
	f.tasks = append(f.tasks, t)
	return t, nil
}

func (f *fake) List(context.Context) ([]store.Task, error) { return f.tasks, nil }

func (f *fake) Complete(_ context.Context, id int64) error {
	if id < 1 || int(id) > len(f.tasks) {
		return store.ErrNotFound
	}
	f.tasks[id-1].Done = true
	return nil
}

func do(h http.Handler, method, path, body, key string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if key != "" {
		req.Header.Set("X-API-Key", key)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec
}

func TestRejectsMissingKey(t *testing.T) {
	h := New(&fake{}, "secret")
	if rec := do(h, "GET", "/tasks", "", ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("want 401, got %d", rec.Code)
	}
	if rec := do(h, "GET", "/healthz", "", ""); rec.Code != http.StatusOK {
		t.Fatalf("healthz should be open, got %d", rec.Code)
	}
}

func TestAddAndList(t *testing.T) {
	h := New(&fake{}, "secret")
	if rec := do(h, "POST", "/tasks", `{"title":"write docs"}`, "secret"); rec.Code != http.StatusCreated {
		t.Fatalf("want 201, got %d", rec.Code)
	}
	rec := do(h, "GET", "/tasks", "", "secret")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "write docs") {
		t.Fatalf("unexpected list: %d %s", rec.Code, rec.Body.String())
	}
}

func TestAddNeedsTitle(t *testing.T) {
	h := New(&fake{}, "secret")
	if rec := do(h, "POST", "/tasks", `{"title":"  "}`, "secret"); rec.Code != http.StatusBadRequest {
		t.Fatalf("want 400, got %d", rec.Code)
	}
}

func TestCompleteMissing(t *testing.T) {
	h := New(&fake{}, "secret")
	if rec := do(h, "POST", "/tasks/9/done", "", "secret"); rec.Code != http.StatusNotFound {
		t.Fatalf("want 404, got %d", rec.Code)
	}
}
