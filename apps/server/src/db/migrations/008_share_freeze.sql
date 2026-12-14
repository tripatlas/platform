-- ============================================================================
-- 008_share_freeze.sql —— 分享链接「冻结当前版本 / 跟随最新」+ 链接级地图开关
--
-- 【为什么需要 mode】规格 §2.10（R8）：分享时可选「冻结当前版本」或「跟随最新」。
--   跟随最新：每次访问都读 `itinerary_versions.is_active = 1` 的那一版（旧行为）；
--   冻结：创建时刻记下**当前生效版本 id**，此后行程怎么更新，链接都显示旧版本。
--   两者都只读、都只读**一个**版本，绝不「拼接」多版本内容。
--
-- 【默认值 = 'latest'】存量链接语义不变（老数据直接按「跟随最新」继续工作），
--   因此本迁移对线上已有分享链接**零行为变更**。
--
-- 【frozen_version_id 可空】冻结链接在「创建时计划还没有任何行程版本」时写 NULL，
--   读取侧按「无版本可显示」处理（与跟随最新时的空行程表现一致）。
--
-- 【show_map】链接级开关：分享页是否显示地图（创建者决定）。
--   1 = 显示（默认，存量链接保持现状），0 = 不渲染地图容器。
--
-- 【方言中立】同 001–007：ALTER TABLE 由迁移版本表保证只执行一次。
-- ============================================================================

ALTER TABLE share_links ADD COLUMN mode TEXT NOT NULL DEFAULT 'latest';
ALTER TABLE share_links ADD COLUMN frozen_version_id TEXT;
ALTER TABLE share_links ADD COLUMN show_map INTEGER NOT NULL DEFAULT 1;
