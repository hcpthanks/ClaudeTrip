-- W33 迁移：字幕译文（2026-12-11）
-- 执行：npx wrangler d1 execute jp-auth --remote --file=migrate-w33.sql

ALTER TABLE ingest_cues ADD COLUMN tr TEXT;
