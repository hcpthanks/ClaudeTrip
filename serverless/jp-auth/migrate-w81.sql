-- W88 / 阶段二 S1：打字练习服务端复核。
-- 注意：ALTER TABLE ADD COLUMN 不支持 IF NOT EXISTS，本文件只跑一次；先迁移再部署 Worker。
--   typing_attempts.item_version  题目版本（item_id 的 @<n> 后缀）；旧记录默认 1。
--   限流不建新表：按 typing_attempts 里当日的用户记录数（idx_typing_attempts_user）计算，默认 2000 条/日。
--   idem_key 沿用全局 UNIQUE：UUID 碰撞可忽略，不重建表。
ALTER TABLE typing_attempts ADD COLUMN item_version INTEGER NOT NULL DEFAULT 1;
