-- ============================================================================
-- 004_plan_search_trgm.pg.sql —— Postgres 专属分叉（迁移脚本的双库同源约定中的「分叉约定」）
--
-- 【执行规则】迁移执行器规则：若存在 `NNN_name.<driver>.sql` 则**只执行该文件**；
--   否则执行 `NNN_name.sql`。每个 driver 最多命中一个文件，不允许同时执行
--   通用主文件 + 覆盖文件。
--   → 本文件在 **Postgres** 上执行；SQLite 形态下**不执行**任何等价文件。
--
-- 【目的】为平台级列表接口的模糊关键词检索提供 trigram GIN 索引。
--   SQLite 无等价能力（`LIKE '%kw%'` 无法走 B-tree 索引），走通用 LIKE 折中方案
--   —— 见平台级查询接口的通用要求「关于 模糊关键词与索引 的模糊关键词与索引」。
--
-- 【方言中立性】本文件**故意**只含 PG 专属语法，因此**不得**被 SQLite 执行。
--   CI（driver-isolation.test.ts）会断言：所有 `.sql` 通用文件不含方言专属语法，
--   且 `.pg.sql` / `.sqlite.sql` 文件只在其对应 driver 上被选中。
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS ix_plans_search_trgm
  ON plans USING gin (search_text gin_trgm_ops);

CREATE INDEX IF NOT EXISTS ix_users_search_trgm
  ON users USING gin (search_text gin_trgm_ops);
