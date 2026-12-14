-- 版本备注：记录「回退自 v3」这类来源说明（R1 版本语义：回退产生新版本，不做原地回退）。
--
-- 幂等性由 schema_migrations 保证（每个文件只执行一次）——
-- SQLite 不支持 `ADD COLUMN IF NOT EXISTS`，所以这里不写 IF NOT EXISTS。
ALTER TABLE itinerary_versions ADD COLUMN note TEXT;
