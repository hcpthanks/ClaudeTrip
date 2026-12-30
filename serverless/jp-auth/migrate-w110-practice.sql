-- W110（P1）：四智能体练习底座（读音生效区 / 建议区 / 配置 / 会话 / 匿名配额 / 会员到期 / 开关种子）
-- 新库：先跑 schema.sql 与 migrate-w70.sql（needs_review），再按编号跑本文件。
-- 注意：SQLite 的 ADD COLUMN 无 IF NOT EXISTS，本文件只执行一次。

ALTER TABLE users ADD COLUMN practice_until INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS reading_overrides (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lang TEXT NOT NULL,
  kind TEXT NOT NULL,
  surface TEXT NOT NULL,
  payload TEXT NOT NULL DEFAULT '{}',
  source TEXT NOT NULL DEFAULT 'seed',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL DEFAULT '',
  UNIQUE(lang, kind, surface)
);

CREATE TABLE IF NOT EXISTS reading_suggestions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lang TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'phrase',
  surface TEXT NOT NULL,
  sentence_hash TEXT NOT NULL DEFAULT '',
  reading TEXT NOT NULL DEFAULT '',
  options TEXT NOT NULL DEFAULT '[]',
  source TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  confidence REAL NOT NULL DEFAULT 0,
  payload TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending',
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  resolved_at INTEGER NOT NULL DEFAULT 0,
  resolved_by TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_reading_suggestions_status ON reading_suggestions (status, created_at DESC);

