-- W80 打字练习：每次练习的成绩记录（skill 固定 write；sentence_id 见合同 §5.1）
CREATE TABLE IF NOT EXISTS typing_attempts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     TEXT NOT NULL,
  item_id     TEXT NOT NULL,
  sentence_id TEXT NOT NULL,
  skill       TEXT NOT NULL,
  lang        TEXT NOT NULL,
  mode        TEXT NOT NULL,
  input_text  TEXT NOT NULL,
  duration_ms INTEGER NOT NULL,
  accuracy    REAL NOT NULL,
  cpm         REAL NOT NULL,
  errors      INTEGER NOT NULL,
  idem_key    TEXT NOT NULL UNIQUE,
  created_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_typing_attempts_user ON typing_attempts(user_id, created_at);
