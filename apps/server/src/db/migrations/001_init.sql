-- ============================================================================
-- 001_init.sql —— 基础表结构
--
-- 【方言中立】(迁移脚本的双库同源约定)：本文件在 SQLite 与 Postgres 上**原样**执行。
--   · 禁止出现：AUTOINCREMENT / SERIAL / BIGSERIAL / ILIKE / RETURNING /
--              DO $$ / ENUM / 数组类型 / JSONB
--   · 主键一律「应用层生成的 UUID 文本」——彻底消除自增主键的方言差异
--   · 布尔一律 INTEGER 0/1；时间一律 ISO 8601 UTC 文本；金额一律整数「分」
--
-- 【幂等】每条 DDL 均带 IF NOT EXISTS，可重复执行。
--
-- 【向前兼容】users.platform_role 不在本文件创建，而由 002_platform_role.sql
--   以 ALTER TABLE 追加（expand → migrate → contract 三步式，迁移向前兼容与升级流程）。
-- ============================================================================

-- ── 平台级主体 ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,                       -- 应用层生成的 UUID
  email         TEXT NOT NULL UNIQUE,                   -- 展示一律脱敏
  phone         TEXT,                                   -- 展示一律脱敏
  password_hash TEXT NOT NULL,                          -- scrypt；绝不进任何响应与审计
  display_name  TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'active',         -- active | banned
  banned_until  TEXT,                                   -- 空 = 永久封禁
  ban_reason    TEXT,
  search_text   TEXT,                                   -- 小写拼接：昵称+邮箱+手机号
  created_at    TEXT NOT NULL,
  last_login_at TEXT,
  updated_at    TEXT NOT NULL,
  deleted_at    TEXT                                    -- 软删除
);
CREATE INDEX IF NOT EXISTS ix_users_status_created ON users(status, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_users_last_login     ON users(last_login_at DESC);
CREATE INDEX IF NOT EXISTS ix_users_deleted_created ON users(deleted_at, created_at DESC);

-- ── 登录态 ────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,                          -- sha256(token)，明文不落库
  user_id    TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_sessions_user    ON sessions(user_id);
CREATE INDEX IF NOT EXISTS ix_sessions_expires ON sessions(expires_at);

-- ── 旅行计划 ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS plans (
  id                TEXT PRIMARY KEY,
  owner_user_id     TEXT NOT NULL REFERENCES users(id),
  name              TEXT NOT NULL,
  subtitle          TEXT,
  origin            TEXT,
  destinations_json TEXT NOT NULL DEFAULT '[]',
  headcount         INTEGER,
  headcount_pending INTEGER NOT NULL DEFAULT 0,
  start_date        TEXT,                               -- YYYY-MM-DD
  end_date          TEXT,
  days              INTEGER,
  budget_low_cents  INTEGER,
  budget_high_cents INTEGER,
  currency          TEXT NOT NULL DEFAULT 'CNY',
  roles_json        TEXT NOT NULL DEFAULT '[]',
  preferences_json  TEXT NOT NULL DEFAULT '{}',
  must_visit_json   TEXT NOT NULL DEFAULT '[]',
  avoid_json        TEXT NOT NULL DEFAULT '[]',
  special_needs     TEXT,
  notes             TEXT,
  active_version_id TEXT,
  status            TEXT NOT NULL DEFAULT 'active',      -- active | archived
  search_text       TEXT,                               -- 小写拼接：计划名+目的地+备注
  revision          INTEGER NOT NULL DEFAULT 0,
  deleted_at        TEXT,                               -- 软删除（回收站 30 天）
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_plans_owner          ON plans(owner_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_plans_active         ON plans(deleted_at);
CREATE INDEX IF NOT EXISTS ix_plans_owner_created  ON plans(owner_user_id, created_at DESC, id ASC);
CREATE INDEX IF NOT EXISTS ix_plans_status_created ON plans(status, created_at DESC, id ASC);
CREATE INDEX IF NOT EXISTS ix_plans_updated        ON plans(updated_at DESC, id ASC);
CREATE INDEX IF NOT EXISTS ix_plans_name           ON plans(name ASC, id ASC);
CREATE INDEX IF NOT EXISTS ix_plans_deleted_created ON plans(deleted_at, created_at DESC, id ASC);

-- ── 计划成员（计划级角色，与平台级角色**分表正交**，平台级角色与计划级角色分表正交）────────────────
CREATE TABLE IF NOT EXISTS plan_members (
  plan_id       TEXT NOT NULL REFERENCES plans(id),
  member_id     TEXT NOT NULL,
  user_id       TEXT REFERENCES users(id),              -- 匿名成员可为空
  role          TEXT NOT NULL,                          -- owner | admin | participant
  display_name  TEXT NOT NULL,
  avatar_url    TEXT,
  contact_type  TEXT NOT NULL DEFAULT 'none',           -- phone | email | none
  contact_value TEXT,
  joined_at     TEXT NOT NULL,                          -- 「加入后不追溯」依据
  seq           INTEGER NOT NULL,                       -- 成员固定顺序（余数分配唯一来源）
  status        TEXT NOT NULL DEFAULT 'active',         -- active | left
  PRIMARY KEY (plan_id, member_id)
);
CREATE INDEX IF NOT EXISTS ix_members_user    ON plan_members(user_id, status);
CREATE INDEX IF NOT EXISTS ix_members_plan    ON plan_members(plan_id, seq);
CREATE INDEX IF NOT EXISTS ix_members_planusr ON plan_members(plan_id, user_id);

-- ── 行程版本 ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS itinerary_versions (
  id                 TEXT PRIMARY KEY,
  plan_id            TEXT NOT NULL REFERENCES plans(id),
  version_no         INTEGER NOT NULL,
  data_json          TEXT NOT NULL,                     -- TripData
  phases_json        TEXT NOT NULL DEFAULT '[]',        -- Phase[]
  fingerprint        TEXT NOT NULL,
  contract_version   TEXT NOT NULL,
  renderer_version   TEXT NOT NULL,
  source             TEXT NOT NULL,                     -- import | manual | legacy
  import_level       TEXT,                              -- L0 | L1 | L2
  import_report_json TEXT,
  is_active          INTEGER NOT NULL DEFAULT 0,
  created_by         TEXT,
  created_at         TEXT NOT NULL,
  UNIQUE (plan_id, version_no)
);
CREATE INDEX IF NOT EXISTS ix_itin_plan    ON itinerary_versions(plan_id, version_no DESC);
CREATE INDEX IF NOT EXISTS ix_itin_active ON itinerary_versions(plan_id, is_active);

-- ── 账单（记账域；金额一律整数「分」）─────────────────────────────────────
CREATE TABLE IF NOT EXISTS expenses (
  id                   TEXT PRIMARY KEY,
  plan_id              TEXT NOT NULL REFERENCES plans(id),
  occurred_on          TEXT NOT NULL,                   -- YYYY-MM-DD
  phase_id             TEXT,                            -- NULL = 行程外
  phase_auto           INTEGER NOT NULL DEFAULT 1,
  category             TEXT NOT NULL,
  payment_method       TEXT NOT NULL,
  payer_id             TEXT NOT NULL,
  amount               INTEGER NOT NULL,                -- 可负（退款）
  amount_cny           INTEGER NOT NULL,
  currency             TEXT NOT NULL DEFAULT 'CNY',
  fx_rate              REAL,
  unit_basis           TEXT NOT NULL,
  unit_price           INTEGER,
  quantity             REAL,
  split_mode           TEXT NOT NULL,
  participants_json    TEXT NOT NULL DEFAULT '[]',
  shares_json          TEXT NOT NULL DEFAULT '{}',
  note                 TEXT,
  receipts_json        TEXT,
  related_expense_id   TEXT,
  revision             INTEGER NOT NULL DEFAULT 0,
  field_versions_json  TEXT NOT NULL DEFAULT '{}',
  deleted_at           TEXT,
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_exp_plan_date  ON expenses(plan_id, occurred_on);
CREATE INDEX IF NOT EXISTS ix_exp_plan_payer ON expenses(plan_id, payer_id);
CREATE INDEX IF NOT EXISTS ix_exp_phase      ON expenses(plan_id, phase_id);
CREATE INDEX IF NOT EXISTS ix_exp_deleted    ON expenses(plan_id, deleted_at);

-- ── 票据 ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS receipts (
  id           TEXT PRIMARY KEY,
  plan_id      TEXT NOT NULL REFERENCES plans(id),
  expense_id   TEXT,
  storage_path TEXT NOT NULL,                           -- data/uploads/...
  mime         TEXT,
  size_bytes   INTEGER,
  created_at   TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_receipts_plan ON receipts(plan_id);
CREATE INDEX IF NOT EXISTS ix_receipts_exp  ON receipts(expense_id);

-- ── 分享链接（明文 token 不落库）──────────────────────────────────────────
CREATE TABLE IF NOT EXISTS share_links (
  id             TEXT PRIMARY KEY,
  plan_id        TEXT NOT NULL REFERENCES plans(id),
  token_hash     TEXT NOT NULL UNIQUE,                  -- sha256(token)
  created_by     TEXT NOT NULL,
  include_budget INTEGER NOT NULL DEFAULT 1,
  show_members   INTEGER NOT NULL DEFAULT 0,
  include_notes  INTEGER NOT NULL DEFAULT 1,
  expires_at     TEXT,                                  -- NULL = 永久
  password_hash  TEXT,                                  -- scrypt
  max_views      INTEGER,
  view_count     INTEGER NOT NULL DEFAULT 0,
  revoked        INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL,
  revoked_at     TEXT
);
CREATE INDEX IF NOT EXISTS ix_share_plan ON share_links(plan_id, revoked);
CREATE INDEX IF NOT EXISTS ix_share_hash ON share_links(token_hash);

-- ── 分享访问日志 ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS share_access_log (
  id            TEXT PRIMARY KEY,
  share_link_id TEXT NOT NULL REFERENCES share_links(id),
  visited_at    TEXT NOT NULL,
  ip_prefix     TEXT,                                   -- 截断 IP（保留 3 段）
  user_agent    TEXT
);
CREATE INDEX IF NOT EXISTS ix_sharelog_time ON share_access_log(visited_at);
CREATE INDEX IF NOT EXISTS ix_sharelog_link ON share_access_log(share_link_id);

-- ── 邀请 ──────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS invitations (
  id         TEXT PRIMARY KEY,
  plan_id    TEXT NOT NULL REFERENCES plans(id),
  role       TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  created_by TEXT NOT NULL,
  expires_at TEXT NOT NULL,                             -- 24h
  max_uses   INTEGER NOT NULL DEFAULT 10,
  use_count  INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_invitations_plan ON invitations(plan_id);

-- ── 同步幂等表 ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS sync_mutations (
  client_mutation_id TEXT PRIMARY KEY,
  user_id            TEXT NOT NULL,
  plan_id            TEXT,
  applied_at         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_sync_user ON sync_mutations(user_id);

-- ── 审计日志（只增不改、不可删除，审计只增不改）───────────────────────────────────
-- 【本表没有任何 UPDATE / DELETE 的合法写入口】：唯一写入口是 src/lib/audit.ts。
CREATE TABLE IF NOT EXISTS audit_log (
  id              TEXT PRIMARY KEY,
  actor_user_id   TEXT NOT NULL,
  actor_role      TEXT NOT NULL,                         -- 操作发生时的角色快照
  action          TEXT NOT NULL,
  target_type     TEXT NOT NULL,
  target_id       TEXT,
  result          TEXT NOT NULL,                         -- success | denied | failed
  before_snapshot TEXT,
  after_snapshot  TEXT,
  reason          TEXT,
  ip              TEXT NOT NULL,
  user_agent      TEXT,
  request_id      TEXT,
  created_at      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_audit_created        ON audit_log(created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS ix_audit_actor_created  ON audit_log(actor_user_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS ix_audit_target_created ON audit_log(target_type, target_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS ix_audit_action_created ON audit_log(action, created_at DESC, id DESC);
