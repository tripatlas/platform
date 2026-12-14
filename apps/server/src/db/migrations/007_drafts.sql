-- 草稿与提案（R3）：AI / 导入 / 外部通道的产出先落草稿，人确认才生效。
--
-- 【不变量】草稿不写 `itinerary_versions` —— 它不进版本列表、不出现在分享页、
-- 不影响任何现有读取路径；直到 `POST /api/drafts/:id/adopt` 才由行程域落成新版本。
-- 因此本表只被 `modules/drafts/**` 读写。
--
-- 【payload 是真源同构的完整 TripData】不存 ops（规格 §2.5「内容」）：
-- ops 在写入侧归一化为 TripData，落库口径与 `itinerary_versions.data_json` 同构，
-- 采纳时可直接走行程域既有的载荷校验与落版本路径。
--
-- 【TTL 30 天】`expires_at = created_at + 30 天`；过期只影响「能否写」（410），
-- 读取仍返回 200 + `expired: true`（「过期草稿打开显示『草稿已过期』而非报错」）。
--
-- 幂等性由 `schema_migrations` 保证（每个文件只执行一次）—— 因此这里不写
-- `IF NOT EXISTS`（SQLite 与本文件一一对应，重复执行会在迁移器层被挡下）。
CREATE TABLE drafts (
  id                TEXT PRIMARY KEY,
  plan_id           TEXT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
  base_version_no   INTEGER NOT NULL,                -- 草稿基于的版本号
  payload           TEXT NOT NULL,                   -- 完整 TripData 的 JSON（与真源同构，不存 ops）
  issues            TEXT,                            -- JSON 数组：导入/接入侧的提示项（可空）
  source_channel    TEXT NOT NULL,                   -- inbox_html | inbox_json | inbox_text | ai_mcp | manual
  status            TEXT NOT NULL,                   -- pending | adopted | rejected（过期由 expires_at 推导）
  reply             TEXT,                            -- 打回时给 AI 的回话（可空）
  created_by        TEXT,                            -- 成员 id（可空）
  created_at        TEXT NOT NULL,                   -- ISO 8601 UTC
  expires_at        TEXT NOT NULL,                   -- created_at + 30 天
  adopted_version_id TEXT                            -- 采纳后落成的版本 id
);

CREATE INDEX ix_drafts_plan_status ON drafts(plan_id, status);
CREATE INDEX ix_drafts_expires ON drafts(expires_at);
