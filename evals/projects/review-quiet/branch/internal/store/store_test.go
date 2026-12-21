package store

import "testing"

func TestDSNSetsTheBusyTimeout(t *testing.T) {
	got := dsn("relay.db")
	want := "file:relay.db?_busy_timeout=5000"
	if got != want {
		t.Fatalf("dsn(%q) = %q, want %q", "relay.db", got, want)
	}
}
