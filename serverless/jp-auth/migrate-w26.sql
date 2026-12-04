-- W26 迁移：音色注册表（2026-12-03）
-- 只用于已经建过库的环境；新库直接跑 schema.sql 即可。
-- 执行：npx wrangler d1 execute jp-auth --remote --file=migrate-w26.sql

CREATE TABLE IF NOT EXISTS voice_config (
  id       TEXT PRIMARY KEY,
  label_zh TEXT NOT NULL,
  label_ja TEXT NOT NULL,
  lang     TEXT NOT NULL DEFAULT 'ja,zh',
  tier     TEXT NOT NULL DEFAULT 'standard',
  enabled  INTEGER NOT NULL DEFAULT 1,
  sort     INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS voice_model (
  voice_id       TEXT NOT NULL,
  model          TEXT NOT NULL,
  provider_voice TEXT NOT NULL,
  sample_url     TEXT,
  PRIMARY KEY (voice_id, model)
);

INSERT OR IGNORE INTO voice_config (id, label_zh, label_ja, lang, tier, enabled, sort) VALUES
  ('huan',      '龙安欢 · 女声',   '龍安歓・女性', 'ja,zh', 'standard', 1, 10),
  ('lingxin',   '龙安灵心 · 女声', '龍安霊心・女性', 'ja,zh', 'standard', 1, 20),
  ('fengyue',   '龙安风悦 · 女声', '龍安風悦・女性', 'ja,zh', 'standard', 1, 30),
  ('nanchuan',  '许南川 · 男声',   '許南川・男性',  'ja,zh', 'standard', 1, 40),
  ('nagi',      '凪 · 男声',       '凪・男性',     'ja',    'standard', 1, 50);

INSERT OR IGNORE INTO voice_model (voice_id, model, provider_voice, sample_url) VALUES
  ('huan',     'qwen-audio-3.1-tts-flash', 'longanhuan_v3.1',                  NULL),
  ('lingxin',  'qwen-audio-3.1-tts-flash', 'longanlingxin_v3.1',               NULL),
  ('fengyue',  'qwen-audio-3.1-tts-flash', 'longanfengyue_v3.1',               NULL),
  ('nanchuan', 'qwen-audio-3.1-tts-flash', 'xunanchuan_v3.1',                  NULL),
  ('nagi',     'qwen-audio-3.1-tts-flash', 'qwen-audio-3.1-tts-flash-nagi_ja', NULL);
