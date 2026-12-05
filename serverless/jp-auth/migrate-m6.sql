-- W35c 通票赠送精听转写：每个账号只送一次，续费不叠加。
ALTER TABLE users ADD COLUMN ingest_gift_sec INTEGER NOT NULL DEFAULT 0;
