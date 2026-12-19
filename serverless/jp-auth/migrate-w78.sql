-- W78（2026-12-19）：存储档 / ASR 钱包 / 保留期。
-- 在 D1 执行：wrangler d1 execute jp-auth --remote --file=migrate-w78.sql

ALTER TABLE ingest_jobs ADD COLUMN keep_until INTEGER;
ALTER TABLE ingest_jobs ADD COLUMN asr_source TEXT NOT NULL DEFAULT '';
ALTER TABLE ingest_jobs ADD COLUMN sha256 TEXT;
ALTER TABLE ingest_jobs ADD COLUMN retry_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ingest_jobs ADD COLUMN cache_hit INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ingest_jobs ADD COLUMN queued_at INTEGER;
ALTER TABLE ingest_jobs ADD COLUMN started_at INTEGER;

CREATE INDEX IF NOT EXISTS idx_ingest_keep ON ingest_jobs(deleted_at, keep_until);
CREATE INDEX IF NOT EXISTS idx_ingest_user_sha ON ingest_jobs(user_id, sha256);

-- 存储档（store100 / store500 / store1t），一人一行；到期后 30 天宽限只读。
CREATE TABLE IF NOT EXISTS storage_plans (
  user_id      TEXT PRIMARY KEY,
  tier         TEXT NOT NULL,
  quota_bytes  INTEGER NOT NULL,
  file_bytes   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  grace_until  INTEGER NOT NULL DEFAULT 0,
  updated_at   INTEGER NOT NULL
);

-- ASR 分钟钱包（照 tts_wallet）：remaining_sec 是秒；expires_at 之后余额作废。
CREATE TABLE IF NOT EXISTS asr_wallet (
  user_id       TEXT PRIMARY KEY,
  remaining_sec INTEGER NOT NULL DEFAULT 0,
  expires_at    INTEGER NOT NULL DEFAULT 0,
  updated_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS asr_ledger (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    TEXT NOT NULL,
  job_id     TEXT,
  delta_sec  INTEGER NOT NULL,
  reason     TEXT NOT NULL,
  order_id   INTEGER,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_asr_ledger_user ON asr_ledger(user_id, created_at);

-- 同用户去重缓存：同账号重复上传同一文件（SHA-256 指纹相同）直接复用已转写任务，不重复扣额度。
CREATE TABLE IF NOT EXISTS ingest_media_cache (
  user_id    TEXT NOT NULL,
  sha256     TEXT NOT NULL,
  job_id     TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, sha256)
);
