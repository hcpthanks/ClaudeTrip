-- M1 转写：ingest_jobs 补列 + 逐句 cues 表
-- 注意：ALTER TABLE ADD COLUMN 不支持 IF NOT EXISTS，本文件只跑一次。

ALTER TABLE ingest_jobs ADD COLUMN asr_task_id TEXT;
ALTER TABLE ingest_jobs ADD COLUMN cue_count INTEGER;

CREATE TABLE IF NOT EXISTS ingest_cues (
  job_id TEXT NOT NULL,
  idx INTEGER NOT NULL,
  start_ms INTEGER NOT NULL,
  end_ms INTEGER NOT NULL,
  text TEXT NOT NULL,
  PRIMARY KEY (job_id, idx)
);

CREATE INDEX IF NOT EXISTS idx_ingest_cues_job ON ingest_cues(job_id, idx);
