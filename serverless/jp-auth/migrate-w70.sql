-- W70 迁移：回译核对样本 + 待复核队列（2026-12-17）
-- 执行：npx wrangler d1 execute jp-auth --remote --file=migrate-w70.sql

CREATE TABLE IF NOT EXISTS verify_samples (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    TEXT NOT NULL,
  day        TEXT NOT NULL,
  genre      TEXT NOT NULL,
  direction  TEXT NOT NULL,
  src_hash   TEXT NOT NULL,
  verdict    TEXT NOT NULL,
  issues     TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_verify_samples_day ON verify_samples (day, genre, verdict);

CREATE TABLE IF NOT EXISTS needs_review (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  task       TEXT NOT NULL,
  genre      TEXT NOT NULL DEFAULT '',
  issues     TEXT NOT NULL DEFAULT '[]',
  snippet    TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_needs_review_created ON needs_review (created_at DESC);
