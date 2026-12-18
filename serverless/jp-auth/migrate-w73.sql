-- W73：账号级术语与识别纠错（跨任务继承，2026-12-18）
-- 背景：W71/W72 的 glossary / asr_fix 只存在单个任务上，而 /ingest-asr 在上传完成时
-- 立刻执行，此时任务术语必为空，热词 parameters.vocabulary 永远发不出去；重传新任务
-- 也不继承旧任务保存过的术语。
--   user_terms.glossary  账号级译名 / 热词（沿用任务 glossary 格式：每行「原文=译文」/「名字|译名|…」）
--   user_terms.asr_fix   账号级识别纠错（每行「误写=正写」）
-- 保存任务术语时顺手写入本表；/ingest-asr 提交前把本表并入任务并落回 ingest_jobs，
-- 让热词、转写后确定性替换、精听页展示共用同一份。
CREATE TABLE IF NOT EXISTS user_terms (
  user_id TEXT PRIMARY KEY,
  glossary TEXT NOT NULL DEFAULT '',
  asr_fix TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL DEFAULT 0
);
