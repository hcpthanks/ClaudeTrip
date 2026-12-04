-- W34 音视频导入：任务表
CREATE TABLE IF NOT EXISTS ingest_jobs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  object_key TEXT NOT NULL,
  model TEXT,
  lang TEXT,
  status TEXT NOT NULL DEFAULT 'uploaded',   -- uploaded|queued|asr|done|failed|canceled|deleted
  audio_seconds INTEGER,
  cost_yuan REAL,
  error TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  deleted_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_ingest_user ON ingest_jobs(user_id, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_ingest_key ON ingest_jobs(object_key);
