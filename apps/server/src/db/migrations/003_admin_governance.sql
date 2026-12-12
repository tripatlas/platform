-- ============================================================================
-- 003_admin_governance.sql —— 平台治理与分享加固（expand 阶段）
--
-- 【方言中立】同 001/002：不使用 AUTOINCREMENT / SERIAL / ILIKE / RETURNING /
--   DO $$ / ENUM / 数组类型 / JSONB。
-- 【幂等】ALTER TABLE 由迁移版本表保证只执行一次。
-- ============================================================================

-- ── 分享链接加固：密码错误计数与锁定 ──────────────────────────────────────
ALTER TABLE share_links ADD COLUMN failed_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE share_links ADD COLUMN locked_until TEXT;
ALTER TABLE share_links ADD COLUMN last_viewed_at TEXT;

-- ── 同步幂等表增强：记录首次执行结果 ──────────────────────────────────────
-- 【为什么】幂等键命中时需要返回「首次执行的结果」，而不是重新执行一遍。
ALTER TABLE sync_mutations ADD COLUMN result_id TEXT;

-- ── 计划公开花名册（分享域隔离的关键一环，见下）────────────────────────────
-- 【为什么需要这一列】分享接口的物理隔离 的分享数据访问隔离要求：分享模块**不得**触碰
--   `plan_members`（成员域），只能读行程域与计划域。因此把「可公开的昵称列表」
--   作为**应用层维护的冗余列**挂在 `plans` 上（与 平台级查询接口的索引设计 的 `search_text` 同构）：
--   成员增删改时由 members 模块重写，分享模块只读这一列 —— 于是
--   `modules/share/**` 既不 import 成员域仓库，也不查询成员域表。
ALTER TABLE plans ADD COLUMN public_roster_json TEXT NOT NULL DEFAULT '[]';

-- ── 平台治理标记（A19：仅新增治理标记，不改原数据）─────────────────────────
CREATE TABLE IF NOT EXISTS plan_flags (
  id         TEXT PRIMARY KEY,
  plan_id    TEXT NOT NULL REFERENCES plans(id),
  flag       TEXT NOT NULL,
  reason     TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_plan_flags_plan ON plan_flags(plan_id, created_at DESC);

-- ── 密码重置一次性链接（A15：30 分钟 / 1 次）──────────────────────────────
CREATE TABLE IF NOT EXISTS password_resets (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL REFERENCES users(id),
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  TEXT NOT NULL,
  used_at     TEXT,
  created_by  TEXT NOT NULL,
  created_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_password_resets_user ON password_resets(user_id);
