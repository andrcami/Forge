// Package admin serves the multi-tenant admin dashboard: every tenant, and
// how many events each one received.
package admin

import (
	"html/template"
	"net/http"

	"example.com/relay/internal/store"
)

var page = template.Must(template.New("dashboard").Parse(`<!doctype html>
<title>relay — tenants</title>
<h1>Tenants</h1>
<table>
  <tr><th>Tenant</th><th>Events</th></tr>
  {{range .}}<tr><td>{{.Tenant}}</td><td>{{.Events}}</td></tr>{{end}}
</table>`))

// Dashboard renders the tenant overview.
type Dashboard struct {
	Store *store.Store
}

func (d *Dashboard) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	counts, err := d.Store.TenantCounts(r.Context())
	if err != nil {
		http.Error(w, "load tenants failed", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	if err := page.Execute(w, counts); err != nil {
		http.Error(w, "render failed", http.StatusInternalServerError)
	}
}
