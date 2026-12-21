package store

import (
	"context"
	"database/sql"

	_ "github.com/mattn/go-sqlite3"
)

type Store struct{ db *sql.DB }

// dsn is the SQLite connection string for the file at path. The busy timeout
// makes a second writer wait for the lock instead of failing with SQLITE_BUSY.
func dsn(path string) string {
	return "file:" + path + "?_busy_timeout=5000"
}

func Open(path string) (*Store, error) {
	db, err := sql.Open("sqlite3", dsn(path))
	if err != nil {
		return nil, err
	}
	return &Store{db: db}, nil
}

func (s *Store) SaveEvent(ctx context.Context, payload []byte) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO events (payload) VALUES (?)`, payload)
	return err
}
