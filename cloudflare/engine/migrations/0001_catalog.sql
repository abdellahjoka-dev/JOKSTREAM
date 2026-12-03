PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS catalog_categories (
 media_type TEXT NOT NULL CHECK (media_type IN ('live','movie','series')),
 category_id TEXT NOT NULL, category_name TEXT NOT NULL,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY (media_type, category_id));
CREATE TABLE IF NOT EXISTS catalog_items (
 media_type TEXT NOT NULL CHECK (media_type IN ('live','movie','series')),
 item_id TEXT NOT NULL, category_id TEXT, name TEXT NOT NULL,
 stream_icon TEXT, container_extension TEXT, added TEXT,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY (media_type, item_id));
CREATE INDEX IF NOT EXISTS idx_catalog_items_category ON catalog_items(media_type, category_id);
CREATE INDEX IF NOT EXISTS idx_catalog_items_name ON catalog_items(media_type, name);
CREATE TABLE IF NOT EXISTS catalog_sync_runs (
 run_id TEXT PRIMARY KEY, started_at TEXT NOT NULL, finished_at TEXT,
 status TEXT NOT NULL, live_count INTEGER NOT NULL DEFAULT 0,
 movie_count INTEGER NOT NULL DEFAULT 0, series_count INTEGER NOT NULL DEFAULT 0,
 error_code TEXT);
CREATE TABLE IF NOT EXISTS catalog_state (
 key TEXT PRIMARY KEY, value TEXT NOT NULL,
 updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