CREATE TABLE IF NOT EXISTS app_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS practice_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL DEFAULT '',
  active_sentence_id TEXT NOT NULL DEFAULT '',
  sentence_queue TEXT NOT NULL DEFAULT '[]',
  stage TEXT NOT NULL DEFAULT 'idle',
  resume_stage TEXT NOT NULL DEFAULT '',
  scores TEXT NOT NULL DEFAULT '{}',
  context_stack TEXT NOT NULL DEFAULT '[]',
  started_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  ended_reason TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_practice_sessions_user ON practice_sessions (user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS practice_anon (
  fp_key TEXT NOT NULL,
  day TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (fp_key, day)
);

INSERT OR IGNORE INTO app_config (key, value, updated_at) VALUES ('reading.overrides_version', '1', 1798588800000);

INSERT OR IGNORE INTO model_config (key, model, fallback, status, note, updated_at, updated_by) VALUES ('ai.practice', 'qwen3.8-flash', 'qwen-flash', 'active', '四智能体练习出句/朗读/生词（W110 P1）', 1798588800000, 'migrate-w110');

INSERT OR IGNORE INTO feature_flags (key, value, default_value, note, updated_at, updated_by) VALUES
  ('flag.agent_off', '', '', '四智能体总闸：空=开；all 或 read,listen,write,ask', 1798588800000, 'migrate-w110'),
  ('flag.prompt_rollback', '0', '0', '1=强制基线提示词版本', 1798588800000, 'migrate-w110'),
  ('flag.readonly', '0', '0', '1=停生成/写路由，保留复习与导出', 1798588800000, 'migrate-w110'),
  ('practice.enabled', '1', '1', '练习入口总开关', 1798588800000, 'migrate-w110'),
  ('practice.sse', '1', '1', '练习首屏 SSE 流式', 1798588800000, 'migrate-w110');

-- 读音生效区初始种子（来自 build/data/quality/reading_overrides.json 快照，共 100 条）
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'phrases', '夜も眠れぬ', '{"lang":"ja","default":"よるもねむれぬ","options":[{"kana":"よるもねむれぬ","label":"现代标准"},{"kana":"よもねむれぬ","label":"古典·和歌","gated":"classical","note":"文语读法：夜（よ）+ も；只有古典 / 和歌 / 江户风语境才默认"}]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'phrases', '今日の夜も眠れぬ', '{"lang":"ja","options":[{"kana":"きょうのよるもねむれぬ","label":"现代标准"}]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'phrases', '絵を描く', '{"lang":"ja","options":[{"kana":"えをかく","label":"常用读法"}]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '君', '{"readings":["きみ"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '俺', '{"readings":["おれ"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '女', '{"readings":["おんな"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '男', '{"readings":["おとこ"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '想う', '{"readings":["おもう"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '眠れ', '{"readings":["ねむれ"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '眠れぬ', '{"readings":["ねむれぬ"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '付き合っ', '{"readings":["つきあっ"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '付き合って', '{"readings":["つきあって"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '付き合う', '{"readings":["つきあう"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '一人', '{"options":[{"kana":"ひとり"},{"kana":"いちにん","label":"多读常见","note":"一人称 / 一人前 / 一人当たり"}]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '二人', '{"options":[{"kana":"ふたり"},{"kana":"ににん","label":"多读常见","note":"二人称 / 二人前"}]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '今日', '{"options":[{"kana":"きょう"},{"kana":"こんにち","label":"多读常见","note":"今日的 / 今日は（书信）"},{"kana":"こんじつ","label":"多读常见"}]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '明日', '{"options":[{"kana":"あした"},{"kana":"あす","label":"多读常见"},{"kana":"みょうにち","label":"多读常见","note":"正式场合"}]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '大人', '{"options":[{"kana":"おとな"},{"kana":"だいにん","label":"多读常见","note":"大人数 / 大人気"}]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '上手', '{"options":[{"kana":"じょうず"},{"kana":"うわて","label":"多读常见","note":"相扑 / 方位"},{"kana":"かみて","label":"多读常见","note":"舞台方位"}]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '人気', '{"options":[{"kana":"にんき"},{"kana":"ひとけ","label":"多读常见","note":"人気のない（没有人烟）"}]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '角', '{"options":[{"kana":"かど"},{"kana":"かく","label":"多读常见","note":"角度 / 三角"},{"kana":"つの","label":"多读常见","note":"动物的角"}]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '表', '{"options":[{"kana":"おもて"},{"kana":"ひょう","label":"多读常见","note":"一覧表 / 表す"}]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '五月', '{"options":[{"kana":"ごがつ"},{"kana":"さつき","label":"人名·专名","note":"五月（さつき：五月 / 人名）"}]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '夏目漱石', '{"readings":["なつめそうせき"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '函館', '{"readings":["はこだて"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '東京', '{"readings":["とうきょう"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '日本', '{"readings":["にほん","にっぽん"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '京都', '{"readings":["きょうと"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '今日は', '{"options":[{"kana":"きょうは","label":"现代标准"},{"kana":"こんにちは","label":"多读常见","note":"问候语：你好"}]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '肉身', '{"readings":["にくしん"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '三千代', '{"readings":["みちよ"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '門野', '{"readings":["かどの"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '夜もすがら', '{"readings":["よもすがら"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '出でて', '{"readings":["いでて"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '締って', '{"readings":["しまって"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('ja', 'words', '了念', '{"readings":["りょうねん"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '长大', '{"readings":["zhǎng dà"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '成长', '{"readings":["chéng zhǎng"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '银行', '{"readings":["yín háng"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '行走', '{"readings":["xíng zǒu"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '快乐', '{"readings":["kuài lè"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '音乐', '{"readings":["yīn yuè"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '重新', '{"readings":["chóng xīn"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '重要', '{"readings":["zhòng yào"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '重来', '{"readings":["chóng lái"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '重量', '{"readings":["zhòng liàng"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '还是', '{"readings":["hái shì"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '还有', '{"readings":["hái yǒu"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '归还', '{"readings":["guī huán"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '偿还', '{"readings":["cháng huán"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '了解', '{"readings":["liǎo jiě"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '得到', '{"readings":["dé dào"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '觉得', '{"readings":["jué de"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '睡觉', '{"readings":["shuì jiào"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '地方', '{"readings":["dì fang"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '处理', '{"readings":["chǔ lǐ"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '好处', '{"readings":["hǎo chù"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '爱好', '{"readings":["ài hào"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '数学', '{"readings":["shù xué"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '因为', '{"readings":["yīn wèi"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '认为', '{"readings":["rèn wéi"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '朝着', '{"readings":["cháo zhe"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '朝阳', '{"readings":["zhāo yáng"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '收藏', '{"readings":["shōu cáng"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '西藏', '{"readings":["xī zàng"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '看着', '{"readings":["kàn zhe"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '穿着', '{"readings":["chuān zhe"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '传记', '{"readings":["zhuàn jì"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '传达', '{"readings":["chuán dá"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '弹琴', '{"readings":["tán qín"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '子弹', '{"readings":["zǐ dàn"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '调查', '{"readings":["diào chá"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '调整', '{"readings":["tiáo zhěng"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '答案', '{"readings":["dá àn"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '答应', '{"readings":["dā ying"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '曾经', '{"readings":["céng jīng"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '解放', '{"readings":["jiě fàng"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '角色', '{"readings":["jué sè"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '角度', '{"readings":["jiǎo dù"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '露水', '{"readings":["lù shuǐ"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '露面', '{"readings":["lòu miàn"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '着重', '{"readings":["zhuó zhòng"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '着火', '{"readings":["zháo huǒ"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '便宜', '{"readings":["pián yi"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '方便', '{"readings":["fāng biàn"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '东西', '{"readings":["dōng xi"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '房子', '{"readings":["fáng zi"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '孩子', '{"readings":["hái zi"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '朋友', '{"readings":["péng you"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '时候', '{"readings":["shí hou"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '先生', '{"readings":["xiān sheng"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '学生', '{"readings":["xué sheng"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '名字', '{"readings":["míng zi"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '漂亮', '{"readings":["piào liang"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '窗户', '{"readings":["chuāng hu"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '衣服', '{"readings":["yī fu"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '哪儿', '{"readings":["nǎr"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '一会儿', '{"readings":["yī huìr"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '一点儿', '{"readings":["yì diǎnr"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
INSERT OR IGNORE INTO reading_overrides (lang, kind, surface, payload, source, created_at, updated_at, updated_by) VALUES ('zh', 'words', '花儿', '{"readings":["huār"]}', 'seed', 1798588800000, 1798588800000, 'migrate-w110');
