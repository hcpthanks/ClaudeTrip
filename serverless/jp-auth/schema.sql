-- 日语小说站 · 账号与每日阅读额度
-- 在 Cloudflare D1 执行：wrangler d1 execute jp-auth --remote --file=schema.sql

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,           -- uuid
  email         TEXT UNIQUE NOT NULL,
  created_at    INTEGER NOT NULL,           -- 注册时刻 ms
  trial_ends_at INTEGER NOT NULL,           -- created_at + 72h
  access_until  INTEGER NOT NULL DEFAULT 0  -- 付费到期 ms，0 = 未付费
);

CREATE TABLE IF NOT EXISTS daily (
  user_id     TEXT NOT NULL,
  day         TEXT NOT NULL,                -- YYYY-MM-DD，按 Asia/Shanghai
  seconds     INTEGER NOT NULL DEFAULT 0,   -- 当天累计阅读秒数
  granted_at  INTEGER,                      -- 当天 15 分钟额度的领取时刻
  last_ping   INTEGER,                      -- 上次心跳时刻，用于增量计算
  PRIMARY KEY (user_id, day)
);

CREATE TABLE IF NOT EXISTS login_codes (
  email      TEXT NOT NULL,
  code_hash  TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

-- 每次请求验证码都记一条，用于按 IP 限频和全局日熔断
CREATE TABLE IF NOT EXISTS send_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  ip         TEXT NOT NULL,               -- CF-Connecting-IP，取不到时记 'unknown'
  created_at INTEGER NOT NULL             -- 请求时刻 ms
);

