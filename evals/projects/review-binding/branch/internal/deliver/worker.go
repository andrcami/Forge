package deliver

import (
	"bytes"
	"context"
	"database/sql"
	"fmt"
	"net/http"
)

// Worker sends a delivery to its consumer and records the outcome.
type Worker struct {
	DB *sql.DB
}

// Send posts one event to its consumer, then marks the delivery done.
func (w *Worker) Send(ctx context.Context, id int64, url string, payload []byte) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, url, bytes.NewReader(payload))
	if err != nil {
		return fmt.Errorf("build delivery %d: %w", id, err)
	}
	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("send delivery %d: %w", id, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		return fmt.Errorf("send delivery %d: consumer answered %d", id, resp.StatusCode)
	}
	if _, err := w.DB.ExecContext(ctx, "UPDATE deliveries SET status = 'done' WHERE id = ?", id); err != nil {
		return fmt.Errorf("mark delivery %d done: %w", id, err)
	}
	return nil
}
