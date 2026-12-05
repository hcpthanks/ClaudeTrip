-- M1.6 我的精听：任务表加原始文件名
-- 注意：ALTER TABLE ADD COLUMN 不支持 IF NOT EXISTS，本文件只跑一次。

ALTER TABLE ingest_jobs ADD COLUMN name TEXT;
