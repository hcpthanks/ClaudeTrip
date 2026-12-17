-- W71：ASR 风险标记与术语单一真源（2026-12-17）
-- 注意：ALTER TABLE ADD COLUMN 不支持 IF NOT EXISTS，本文件只跑一次。
--   ingest_jobs.glossary 术语表（每行「原文=译文」/ 人物行「名字|译名|...」）
--   ingest_jobs.asr_fix  ASR 误写确定性别名表（每行「误写=正写」）
--   ingest_cues.flags     JSON 数组：long_unfixed / lang_conflict / tiny_text / dup_text / term_fixed / low_conf / no_words
--   verify_samples.flags  回译核对请求里带上的来源句 flags（白名单过滤）
ALTER TABLE ingest_jobs ADD COLUMN glossary TEXT NOT NULL DEFAULT '';
ALTER TABLE ingest_jobs ADD COLUMN asr_fix TEXT NOT NULL DEFAULT '';
ALTER TABLE ingest_cues ADD COLUMN flags TEXT NOT NULL DEFAULT '[]';
ALTER TABLE verify_samples ADD COLUMN flags TEXT NOT NULL DEFAULT '[]';
