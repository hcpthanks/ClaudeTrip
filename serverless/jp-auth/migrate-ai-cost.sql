-- AI 记账与提醒（2026-12-06）
-- 只跑一次；ALTER 不支持 IF NOT EXISTS，重复执行会报 duplicate column。

ALTER TABLE ai_usage ADD COLUMN hits INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ai_usage ADD COLUMN pt INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ai_usage ADD COLUMN ct INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ai_usage ADD COLUMN cost_micro INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ai_usage ADD COLUMN tier TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS alert_log (
  kind       TEXT NOT NULL,
  day        TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (kind, day)
);

CREATE INDEX IF NOT EXISTS idx_ai_usage_day ON ai_usage (day);
CREATE INDEX IF NOT EXISTS idx_alert_log_day ON alert_log (day);

-- 模型角色落表，改模型 / 改 fallback 不用重新部署（60 秒缓存）
INSERT OR IGNORE INTO model_config (key, model, fallback, status, note, updated_at)
VALUES ('ai.explain', 'qwen3.8-flash', 'qwen-flash', 'active', 'AI 讲解（2026-12）', 0),
       ('ai.translate', 'qwen3.8-flash', 'qwen-flash', 'active', 'AI 翻译（2026-12）', 0);
