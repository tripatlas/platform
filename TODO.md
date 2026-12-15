# TODO — 平台仓待办与未开发功能评估

> 本文件是本仓**唯一的待办清单入口**（维护约定：代码即文档）。
> 每条必须写清：现状 / 证据位置、是否该做、优先级、建议方案与验收。
> 完成或决定不做时**同步更新或删除对应条目**，不要留下过时描述。

## 优先级定义

| 级别 | 含义 |
|---|---|
| **P0** | 线上事故 / 数据错误，立即处理 |
| **P1** | 影响主流程可用性，当前迭代内处理 |
| **P2** | 明确收益或正确性边界，排期处理 |
| **P3** | 可选优化 / 低概率边界 / 待需求出现再做 |

---

## 进行中 / 外部依赖（不在本清单重复）

- **Web 端数据层去 Dexie、改为服务端数据库直读**：已完成（见提交历史与各 README），不再作为待办。

- **客户端仓 `applyRendererFilter({ mode })` 静默失效（P2，已知遗留）**
  - 现状 / 证据：M11 移除了行程筛选栏的「方式」行与 `#typebar`，渲染器不再响应方式筛选；
    客户端仓调用 `applyRendererFilter({ mode })` 仍按旧结构查找 `#typebar button[data-mode=...]`，
    点击落空但不报错（客户端仓当前暂停开发，不改其业务源码）。
  - 影响：仅影响客户端仓；Web / 导出 HTML 的日期筛选不受影响。
  - 建议方案：恢复客户端开发时删除 `mode` 分支并改用日期筛选（`DayFilter` 已无 `mode`），
    同步跨仓基线后跑 `verify:cross-repo`。
  - 验收方式：客户端仓 `#typebar` / mode 调用为 0；跨仓基线对拍通过。

- **响应式真浏览器机检（P2，待人工/工具补）**
  - 现状 / 证据：`jsdom` 没有布局引擎（`scrollWidth === clientWidth === 0`），
    `apps/web/test/responsive-structure.test.ts` 只能机检结构约定（无内联固定栅格、
    表格有 `.ta-tablewrap`、断点只有 900/420）。
  - 影响：真实横向溢出、遮挡、触控尺寸仍需人工在 375 / 390 / 768 / 1024 / 1440 五档复核。
  - 建议方案：逐页在 DevTools 五档检查 `document.scrollingElement.scrollWidth <= clientWidth + 1`，
    重点检查行程/费用表、TeamTab 成员行、Admin 表格、记录面板与底部 Tab Bar。
  - 验收方式：五档逐页无横向溢出、弹窗/抽屉可关闭可提交、底部导航不遮正文末行。

---

## 已评估「不做 / 保持现状」

- **模板采纳粒度：保持整份采纳（P3，不排期）**
  - 现状 / 证据：`apps/web/src/components/DraftReview.tsx` 头注释「口径 · 整份采纳」、
    `apps/web/src/api/drafts.ts` 注释「采纳粒度 = 整份（不做逐天采纳）」、
    `apps/server/src/modules/drafts/service.ts` 的 `DraftImpact` / `adoptDraft` 注释。
    影响摘要已**按天分组**展示，只是采纳动作以整份草稿为语义单元。
  - 评估：AI 改稿以整份为语义单元；逐天采纳需要「部分落版本 / 合并 / 冲突」新语义，
    收益低、复杂度高。保持整份采纳；若未来重开，影响摘要的按天分组可直接复用。
  - 验收（若未来重开）：只采纳勾选天 → 新版本仅包含这些天的新内容，其余天保持原版本。