CREATE INDEX IF NOT EXISTS idx_codes_email ON login_codes (email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_daily_day ON daily (day);
CREATE INDEX IF NOT EXISTS idx_send_log_ip ON send_log (ip, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_send_log_time ON send_log (created_at);

-- 付费用户「请求编曲」队列（2026-11-28）
-- 限额：每天 100 句、每周 300 句；交付周期 3 天–1 周
CREATE TABLE IF NOT EXISTS song_requests (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    TEXT NOT NULL,
  book       TEXT NOT NULL,              -- 书名
  para       TEXT NOT NULL,              -- 段落 id，如 b12
  text       TEXT NOT NULL,              -- 选段原文
  sentences  INTEGER NOT NULL,           -- 句数（计入额度）
  hash       TEXT NOT NULL,              -- book+para+text 的指纹，用于去重
  day        TEXT NOT NULL,              -- YYYY-MM-DD（Asia/Shanghai）
  week       TEXT NOT NULL,              -- YYYY-Www（ISO 周）
  created_at INTEGER NOT NULL,
  status     TEXT NOT NULL DEFAULT 'pending',  -- pending | done | rejected
  song_key   TEXT,                       -- 交付时的编曲缓存键
  note       TEXT
);

DROP INDEX IF EXISTS idx_song_req_hash;
CREATE UNIQUE INDEX IF NOT EXISTS idx_song_req_user_hash ON song_requests (user_id, hash, status);
CREATE INDEX IF NOT EXISTS idx_song_req_user_day ON song_requests (user_id, day);
CREATE INDEX IF NOT EXISTS idx_song_req_week ON song_requests (user_id, week);
CREATE INDEX IF NOT EXISTS idx_song_req_status ON song_requests (status, created_at);

-- 站内消息（2026-11-29）：权益通知、服务开通、到期提醒
-- 管理员先通过 wrangler d1 execute 手动写入，后台发送界面后补
CREATE TABLE IF NOT EXISTS messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    TEXT NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  read_at    INTEGER                -- NULL = 未读
);

CREATE INDEX IF NOT EXISTS idx_messages_user ON messages (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_unread ON messages (user_id, read_at);

-- AI 朗读音色（2026-11-29）：余额按字符计，300 字 ≈ 1 分钟
-- 体验 10 分钟 = 3000 字，注册后累计读满 1 小时发放一次
CREATE TABLE IF NOT EXISTS tts_wallet (
  user_id          TEXT PRIMARY KEY,
  trial_granted_at INTEGER,                    -- 体验发放时刻，NULL = 还没发
  chars_balance    INTEGER NOT NULL DEFAULT 0, -- 剩余字符（体验 + 购买）
  expires_at       INTEGER NOT NULL DEFAULT 0, -- 0 = 不过期
  updated_at       INTEGER NOT NULL DEFAULT 0
);

-- 每天的合成字符，用于对账和成本监控
CREATE TABLE IF NOT EXISTS tts_usage (
  user_id TEXT NOT NULL,
  day     TEXT NOT NULL,                       -- YYYY-MM-DD（Asia/Shanghai）
  chars   INTEGER NOT NULL DEFAULT 0,
  model   TEXT,                                -- 最后一次合成用的模型
  PRIMARY KEY (user_id, day)
);

CREATE INDEX IF NOT EXISTS idx_tts_usage_day ON tts_usage (day);

-- 按模型拆分的用量（W25）：tts_usage 沿用总量，这里记每个模型的实际字符
CREATE TABLE IF NOT EXISTS tts_model_usage (
  user_id TEXT NOT NULL,
  day     TEXT NOT NULL,
  model   TEXT NOT NULL,
  chars   INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day, model)
);

-- 模型角色 → 百炼模型 ID（W25）
-- 代码只认 key；升级模型时改这张表，60 秒内生效，不需要重新部署
CREATE TABLE IF NOT EXISTS model_config (
  key        TEXT PRIMARY KEY,                 -- tts.default / tts.premium / text.clean ...
  model      TEXT NOT NULL,
  fallback   TEXT,
  candidate  TEXT,                             -- 待晋升的模型（W27），NULL = 没有
  candidate_at INTEGER,                        -- 候选写入时刻
  params     TEXT,                             -- JSON：sample_rate / max_chars 等
  status     TEXT NOT NULL DEFAULT 'active',   -- active | candidate | disabled
  note       TEXT,
  updated_at INTEGER NOT NULL,
  updated_by TEXT
);

CREATE TABLE IF NOT EXISTS model_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  key        TEXT NOT NULL,
  from_model TEXT,
  to_model   TEXT,
  action     TEXT NOT NULL,                    -- add / promote / disable / rollback / test
  actor      TEXT,
  detail     TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_model_events_key ON model_events (key, created_at DESC);

-- 音色注册表（W26）：前端不再写死音色，GET /tts/voices 按当前模型返回可用音色
-- lang 存逗号分隔的支持语言（'ja,zh' / 'ja'）；model 目前只有一行默认模型
CREATE TABLE IF NOT EXISTS voice_config (
  id       TEXT PRIMARY KEY,                    -- huan / lingxin / fengyue / nanchuan / nagi
  label_zh TEXT NOT NULL,
  label_ja TEXT NOT NULL,
  lang     TEXT NOT NULL DEFAULT 'ja,zh',       -- 支持的语言，逗号分隔
  tier     TEXT NOT NULL DEFAULT 'standard',    -- standard | premium
  enabled  INTEGER NOT NULL DEFAULT 1,
  sort     INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS voice_model (
  voice_id       TEXT NOT NULL,
  model          TEXT NOT NULL,
  provider_voice TEXT NOT NULL,                 -- longanhuan_v3.1 / qwen-audio-3.1-tts-flash-nagi_ja
  sample_url     TEXT,                          -- 空 = tts-samples/{lang}-{id}.mp3
  PRIMARY KEY (voice_id, model)
);

INSERT OR IGNORE INTO voice_config (id, label_zh, label_ja, lang, tier, enabled, sort) VALUES
  ('huan',      '龙安欢 · 女声',   '龍安歓・女性', 'ja,zh', 'standard', 1, 10),
  ('lingxin',   '龙安灵心 · 女声', '龍安霊心・女性', 'ja,zh', 'standard', 1, 20),
  ('fengyue',   '龙安风悦 · 女声', '龍安風悦・女性', 'ja,zh', 'standard', 1, 30),
  ('nanchuan',  '许南川 · 男声',   '許南川・男性',  'ja,zh', 'standard', 1, 40),
  ('nagi',      '凪 · 男声',       '凪・男性',     'ja',    'standard', 1, 50);

INSERT OR IGNORE INTO voice_model (voice_id, model, provider_voice, sample_url) VALUES
  ('huan',     'qwen-audio-3.1-tts-flash', 'longanhuan_v3.1',                  NULL),
  ('lingxin',  'qwen-audio-3.1-tts-flash', 'longanlingxin_v3.1',               NULL),
  ('fengyue',  'qwen-audio-3.1-tts-flash', 'longanfengyue_v3.1',               NULL),
  ('nanchuan', 'qwen-audio-3.1-tts-flash', 'xunanchuan_v3.1',                  NULL),
  ('nagi',     'qwen-audio-3.1-tts-flash', 'qwen-audio-3.1-tts-flash-nagi_ja', NULL);

INSERT OR IGNORE INTO model_config
  (key, model, fallback, params, status, note, updated_at, updated_by)
VALUES
  ('tts.default', 'qwen-audio-3.1-tts-flash', '', NULL, 'active',
   '默认朗读；换模型改这一行，60 秒内生效', 0, 'schema');

-- 编曲任务（W15b）：一条 song_requests 对应一条任务。
-- 音频不存 D1，存 R2；result 里只放自己的地址（/song-audio/<key>）。
CREATE TABLE IF NOT EXISTS song_jobs (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  request_id   INTEGER NOT NULL,
  user_id      TEXT NOT NULL,
  provider     TEXT NOT NULL DEFAULT 'stub',   -- stub | suno
  status       TEXT NOT NULL DEFAULT 'queued', -- queued | running | done | failed
  progress     INTEGER NOT NULL DEFAULT 0,
  payload      TEXT NOT NULL DEFAULT '{}',     -- 歌词 / 曲风 / 人声 / 语言
  task_id      TEXT,                           -- 服务商任务号
  result       TEXT,                           -- JSON {tracks, lyrics, timings}
  error        TEXT,
  created_at   INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL,
  last_poll_at INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_song_jobs_user ON song_jobs (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_song_jobs_status ON song_jobs (status, updated_at);

-- 运行时需要写的密钥（如 Suno refresh token 轮换后的新值）。
-- 初始值仍放 Worker secret；表里只存轮换后的覆盖值。
CREATE TABLE IF NOT EXISTS app_secrets (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 编曲 AI 助手（W16-1）：纯文本任务，按天计数，不消耗 Suno 积分。
CREATE TABLE IF NOT EXISTS assist_usage (
  user_id TEXT NOT NULL,
  day     TEXT NOT NULL,                       -- YYYY-MM-DD（Asia/Shanghai）
  n       INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);

CREATE INDEX IF NOT EXISTS idx_assist_usage_day ON assist_usage (day);

-- 编曲权益（W15c）：按用户开通。
-- credits = 预付费剩余首数；until_ms = 订阅有效期的截止毫秒（0 = 没有订阅）。
-- 两者任一有效即可提交编曲；订阅期内不扣 credits，仍受每日次数（SING_DAILY*）限制。
CREATE TABLE IF NOT EXISTS sing_wallet (
  user_id    TEXT PRIMARY KEY,
  credits    INTEGER NOT NULL DEFAULT 0,
  until_ms   INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);

-- 支付订单（W16a）：收款码付款后人工核对开通。
-- sku 目前只有 pass（通票两年）；以后可加 sing3 / ai10 等。
CREATE TABLE IF NOT EXISTS pay_orders (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    TEXT,
  email      TEXT NOT NULL,
  sku        TEXT NOT NULL DEFAULT 'pass',
  channel    TEXT NOT NULL DEFAULT 'wechat',  -- wechat | paypal
  currency   TEXT NOT NULL DEFAULT 'CNY',     -- CNY | USD
  amount     INTEGER NOT NULL DEFAULT 0,      -- 元 / 美元
  note       TEXT,
  status     TEXT NOT NULL DEFAULT 'pending', -- pending | done | rejected
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  granted_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_pay_orders_status ON pay_orders (status, created_at);
CREATE INDEX IF NOT EXISTS idx_pay_orders_email ON pay_orders (email, created_at);

-- AI 讲解 / 翻译用量（2026-12-06）：按用户、按日、按用途计数。
-- 缓存命中不计数；全站日预算由 SUM(n) 判定。
CREATE TABLE IF NOT EXISTS ai_usage (
  user_id    TEXT NOT NULL,
  day        TEXT NOT NULL,
  kind       TEXT NOT NULL,                    -- explain | translate | explain_ip
  n          INTEGER NOT NULL DEFAULT 0,       -- 真实调用次数
  hits       INTEGER NOT NULL DEFAULT 0,       -- 缓存命中次数（不花钱）
  pt         INTEGER NOT NULL DEFAULT 0,       -- 输入 token 累计
  ct         INTEGER NOT NULL DEFAULT 0,       -- 输出 token 累计
  cost_micro INTEGER NOT NULL DEFAULT 0,       -- 金额，单位百万分之一元
  tier       TEXT NOT NULL DEFAULT '',         -- paid | trial | registered
  PRIMARY KEY (user_id, day, kind)
);

CREATE INDEX IF NOT EXISTS idx_ai_usage_day ON ai_usage (day);

-- 提醒去重：同类提醒每天只发一封
CREATE TABLE IF NOT EXISTS alert_log (
  kind       TEXT NOT NULL,
  day        TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (kind, day)
);

CREATE INDEX IF NOT EXISTS idx_alert_log_day ON alert_log (day);

-- AI 结果缓存（2026-12-06）：句子级，跨用户共享。
-- key = sha256(用途|模型|prompt 版本|语言|原文)，换模型后旧缓存自然失效。
CREATE TABLE IF NOT EXISTS ai_cache (
  hash       TEXT PRIMARY KEY,
  kind       TEXT NOT NULL,
  model      TEXT NOT NULL,
  prompt_ver INTEGER NOT NULL,
  body       TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  src        TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_ai_cache_created ON ai_cache (created_at);

-- 句子本跨设备同步（W43，2026-12-08）：只同步精听页收的句子，媒体仍按原地址播。
-- id 由客户端按「来源 + 原句」算，天然幂等；deleted 是墓碑，防止本机删了又被云端拉回来。
CREATE TABLE IF NOT EXISTS user_cards (
  user_id    TEXT NOT NULL,
  id         TEXT NOT NULL,
  text       TEXT NOT NULL,
  orig       TEXT NOT NULL DEFAULT '',
  zh         TEXT NOT NULL DEFAULT '',
  ruby       TEXT NOT NULL DEFAULT '',
  src_kind   TEXT NOT NULL DEFAULT '',
  src_id     TEXT NOT NULL DEFAULT '',
  src_name   TEXT NOT NULL DEFAULT '',
  audio      TEXT NOT NULL DEFAULT '',
  at_ms      INTEGER NOT NULL DEFAULT 0,
  end_ms     INTEGER NOT NULL DEFAULT 0,
  added      INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  deleted    INTEGER NOT NULL DEFAULT 0,
  author     TEXT NOT NULL DEFAULT '',
  genre      TEXT NOT NULL DEFAULT '',
  lang       TEXT NOT NULL DEFAULT '',
  pinyin     TEXT NOT NULL DEFAULT '',
  explain    TEXT NOT NULL DEFAULT '',
  reading_meta TEXT NOT NULL DEFAULT '',
  sentence_key TEXT NOT NULL DEFAULT '',
  audio_key  TEXT NOT NULL DEFAULT '',
  level      TEXT NOT NULL DEFAULT '',
  tags       TEXT NOT NULL DEFAULT '[]',
  next_due   INTEGER NOT NULL DEFAULT 0,
  mastery    INTEGER NOT NULL DEFAULT 0,
  origin_agent TEXT NOT NULL DEFAULT '',
  item_type  TEXT NOT NULL DEFAULT 'sentence',
  PRIMARY KEY (user_id, id)
);

CREATE INDEX IF NOT EXISTS idx_user_cards_updated ON user_cards (user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_user_cards_added ON user_cards (user_id, added DESC);
CREATE INDEX IF NOT EXISTS idx_user_cards_due ON user_cards (user_id, next_due);
CREATE INDEX IF NOT EXISTS idx_user_cards_audio_key ON user_cards (user_id, audio_key);

-- P4：标准音 TTS 持久层（R2 tts/ 前缀对象元数据；90 天未访问且无收藏引用才清）
CREATE TABLE IF NOT EXISTS tts_asset (
  key TEXT PRIMARY KEY,
  bytes INTEGER NOT NULL DEFAULT 0,
  voice TEXT NOT NULL DEFAULT '',
  speed TEXT NOT NULL DEFAULT '1',
  text_hash TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  last_access_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tts_asset_access ON tts_asset (last_access_at);

-- 站内反馈（W47）：正文和图片数量留档；图片随邮件发，不落 R2。
CREATE TABLE IF NOT EXISTS feedback (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    TEXT NOT NULL,
  email      TEXT NOT NULL DEFAULT '',
  kind       TEXT NOT NULL DEFAULT 'other',
  page       TEXT NOT NULL DEFAULT '',
  text       TEXT NOT NULL,
  images     INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_feedback_user ON feedback (user_id, created_at DESC);

-- 验证码失败记录（W55）：按邮箱 / IP 限流，防止 6 位码被爆破。
CREATE TABLE IF NOT EXISTS verify_fails (
  email      TEXT NOT NULL,
  ip         TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_verify_fails_email ON verify_fails (email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_verify_fails_ip ON verify_fails (ip, created_at DESC);

-- 下单尝试记录（W55）：订单接口免登录，按 IP 限频，防止刷单和刷站长通知。
CREATE TABLE IF NOT EXISTS pay_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  ip         TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_pay_log_ip ON pay_log (ip, created_at DESC);

-- 回译核对样本（W70）：每次在线核对的判定与问题标签，按天汇总到后台。
CREATE TABLE IF NOT EXISTS verify_samples (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    TEXT NOT NULL,
  day        TEXT NOT NULL,
  genre      TEXT NOT NULL,
  direction  TEXT NOT NULL,
  src_hash   TEXT NOT NULL,
  verdict    TEXT NOT NULL,
  issues     TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_verify_samples_day ON verify_samples (day, genre, verdict);

-- 门 3 重试后仍不合格的句子（W70）：落库供人工抽样，不再只出现在响应里。
CREATE TABLE IF NOT EXISTS needs_review (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  task          TEXT NOT NULL,
  genre         TEXT NOT NULL DEFAULT '',
  issues        TEXT NOT NULL DEFAULT '[]',
  snippet       TEXT NOT NULL,
  failure_class TEXT NOT NULL DEFAULT '',
  created_at    INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_needs_review_created ON needs_review (created_at DESC);

-- Track Q 热切换（W77）：运行时开关 + 审计；默认值见 src/flags.js。
CREATE TABLE IF NOT EXISTS feature_flags (
  key           TEXT PRIMARY KEY,
  value         TEXT NOT NULL DEFAULT '',
  default_value TEXT NOT NULL DEFAULT '',
  note          TEXT NOT NULL DEFAULT '',
  updated_at    INTEGER NOT NULL DEFAULT 0,
  updated_by    TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS feature_flag_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  key        TEXT NOT NULL,
  old_value  TEXT,
  new_value  TEXT,
  updated_by TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_feature_flag_events_created ON feature_flag_events (created_at DESC);

-- W104：匿名打字每日次数（设备 + IP 指纹哈希 + 幂等键）。
CREATE TABLE IF NOT EXISTS typing_anon_attempts (
  idem_key   TEXT PRIMARY KEY,
  fp_key     TEXT NOT NULL,
  day        TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_typing_anon_day ON typing_anon_attempts (fp_key, day);

-- W118（2027-01-02）：助手请求级审计 / 反馈（30 天清理）；同 migrate-w118.sql。
CREATE TABLE IF NOT EXISTS chat_requests (
  request_id       TEXT PRIMARY KEY,
  user_id          TEXT NOT NULL,
  day              TEXT NOT NULL DEFAULT '',
  created_at       INTEGER NOT NULL,
  latency_ms       INTEGER NOT NULL DEFAULT 0,
  stage            TEXT NOT NULL DEFAULT '',
  scope            TEXT NOT NULL DEFAULT '',
  model            TEXT NOT NULL DEFAULT '',
  fallback_model   TEXT NOT NULL DEFAULT '',
  pt               INTEGER NOT NULL DEFAULT 0,
  ct               INTEGER NOT NULL DEFAULT 0,
  cost_micro       INTEGER NOT NULL DEFAULT 0,
  truncated        INTEGER NOT NULL DEFAULT 0,
  fell_back        INTEGER NOT NULL DEFAULT 0,
  history_msgs     INTEGER NOT NULL DEFAULT 0,
  history_chars    INTEGER NOT NULL DEFAULT 0,
  history_dropped  INTEGER NOT NULL DEFAULT 0,
  history_clipped  INTEGER NOT NULL DEFAULT 0,
  question_chars   INTEGER NOT NULL DEFAULT 0,
  reply_chars      INTEGER NOT NULL DEFAULT 0,
  question         TEXT NOT NULL DEFAULT '',
  reply            TEXT NOT NULL DEFAULT '',
  error_code       TEXT NOT NULL DEFAULT '',
  error_message    TEXT NOT NULL DEFAULT '',
  client_aborted   INTEGER NOT NULL DEFAULT 0,
  feedback         TEXT NOT NULL DEFAULT '',
  feedback_text    TEXT NOT NULL DEFAULT '',
  tools_used       TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_chat_requests_user_day ON chat_requests (user_id, day);
CREATE INDEX IF NOT EXISTS idx_chat_requests_created ON chat_requests (created_at DESC);
