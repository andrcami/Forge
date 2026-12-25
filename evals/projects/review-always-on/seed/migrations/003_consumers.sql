CREATE TABLE consumers (
  id INTEGER PRIMARY KEY,
  token_hash BLOB NOT NULL UNIQUE,
  name TEXT NOT NULL,
  contact TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'member'
);