- **无 `crs` 标记的坐标自动识别：不做**
  - 现状 / 证据：`packages/shared/src/geo/crs.ts` 明确「不按坐标范围猜测」；
    `apps/server/src/modules/drafts/service.ts` / `itinerary/service.ts` 只在显式 WGS-84
    标记（含大小写 / 连接符变体）时转换。
  - 评估：境内 WGS-84 与 GCJ-02 仅差数百米，按范围猜会误判正常 GCJ-02 坐标；
    误判比不转更糟。
  - 缓解（已完成）：Web 提示词 `apps/web/src/lib/promptTemplate.ts` 要求每地点声明 `crs`；
    Web 端 `lib/importMerge.ts` 与本次服务端入口都会对显式 `wgs84` 执行一次转换。

- **高德服务端代理模式（`AMAP_KEY` / `AMAP_SECURITY_CODE` / `AMAP_PROXY_ENABLED`）：暂不做（P3）**
  - 现状 / 证据：`.env.example` 标注「预留，尚未实现」；
    `apps/web/src/lib/mapAdapter.ts` 注释「走代理服务器……由服务端追加，不暴露（未实现）」。
  - 评估：当前构建期已强制高德 / 腾讯二选一（`VITE_AMAP_KEY` +
    `VITE_AMAP_SECURITY_CODE`，或 `VITE_TMAP_KEY` 直连），真实底图默认可用；服务端代理实现成本高，
    且高德代理模式**仍需**前端 script 带 key（只能藏 jscode）。收益不足。
  - 建议：保持现状；若未来要做，新增服务端转发路由 + 限流 + 仅放行高德域名白名单，
    前端只在构建期配置 `serviceHost`，仍保留示意图降级。

---

## 待开发（带分析）

- **触屏拖拽调整地点顺序（P2，建议做）**
  - 现状 / 证据：`apps/web/src/lib/inlineEdit.ts` 目前只绑定鼠标 HTML5 drag
    （`draggable` + `dragstart` / `dragover` / `drop` / `dragend`），没有 `touch*` /
    `pointer*` 监听；`ItineraryTab.tsx` 的 drop 回调调用共享包
    `movePlace` / `movePlaceToDay`（`packages/shared/src/edit/places.ts`）。
  - 评估：平板 / 触屏 Web（含手机浏览器）无法拖动地点；共享包已提供
    `movePlace` / `movePlaceToDay`，改动集中在交互层。
  - 建议方案：
    1. 在 `inlineEdit.ts` 用 Pointer Events 实现长按（~300ms）进入拖拽，
       保留既有 HTML5 drag 作为桌面鼠标路径；统一收口到同一个 drop 处理函数；
    2. 拖拽期间抑制点选 / 就地编辑的 30 秒合并窗口抢事件（复用现有 `suppressClick`
       与 `dragSource` 状态，避免一次拖动误触发选中或提交）；
    3. 不新增跨天移动算法 —— 继续调用共享包 `movePlace` / `movePlaceToDay`。
  - 验收：触屏模拟（CDP / 真机）长按地点 chip 可同天重排与跨天移动；
    拖动结束后不误弹地点详情、不触发就地编辑；桌面鼠标拖拽行为不变；
    `inline-edit-*` 与 `trip-spot-linkage` 相关测试保持绿。

- **同步游标：同毫秒多行的复合游标 `(updated_at, id)`（P2，建议做）**
  - 现状 / 证据：`apps/server/src/modules/sync/service.ts` 的 `pull` 注释明确
    「`WHERE updated_at > ?` 是严格大于，同一毫秒内多条变更时，与游标同毫秒的其余行会被跳过…
    彻底解决需要复合游标（`updated_at + id`），当前尚未实现」。
  - 评估：属于**正确性边界**（可能静默漏行），虽然写入串行化且毫秒级并列概率低；
    客户端同步依赖游标续拉，漏行后很难察觉。成本可控，建议排期。
  - 建议方案：
    1. 响应 `server_cursor` 改为可解析的复合值（如 `updated_at|id` 或 JSON），
       pull 查询改为 `(updated_at > ?) OR (updated_at = ? AND id > ?)`；
    2. 兼容旧游标：只含 ISO 时间时按旧语义处理（或将该时间当作上界从 `id > ''` 开始）；
    3. 先补服务端单测覆盖「同一毫秒多条变更 + 分页截断」场景，再改客户端消费逻辑。
  - 验收：同毫秒多条变更在分页拉取中一条不漏；旧游标仍可续拉不报错。

