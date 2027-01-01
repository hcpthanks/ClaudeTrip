-- W113（P4，2027-01-01）：四智能体练习 写 Agent / 收藏扩列 / SRS / TTS 持久层（在 migrate-w112.sql 之后执行一次）
--   wrangler d1 execute jp-auth --remote --file=migrate-w113.sql
-- 注意：SQLite 的 ADD COLUMN 无 IF NOT EXISTS，本文件只执行一次。

-- 收藏（user_cards）扩 8 列：sentence_key / audio_key / level / tags / next_due / mastery / origin_agent / item_type
ALTER TABLE user_cards ADD COLUMN sentence_key TEXT NOT NULL DEFAULT '';
ALTER TABLE user_cards ADD COLUMN audio_key TEXT NOT NULL DEFAULT '';
ALTER TABLE user_cards ADD COLUMN level TEXT NOT NULL DEFAULT '';
ALTER TABLE user_cards ADD COLUMN tags TEXT NOT NULL DEFAULT '[]';
ALTER TABLE user_cards ADD COLUMN next_due INTEGER NOT NULL DEFAULT 0;
ALTER TABLE user_cards ADD COLUMN mastery INTEGER NOT NULL DEFAULT 0;
ALTER TABLE user_cards ADD COLUMN origin_agent TEXT NOT NULL DEFAULT '';
ALTER TABLE user_cards ADD COLUMN item_type TEXT NOT NULL DEFAULT 'sentence';
-- 旧卡回填 next_due（按收藏时间立即到期；SRS 字段以后只由 /cards/review 改）
UPDATE user_cards SET next_due = added WHERE next_due = 0 AND added > 0;

CREATE INDEX IF NOT EXISTS idx_user_cards_due ON user_cards (user_id, next_due);
CREATE INDEX IF NOT EXISTS idx_user_cards_audio_key ON user_cards (user_id, audio_key);

-- 标准音 TTS 持久层（R2 tts/ 前缀的对象元数据；90 天未访问且无收藏引用才清）
CREATE TABLE IF NOT EXISTS tts_asset (
  key TEXT PRIMARY KEY,
  bytes INTEGER NOT NULL DEFAULT 0,
  voice TEXT NOT NULL DEFAULT '',
  speed TEXT NOT NULL DEFAULT '1',
  text_hash TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  last_access_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tts_asset_access ON tts_asset (last_access_at);

-- 精听 cue 稳定 id（删句 / 重排保持不变；旧行为空，读取时按 job|start|text 哈希回填）
ALTER TABLE ingest_cues ADD COLUMN cue_uid TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS idx_ingest_cues_uid ON ingest_cues (job_id, cue_uid);
