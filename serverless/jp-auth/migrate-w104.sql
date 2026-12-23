-- W104（2026-12-23）：打字练习每日次数 10 / 20 / 1000 与匿名设备 + IP 计数。
-- 登录用户的次数仍按 typing_attempts 当日条数计算；匿名的成功提交记在这张表里，
-- fp_key = sha256(设备指纹 | IP)，只存哈希；idem_key 唯一避免网络重试重复计数。
CREATE TABLE IF NOT EXISTS typing_anon_attempts (
  idem_key   TEXT PRIMARY KEY,
  fp_key     TEXT NOT NULL,
  day        TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_typing_anon_day ON typing_anon_attempts (fp_key, day);