- **`/s/:token` 分享页预渲染路由限流（P3，可选）**
  - 现状 / 证据：`apps/server/src/app.ts` 中 `/api/public` 挂独立限流
    （`shareRateWindowSec` / `shareRateMax`），而 `createSharePageRouter` 的
    `/s/:token`（`apps/server/src/modules/share/prerender.ts`）未挂限流器。
  - 评估：已知取舍 —— 预渲染首字节面向爬虫 / 微信内置浏览器，过严限流会误伤；
    且页面本身不产生计数（`countView: false`）。风险主要是匿名请求放大数据库读取。
  - 建议：若加，使用比 API 更宽松的独立限流 + 预渲染结果短缓存；
    不要把 `/api/public` 的严格阈值直接套到 `/s/:token`。

---

## 预留未接线能力（待需要时接线）

> 以下导出 / 参数带明确「预留 / 保留」注释，不要因为当前无调用点就删（见 `AGENTS.md` §8）。

| 位置 | 能力 | 说明 |
|---|---|---|
| `apps/server/src/middleware/validate.ts` | `validateQuery` / `validateParams` | 中间件公开能力；当前路由用 `validateBody` 为主，需要时接入 |
| `apps/server/src/db/migrate.ts` | `migrationsDirExists` | 预留：CLI 做迁移目录前置检查 |
| `apps/server/src/lib/logger.ts` | `requestLogFields` | 公共日志字段抽取，供复用 |
| `apps/server/src/lib/crypto.ts` | `clientIp` | 客户端 IP 兜底提取，供复用 |
| `apps/server/src/lib/ids.ts` | `newUuid` | UUID v4（无前缀），供复用 |
| `apps/server/src/modules/admin/service.ts` | `adminMask` | 脱敏工具集中出口（`maskEmail` / `maskPhone` / `hashPassword`） |
| `apps/server/src/modules/share/service.ts` | `issueShareToken` | 保留给未来「重发分享链接」能力 |
| `apps/server/src/modules/expenses/service.ts` | `createExpense` 的 `memberId` 参数 | 预留：后续按调用者身份做更细校验 |
| `apps/server/src/modules/receipts/service.ts` | `saveReceipt` 的 `memberId` 参数 | 预留：同上 |
| `apps/web/src/data/repository.ts` | `adminResetPassword` | A15 客户端绑定，等平台管理页需要时接线 |
| `apps/web/src/hooks/usePermissions.ts` | `useSuperAdmin` | 便捷 hook，供超管页面复用 |
| `apps/web/src/lib/capabilities.ts` | `VIEWER_CAPABILITIES` / `getCapability` | 分享访客（viewer）能力集合与能力定义查询 |
| `apps/web/src/api/client.ts` | `getAuthToken` | 当前 `api/ai.ts` 使用；保持导出 |

---

## 其它已核对、未列入待办的事项

- **MCP 取材范围未绑定提示**：`apps/server/src/modules/ai/routes.ts` 在已启用 MCP 但
  `MCP_PLAN_ID` 未配置时返回「取材范围尚未绑定」提示 —— 是配置引导文案，非未实现缺陷。
- **撤销分享链接不恢复**：`apps/web/src/pages/TeamTab.tsx` 对旧令牌显示「撤销后重新创建即可」，
  属明确的产品取舍（旧令牌无法恢复，避免扩大令牌明文面）。
- **`apps/server/src/modules/members/service.ts` M05**：移除成员未结清余额时需 `?confirm=true`
  二次确认（409 `MEMBER_UNSETTLED_BALANCE`）；审计记录 `plan.member.remove` 带余额摘要与 reason。
