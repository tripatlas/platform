-- ============================================================================
-- 002_platform_role.sql —— 平台级角色 + 审计日志增强（expand 阶段）
--
-- 【向前兼容】（迁移向前兼容与升级流程 / 平台级角色的数据模型）：
--   ① expand ：本文件只做「加列 / 加索引」——旧版本服务端镜像在新 schema 下仍可运行；
--   ② migrate ：应用侧双读 + 回填由 003 完成；
--   ③ contract：确认无旧版本实例在跑后，下一个大版本再考虑收紧。
--
-- 【幂等】本文件的 ALTER TABLE 由「迁移版本表（schema_migrations）」保证只执行一次
--   —— SQLite 不支持 `ADD COLUMN IF NOT EXISTS`，用版本跟踪是唯一正确的幂等手段。
--
-- 【方言中立】不使用 AUTOINCREMENT / SERIAL / ILIKE / RETURNING / DO $$ / ENUM / JSONB。
-- ============================================================================

-- ── 平台级角色（与 plan_members.role 分表正交，平台级角色与计划级角色分表正交）───────────────────────
-- 【向前兼容】：先加列（可空 + 默认值），应用侧双读，再回填，最后收紧。
ALTER TABLE users ADD COLUMN platform_role TEXT NOT NULL DEFAULT 'user';
CREATE INDEX IF NOT EXISTS ix_users_platform_role ON users(platform_role);
CREATE INDEX IF NOT EXISTS ix_users_role_created ON users(platform_role, created_at DESC, id ASC);

-- ── 审计日志增强：补齐 actor / target / ip / ua / payload 摘要 ─────────────
ALTER TABLE audit_log ADD COLUMN target_user_id TEXT;
ALTER TABLE audit_log ADD COLUMN target_plan_id TEXT;
ALTER TABLE audit_log ADD COLUMN ip_prefix TEXT;
ALTER TABLE audit_log ADD COLUMN payload_summary TEXT;
ALTER TABLE audit_log ADD COLUMN is_read INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS ix_audit_actor  ON audit_log(actor_user_id, created_at);
CREATE INDEX IF NOT EXISTS ix_audit_action ON audit_log(action, created_at);
