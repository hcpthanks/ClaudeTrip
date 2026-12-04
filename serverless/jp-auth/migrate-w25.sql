-- W25 迁移：模型配置与用量按模型记账（2026-12-03）
-- 只用于已经建过库的环境；新库直接跑 schema.sql 即可。
-- 执行：npx wrangler d1 execute jp-auth --remote --file=migrate-w25.sql

ALTER TABLE tts_usage ADD COLUMN model TEXT;

CREATE TABLE IF NOT EXISTS tts_model_usage (
  user_id TEXT NOT NULL,
  day     TEXT NOT NULL,
  model   TEXT NOT NULL,
  chars   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day, model)
);

CREATE TABLE IF NOT EXISTS model_config (
  key        TEXT PRIMARY KEY,
  model      TEXT NOT NULL,
  fallback   TEXT,
  params     TEXT,
  status     TEXT NOT NULL DEFAULT 'active',
  note       TEXT,
  updated_at INTEGER NOT NULL,
  updated_by TEXT
);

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

INSERT OR IGNORE INTO model_config
  (key, model, fallback, params, status, note, updated_at, updated_by)
VALUES
  ('tts.default', 'qwen-audio-3.1-tts-flash', '', NULL, 'active',
   '默认朗读；换模型改这一行，60 秒内生效', 0, 'migration');
