-- W98 读音核对（/reading/verify）+ 我的句子分类字段（2026-12-22）
-- 用法：wrangler d1 execute jp-auth --local --file=migrate-w98.sql  再 --remote
-- 旧卡不清：新列默认空串；旧行 reading_meta 为空字符串（前端 parseMeta 当 null）。

-- 1) user_cards 新增 6 列
ALTER TABLE user_cards ADD COLUMN author TEXT NOT NULL DEFAULT '';
ALTER TABLE user_cards ADD COLUMN genre TEXT NOT NULL DEFAULT '';
ALTER TABLE user_cards ADD COLUMN lang TEXT NOT NULL DEFAULT '';
ALTER TABLE user_cards ADD COLUMN pinyin TEXT NOT NULL DEFAULT '';
ALTER TABLE user_cards ADD COLUMN explain TEXT NOT NULL DEFAULT '';
ALTER TABLE user_cards ADD COLUMN reading_meta TEXT NOT NULL DEFAULT '';

-- 2) 读音核对热开关（默认关；/admin/flags 可改）
INSERT OR IGNORE INTO feature_flags (key, value, default_value, note, updated_at, updated_by) VALUES
  ('reading.enabled', '0', '0', '读音核对总闸（0=关闭）', 0, 'migrate'),
  ('reading.mode', 'qwen_gen_doubao_verify', 'qwen_gen_doubao_verify', '默认核对模式', 0, 'migrate'),
  ('reading.gen', '', '', '四栏块生成模型：空=Qwen；doubao=豆包', 0, 'migrate'),
  ('reading.verify', '1', '1', '是否调用独立模型盲读', 0, 'migrate'),
  ('reading.block_format', '1', '1', '助手页允许四栏块', 0, 'migrate'),
  ('reading.enforce', '0', '0', '1=用已核读音替换假名栏；0=保留原栏并给候选', 0, 'migrate'),
  ('reading.max_options', '3', '3', '每句最多候选数（1-3）', 0, 'migrate'),
  ('reading.shadow_pct', '0', '0', '影子比例（0-100）', 0, 'migrate');

-- 3) 豆包模型角色（接入点 / 模型 ID 由后台模型管理或这里填；留空时用 env.ARK_READING_MODEL）
--    ARK_API_KEY 只走 wrangler secret put，不进任何表。
INSERT OR IGNORE INTO model_config (key, model, fallback, status, note, updated_at, updated_by) VALUES
  ('ai.reading.doubao', '', '', 'active', '读音核对：火山方舟豆包接入点 / 模型 ID', 0, 'migrate'),
  ('ai.chat.doubao', '', '', 'active', '四栏块生成：火山方舟豆包接入点 / 模型 ID', 0, 'migrate');
