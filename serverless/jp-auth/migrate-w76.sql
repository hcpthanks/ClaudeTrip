-- W76 Track Q 门 3：needs_review 记录失败分类（retryable / cue_error / human）。
-- 幂等：列已存在时 wrangler d1 execute 会报 duplicate column，可忽略或重复执行。
ALTER TABLE needs_review ADD COLUMN failure_class TEXT NOT NULL DEFAULT '';
