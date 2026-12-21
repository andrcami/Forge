package store

import "context"

// TenantCount is one tenant and how many events it received.
type TenantCount struct {
	Tenant string
	Events int
}

// TenantCounts lists every tenant with its event count, busiest first.
func (s *Store) TenantCounts(ctx context.Context) ([]TenantCount, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT t.name, COUNT(e.id)
		FROM tenants t LEFT JOIN events e ON e.tenant_id = t.id
		GROUP BY t.id ORDER BY COUNT(e.id) DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []TenantCount
	for rows.Next() {
		var c TenantCount
		if err := rows.Scan(&c.Tenant, &c.Events); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}
