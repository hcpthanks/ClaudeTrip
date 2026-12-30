-- W110-P0：待人工复核队列（needs_review）增加人工补录结果列
-- 管理原型「读音核对」页签：失败句 POST /admin/needs-review 落 needs_review，人工补录后标记 resolved。
-- 新库：先跑 schema.sql（needs_review 基础表）再按序跑 migrate-*.sql。
ALTER TABLE needs_review ADD COLUMN resolved INTEGER NOT NULL DEFAULT 0;
ALTER TABLE needs_review ADD COLUMN resolution TEXT NOT NULL DEFAULT '';
ALTER TABLE needs_review ADD COLUMN resolved_at INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_needs_review_task_created ON needs_review (task, created_at DESC);
