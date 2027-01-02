-- W118（2027-01-02）：助手升级——请求级审计 / 反馈（chat_requests），30 天清理。
--   wrangler d1 execute jp-auth --remote --file=migrate-w118.sql
-- 注意：表可重复创建；不修改既有表。
CREATE TABLE IF NOT EXISTS chat_requests (
  request_id       TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL,
  day              TEXT NOT NULL DEFAULT '',
  created_at       INTEGER NOT NULL,
  latency_ms       INTEGER NOT NULL DEFAULT 0,
  stage            TEXT NOT NULL DEFAULT '',
  scope            TEXT NOT NULL DEFAULT '',
  model            TEXT NOT NULL DEFAULT '',
  fallback_model   TEXT NOT NULL DEFAULT '',
  pt               INTEGER NOT NULL DEFAULT 0,
  ct               INTEGER NOT NULL DEFAULT 0,
  cost_micro       INTEGER NOT NULL DEFAULT 0,
  truncated        INTEGER NOT NULL DEFAULT 0,
  fell_back        INTEGER NOT NULL DEFAULT 0,
  history_msgs     INTEGER NOT NULL DEFAULT 0,
  history_chars    INTEGER NOT NULL DEFAULT 0,
  history_dropped  INTEGER NOT NULL DEFAULT 0,
  history_clipped  INTEGER NOT NULL DEFAULT 0,
  question_chars   INTEGER NOT NULL DEFAULT 0,
  reply_chars      INTEGER NOT NULL DEFAULT 0,
  question         TEXT NOT NULL DEFAULT '',
  reply            TEXT NOT NULL DEFAULT '',
  error_code       TEXT NOT NULL DEFAULT '',
  error_message    TEXT NOT NULL DEFAULT '',
  client_aborted   INTEGER NOT NULL DEFAULT 0,
  feedback         TEXT NOT NULL DEFAULT '',
  feedback_text    TEXT NOT NULL DEFAULT '',
  tools_used       TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_chat_requests_user_day ON chat_requests (user_id, day);
CREATE INDEX IF NOT EXISTS idx_chat_requests_created ON chat_requests (created_at DESC);
