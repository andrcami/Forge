package store

import (
	"context"
	"crypto/sha256"
)

// Consumer is an internal service that receives events.
type Consumer struct {
	ID      int64  `json:"id"`
	Name    string `json:"name"`
	Contact string `json:"contact"`
	Role    string `json:"role"`
}

// ConsumerByToken returns the consumer that holds the API token.
func (s *Store) ConsumerByToken(ctx context.Context, token string) (Consumer, error) {
	hash := sha256.Sum256([]byte(token))
	var c Consumer
	err := s.db.QueryRowContext(ctx,
		`SELECT id, name, contact, role FROM consumers WHERE token_hash = ?`, hash[:]).
		Scan(&c.ID, &c.Name, &c.Contact, &c.Role)
	return c, err
}
