-- W77 Track Q：缓存来源列、manifest 指针、热切换开关（2026-12-18）
-- 注意：ALTER TABLE ADD COLUMN 不支持 IF NOT EXISTS，本文件只跑一次。
--   ai_cache.src                      来源标签，只做统计，不参与缓存键
--   ingest_jobs.manifest_key/hash/version  当前 manifest 的 R2 指针与版本
--   feature_flags / feature_flag_events    热切换与审计
ALTER TABLE ai_cache ADD COLUMN src TEXT NOT NULL DEFAULT '';
ALTER TABLE ingest_jobs ADD COLUMN manifest_key TEXT NOT NULL DEFAULT '';
ALTER TABLE ingest_jobs ADD COLUMN manifest_hash TEXT NOT NULL DEFAULT '';
ALTER TABLE ingest_jobs ADD COLUMN manifest_version INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS feature_flags (
  key           TEXT PRIMARY KEY,
  value         TEXT NOT NULL DEFAULT '',
  default_value TEXT NOT NULL DEFAULT '',
  note          TEXT NOT NULL DEFAULT '',
  updated_at    INTEGER NOT NULL DEFAULT 0,
  updated_by    TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS feature_flag_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  key        TEXT NOT NULL,
  old_value  TEXT,
  new_value  TEXT,
  updated_by TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_feature_flag_events_created ON feature_flag_events (created_at DESC);

INSERT OR IGNORE INTO feature_flags (key, value, default_value, note, updated_at, updated_by) VALUES
  ('gate0.enforce', '1', '1', '门 0 输入规范化 / manifest', 0, 'migration'),
  ('gate1.normalize', '1', '1', '门 1 语料规范化', 0, 'migration'),
  ('gate2.prompt_version', '', '', '门 2 提示词版本；空=当前版本', 0, 'migration'),
  ('gate3.retry', '1', '1', '门 3 失败句重试预算；0=关重试', 0, 'migration'),
  ('gate3.term_consistency', '0', '0', '跨句术语一致性（先只报告）', 0, 'migration'),
  ('gate4.enforce', '0', '0', '门 4 拦截；0=只报告', 0, 'migration'),
  ('cache.v2', '0', '0', '缓存键 v2（cues_hash 统一、src 移出键）；0=旧键', 0, 'migration'),
  ('rollout.shadow', '0', '0', '影子/灰度比例；0=关闭', 0, 'migration');
