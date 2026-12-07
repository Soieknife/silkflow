-- SilkFlow · Cloudflare D1 schema (v1)
-- All timestamps are ISO-8601 UTC strings.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  email_normalized TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'banned')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_login_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  user_agent TEXT,
  ip TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions (expires_at);

CREATE TABLE IF NOT EXISTS user_settings (
  user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  data TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS books (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  author TEXT,
  file_key TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  cover_key TEXT,
  content_hash TEXT,
  status TEXT NOT NULL DEFAULT 'unread' CHECK (status IN ('unread', 'reading', 'finished')),
  progress REAL NOT NULL DEFAULT 0 CHECK (progress >= 0 AND progress <= 1),
  cfi TEXT,
  added_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_read_at TEXT,
  finished_at TEXT,
  source TEXT NOT NULL DEFAULT 'upload' CHECK (source IN ('upload', 'public')),
  public_book_id TEXT,
  shared INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_books_user ON books (user_id, added_at DESC);
CREATE INDEX IF NOT EXISTS idx_books_public ON books (public_book_id);
CREATE INDEX IF NOT EXISTS idx_books_file_key ON books (file_key);
CREATE UNIQUE INDEX IF NOT EXISTS idx_books_user_public
  ON books (user_id, public_book_id) WHERE public_book_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public_books (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  author TEXT,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'other',
  language TEXT NOT NULL DEFAULT 'zh',
  tags TEXT NOT NULL DEFAULT '[]',
  cover_key TEXT,
  file_key TEXT NOT NULL,
  file_size INTEGER NOT NULL,
  content_hash TEXT,
  uploader_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  uploader_name TEXT,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected', 'removed')),
  review_note TEXT,
  reviewer_id TEXT,
  created_at TEXT NOT NULL,
  reviewed_at TEXT,
  published_at TEXT,
  add_count INTEGER NOT NULL DEFAULT 0,
  view_count INTEGER NOT NULL DEFAULT 0,
  rating_sum INTEGER NOT NULL DEFAULT 0,
  rating_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_public_status ON public_books (status, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_public_uploader ON public_books (uploader_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_public_hash ON public_books (content_hash);
CREATE INDEX IF NOT EXISTS idx_public_title ON public_books (title);
CREATE INDEX IF NOT EXISTS idx_public_category ON public_books (category, language);

CREATE TABLE IF NOT EXISTS reviews (
  id TEXT PRIMARY KEY,
  public_book_id TEXT NOT NULL REFERENCES public_books (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  content TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible', 'hidden')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (public_book_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_reviews_book ON reviews (public_book_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_reviews_user ON reviews (user_id);

CREATE TABLE IF NOT EXISTS bookmarks (
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL REFERENCES books (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  cfi TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  percentage REAL NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE (book_id, cfi)
);
CREATE INDEX IF NOT EXISTS idx_bookmarks_book ON bookmarks (book_id, created_at DESC);

CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  reporter_id TEXT REFERENCES users (id) ON DELETE SET NULL,
  reporter_name TEXT,
  target_type TEXT NOT NULL CHECK (target_type IN ('review', 'public_book', 'user')),
  target_id TEXT NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  resolver_id TEXT,
  resolution_note TEXT
);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports (status, created_at DESC);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_id TEXT,
  actor_name TEXT,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  meta TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs (created_at DESC);
