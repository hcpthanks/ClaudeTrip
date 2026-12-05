-- W35b 免费转写改成一次性，并按 IP / 设备只发一次
-- 1) 免费额度累计到 users，只增不减；不再按月重置。
ALTER TABLE users ADD COLUMN ingest_free_sec INTEGER NOT NULL DEFAULT 0;
-- 2) 提交转写时先按客户端报的时长占位，出结果后按实际时长校正。
ALTER TABLE ingest_jobs ADD COLUMN reserved_seconds INTEGER NOT NULL DEFAULT 0;
-- 3) 领取记录：同一个 IP / 同一台设备只能领一次免费额度。
CREATE TABLE IF NOT EXISTS ingest_free_grants (
  key TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ingest_free_grants_user ON ingest_free_grants(user_id);
-- 4) 迁移前已经转写过的时间计为已用，避免升级后再送一次。
UPDATE users SET ingest_free_sec = COALESCE((
  SELECT SUM(audio_seconds) FROM ingest_jobs WHERE ingest_jobs.user_id = users.id
), 0);
