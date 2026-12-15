-- 平台内 AI：个人配置、平台全局配置与生成任务。
--
-- 【密钥】只存 AES-256-GCM 密文与末四位提示；明文永不落库、不出接口、不进审计。
-- 【任务】生成在服务端异步执行，成功只落草稿；取消/重试不自动改写真源。
-- 【方言中立】与应用层表一致：UUID 文本主键、ISO 时间文本、布尔用 0/1。
CREATE TABLE IF NOT EXISTS user_ai_configs (
  user_id            TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  protocol           TEXT NOT NULL,
  base_url           TEXT NOT NULL,
  model              TEXT NOT NULL,
  api_key_ciphertext TEXT NOT NULL,
  key_hint           TEXT NOT NULL,
  last_tested_at     TEXT,
  last_test_ok       INTEGER,
  last_test_code     TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS platform_ai_config (
  id                 TEXT PRIMARY KEY,
  enabled            INTEGER NOT NULL DEFAULT 0,
  protocol           TEXT NOT NULL,
  base_url           TEXT NOT NULL,
  model              TEXT NOT NULL,
  api_key_ciphertext TEXT NOT NULL,
  key_hint           TEXT NOT NULL,
  daily_limit        INTEGER NOT NULL DEFAULT 10,
  max_concurrency    INTEGER NOT NULL DEFAULT 1,
  last_tested_at     TEXT,
  last_test_ok       INTEGER,
  last_test_code     TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  updated_by         TEXT
);

CREATE TABLE IF NOT EXISTS ai_generation_jobs (
  id                  TEXT PRIMARY KEY,
  plan_id             TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  user_id             TEXT NOT NULL REFERENCES users(id),
  source              TEXT NOT NULL,
  protocol            TEXT NOT NULL,
  base_url            TEXT NOT NULL,
  model               TEXT NOT NULL,
  request_json        TEXT NOT NULL,
  status              TEXT NOT NULL,
  draft_id            TEXT,
  error_code          TEXT,
  error_message       TEXT,
  client_mutation_id  TEXT NOT NULL,
  created_at          TEXT NOT NULL,
  started_at          TEXT,
  finished_at         TEXT,
  UNIQUE (user_id, client_mutation_id)
);

CREATE INDEX IF NOT EXISTS ix_ai_jobs_status_created ON ai_generation_jobs(status, created_at, id);
CREATE INDEX IF NOT EXISTS ix_ai_jobs_user_created ON ai_generation_jobs(user_id, created_at);
CREATE INDEX IF NOT EXISTS ix_ai_jobs_plan_created ON ai_generation_jobs(plan_id, created_at);
