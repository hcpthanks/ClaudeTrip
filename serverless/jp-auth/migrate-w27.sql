-- W27 迁移：模型候选字段（2026-12-03）
-- 执行：npx wrangler d1 execute jp-auth --remote --file=migrate-w27.sql

ALTER TABLE model_config ADD COLUMN candidate TEXT;
ALTER TABLE model_config ADD COLUMN candidate_at INTEGER;

CREATE TABLE IF NOT EXISTS model_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  key        TEXT NOT NULL,
  from_model TEXT,
  to_model   TEXT,
  action     TEXT NOT NULL,
  actor      TEXT,
  detail     TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_model_events_key ON model_events (key, created_at DESC);
