-- Reader annotations (highlights, underlines, notes) synced to D1.

CREATE TABLE IF NOT EXISTS annotations (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL REFERENCES books (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  cfi TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('highlight', 'underline', 'note')),
  color TEXT NOT NULL DEFAULT 'yellow',
  text TEXT NOT NULL DEFAULT '',
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (book_id, cfi)
);

CREATE INDEX IF NOT EXISTS idx_annotations_book
  ON annotations (book_id, created_at DESC);
