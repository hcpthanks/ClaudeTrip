-- W35 精听额度：记录每个任务的实际字节数
-- 旧行保持 0；从这次迁移之后的上传开始计。汇总查询按 user_id + created_at 走已有索引。
ALTER TABLE ingest_jobs ADD COLUMN bytes INTEGER NOT NULL DEFAULT 0;
