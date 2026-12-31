-- W112（P3，2026-12-31）：四智能体练习 跟读打分 / 录音（在 migrate-w111.sql 之后执行一次）
--   wrangler d1 execute jp-auth --remote --file=migrate-w112.sql
-- practice_attempts 音频列（audio_key / audio_bytes / audio_expire_at / audio_gone）已在 w111 建好，这里只补打分版本与低置信度标记、加索引。
-- 注意：SQLite 的 ADD COLUMN 无 IF NOT EXISTS，本文件只执行一次。

ALTER TABLE practice_attempts ADD COLUMN score_version INTEGER NOT NULL DEFAULT 0;
ALTER TABLE practice_attempts ADD COLUMN low_conf INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_practice_attempts_audio ON practice_attempts (audio_gone, audio_expire_at);
CREATE INDEX IF NOT EXISTS idx_practice_attempts_audio_key ON practice_attempts (audio_key);
