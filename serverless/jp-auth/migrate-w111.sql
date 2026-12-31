-- W111（P2，2026-12-31）：四智能体练习 作答记录 / 并发槽。
-- 在 migrate-w110-practice.sql 之后执行一次：
--   wrangler d1 execute jp-auth --remote --file=migrate-w111.sql
-- practice_attempts：每次提交一行（写即保存）；attempt_id 由服务端按 uid|session|sentence|attempt_no 算，重放不重复。
--   audio_* 四列 P2 只建不写，P3 录音上传启用。
-- practice_inflight：同用户并发 2 槽（AI 出句用），expires_at 过期自动回收，崩溃不锁死。

CREATE TABLE IF NOT EXISTS practice_attempts (
  attempt_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  sentence_id TEXT NOT NULL,
  sentence_json TEXT NOT NULL DEFAULT '{}',
  attempt_no INTEGER NOT NULL DEFAULT 1,
  source TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL DEFAULT '',
  reading TEXT NOT NULL DEFAULT '',
  translation TEXT NOT NULL DEFAULT '',
  speak_score REAL,
  write_score REAL,
  combined_score REAL,
  transcript TEXT NOT NULL DEFAULT '',
  input_text TEXT NOT NULL DEFAULT '',
  error_items TEXT NOT NULL DEFAULT '[]',
  stage TEXT NOT NULL DEFAULT 'reported',
  duration_ms INTEGER NOT NULL DEFAULT 0,
  audio_key TEXT NOT NULL DEFAULT '',
  audio_bytes INTEGER NOT NULL DEFAULT 0,
  audio_expire_at INTEGER NOT NULL DEFAULT 0,
  audio_gone INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(session_id, sentence_id, attempt_no)
);
CREATE INDEX IF NOT EXISTS idx_practice_attempts_session ON practice_attempts (session_id, created_at);
CREATE INDEX IF NOT EXISTS idx_practice_attempts_user ON practice_attempts (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS practice_inflight (
  user_id TEXT NOT NULL,
  slot INTEGER NOT NULL,
  token TEXT NOT NULL DEFAULT '',
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, slot)
);
CREATE INDEX IF NOT EXISTS idx_practice_inflight_exp ON practice_inflight (expires_at);
