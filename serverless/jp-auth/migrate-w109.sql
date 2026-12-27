-- W109（2026-12-27）：300–600 秒同步分段的音轨副本。
-- asr_parts: JSON 数组 [{key,start_ms,bytes}]，由 /ingest-done 写入；识别完成/删除/过期时清 R2 与字段。
-- 在 D1 执行：wrangler d1 execute jp-auth --remote --file=migrate-w109.sql

ALTER TABLE ingest_jobs ADD COLUMN asr_parts TEXT;
