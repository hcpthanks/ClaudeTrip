-- W35 精听包与阅读通票分开：单独的到期时间
-- 已付费的老用户先沿用原通票到期时间，之后只由「精听包」订单延长。
ALTER TABLE users ADD COLUMN ingest_until INTEGER NOT NULL DEFAULT 0;
UPDATE users SET ingest_until = access_until WHERE access_until > 0;
