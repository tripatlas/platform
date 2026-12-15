# TODO

> 本仓唯一待办入口，只记录未完成事项；功能与用法见 [README.md](./README.md)，贡献与编码约定见 [AGENTS.md](./AGENTS.md)。
> 每条写清：优先级 · 现状与证据 · 影响 · 建议方案 · 验收；代码路径作为条目末尾的附加属性。
> 新待办挂到对应功能下；完成或决定不做时直接删除该条。

## 优先级

| 级别 | 含义 |
|---|---|
| **P0** | 线上事故 / 数据错误，立即处理 |
| **P1** | 影响主流程可用性，当前迭代内处理 |
| **P2** | 明确收益或正确性边界，排期处理 |
| **P3** | 可选优化 / 低概率边界 / 待需求出现再做 |

## 待办总览

| 功能 | 待办 | 优先级 |
|---|---|---|
| 行程就地编辑 | 触屏拖拽调整地点顺序 | P2 |
| 行程同步 | 复合游标 `(updated_at, id)` | P2 |
| 响应式与视觉门禁 | 真浏览器五档复核与像素级视觉门禁 | P2 |
| 地图 | 真实浏览器验证在线地图 SDK 加载路径 | P2 |
| 记账与票据 | 票据上传界面 | P2 |
| 成员与团队 | 成员邀请接受页 | P2 |
| 平台内 AI | 真实供应商连通与长响应验证 | P2 |
| 平台治理 | 超管侧「平台计划只读详情」界面 | P3 |
| 分享页 | `/s/:token` 预渲染路由限流 | P3 |

---

## 行程就地编辑

### 触屏拖拽调整地点顺序 · P2

- **现状**：`apps/web/src/lib/inlineEdit.ts` 只绑定鼠标 HTML5 drag（`draggable` + `dragstart` / `dragover` / `drop` / `dragend`），没有 `touch*` / `pointer*` 监听。`apps/web/src/pages/ItineraryTab.tsx` 的 drop 回调调用共享包 `movePlace` / `movePlaceToDay`。
- **影响**：平板 / 触屏 Web（含手机浏览器）无法拖动地点。
- **建议方案**：
  1. 在 `inlineEdit.ts` 用 Pointer Events 实现长按（~300ms）进入拖拽，保留 HTML5 drag 作为桌面鼠标路径；两条路径收口到同一个 drop 处理函数；
  2. 拖拽期间抑制点选与就地编辑 30 秒合并窗口抢事件（复用 `suppressClick` 与 `dragSource` 状态）；
  3. 继续调用共享包 `movePlace` / `movePlaceToDay`，不新增跨天移动算法。
- **验收**：触屏模拟（CDP / 真机）长按地点 chip 可同天重排与跨天移动；拖动结束后不误弹地点详情、不触发就地编辑；桌面鼠标拖拽行为不变；`inline-edit-*` 与 `trip-spot-linkage` 相关测试保持绿。
- **关联代码**：`apps/web/src/lib/inlineEdit.ts`、`apps/web/src/pages/ItineraryTab.tsx`、`packages/shared/src/edit/places.ts`

## 行程同步

### 复合游标 `(updated_at, id)` · P2

- **现状**：`apps/server/src/modules/sync/service.ts` 的 `pull` 按 `updated_at > ?` 拉取并把时间戳作为 `server_cursor`；同一毫秒内多条变更时，与游标同毫秒的其余行会被跳过。写入已串行化且毫秒级并列概率低，但属正确性边界。
- **影响**：可能静默漏行；客户端同步依赖游标续拉，漏行后很难察觉。
- **建议方案**：
  1. 响应 `server_cursor` 改为可解析的复合值（如 `updated_at|id` 或 JSON），pull 查询改为 `(updated_at > ?) OR (updated_at = ? AND id > ?)`；
  2. 已签发、仅含 ISO 时间的游标仍可续拉；
  3. 先补服务端单测覆盖「同一毫秒多条变更 + 分页截断」场景，再改客户端消费逻辑。
- **验收**：同毫秒多条变更在分页拉取中一条不漏；仅含时间的既有游标仍可续拉不报错。
- **关联代码**：`apps/server/src/modules/sync/service.ts`、`apps/server/src/modules/sync/repository.ts`

## 响应式与视觉门禁

### 真浏览器五档复核与像素级视觉门禁 · P2

- **现状**：`jsdom` 没有布局引擎（`scrollWidth === clientWidth === 0`），`apps/web/test/responsive-structure.test.ts` 只机检结构约定（无内联固定栅格、表格有 `.ta-tablewrap`、断点只有 900/420）。真实横向溢出、遮挡、触控尺寸与像素级截图/溢出比对尚未进入自动化门禁。
- **影响**：375 / 390 / 768 / 1024 / 1440 五档下的真实排版问题只能靠人工发现，回归依赖自觉。
- **建议方案**：逐页在 DevTools 五档检查 `document.scrollingElement.scrollWidth <= clientWidth + 1`，重点检查行程/费用表、TeamTab 成员行、Admin 表格、记录面板与底部 Tab Bar；评估引入真浏览器截图/溢出比对门禁（新增依赖需单独评审）。
- **验收**：五档逐页无横向溢出、弹窗/抽屉可关闭可提交、底部导航不遮正文末行；有可重复执行的机检或复核清单。
- **关联代码**：`apps/web/test/responsive-structure.test.ts`、`apps/web/src/styles/global.css`

## 地图

### 真实浏览器验证在线地图 SDK 加载路径 · P2

- **现状**：单元测试只覆盖降级路径与脚本 URL（`apps/web/test/map-fallback.test.tsx`、`map-tencent.test.ts`、`map-credentials.test.ts`）；高德 / 腾讯 SDK 的真实加载、初始化与交互未在 jsdom 中验证。
- **影响**：配好凭证后的真实底图渲染、点位/线路/弹窗交互只能靠人工确认，SDK 行为变化可能漏检。
- **建议方案**：分别用高德（`VITE_AMAP_KEY` + `VITE_AMAP_SECURITY_CODE`）与腾讯（`VITE_TMAP_KEY`）凭证在真实浏览器中走一遍：底图加载、点/线绘制、看板点击、日期/费用筛选联动、失败重试与示意图降级。
- **验收**：两套凭证在真实浏览器中均可出图并完成交互；失败场景（无效 key / 超时 / 断网）均落到示意图且可重试；结果记入回归清单。
- **关联代码**：`apps/web/src/lib/mapAdapter.ts`、`apps/web/src/lib/mapCredentials.ts`、`apps/web/src/components/MapView.tsx`、`apps/web/src/components/SketchMap.tsx`、`apps/web/test/map-fallback.test.tsx`、`apps/web/test/map-tencent.test.ts`、`apps/web/test/map-credentials.test.ts`

## 记账与票据

### 票据上传界面 · P2

- **现状**：接口封装 `uploadReceipt` / `receiptUrl`（`apps/web/src/api/expenses.ts`）与服务端 `POST /api/plans/:planId/receipts`、`GET /api/receipts/:receiptId` 已就绪；Web 端没有票据上传、查看或与账单关联的界面入口。
- **影响**：用户无法在 Web 端上传/查看票据，后端票据能力闲置。
- **建议方案**：在记账 Tab 的账单表单/明细中接入票据上传（multipart，≤5MB、最多 3 张/笔）与查看，权限沿用 C05 与服务端校验规则。
- **验收**：有 C05 的用户可为账单上传并查看票据，无权用户无入口且服务端拒绝；上传失败有明确提示；分享页与取材出口不出现票据 URL/字段。
- **关联代码**：`apps/web/src/api/expenses.ts`、`apps/web/src/pages/ExpenseTab.tsx`、`apps/web/src/components/ExpenseForm.tsx`、`apps/server/src/modules/receipts/routes.ts`

## 成员与团队

### 成员邀请接受页 · P2

- **现状**：`apps/web/src/api/members.ts` 已有 `acceptInvitation(token)`，服务端已有 `POST /api/invitations/:token/accept`（M03）；`apps/web/src/router.tsx` 没有邀请接受页面，登录用户打开邀请链接无法在界面内完成加入。
- **影响**：邀请链接只能在团队页生成/复制，受邀成员无法在浏览器中打开链接加入，只能直接调接口。
- **建议方案**：新增邀请接受路由/页面，登录后展示计划信息与角色并确认加入；未登录先引导登录再回到该链接；处理过期、次数用尽、重复加入等错误提示。
- **验收**：参与者通过邀请链接打开并确认后成为计划成员，可看行程、记自己的账；未登录用户登录后能回到邀请流程；失效/超限邀请给出明确提示。
- **关联代码**：`apps/web/src/router.tsx`、`apps/web/src/api/members.ts`、`apps/web/src/pages/TeamTab.tsx`、`apps/server/src/modules/members/routes.ts`

## 平台内 AI

### 真实供应商连通与长响应验证 · P2

- **现状**：自动化用例用可编程供应商替身覆盖配置、幂等、配额、取消、输出校验与草稿链路；协议适配单测用假传输验证了 OpenAI 兼容 / Anthropic / Gemini 的请求头、请求体与错误映射，但未用真实 Key 访问公网服务。`openai_chat` 固定发送 `max_tokens: 8192`、Gemini 生成请求固定开启 `responseMimeType: application/json`，个别新模型或网关可能有不同参数要求。
- **影响**：真实账号下的鉴权、模型名称、限流、长响应耗时与部分兼容网关的参数差异只能靠实际调用确认。
- **建议方案**：分别用 OpenAI 兼容（含至少一家国内兼容网关）、Anthropic、Gemini 的真实 Key 在部署环境走一遍：个人配置测试 / 生成、平台配置测试 / 生成、错误 Key / 不存在模型 / 429、长行程（多天多地点）输出与取消；记录不兼容的参数差异后再决定是否按协议细分参数。
- **验收**：三条协议各至少一家真实服务完成「测试连接 → 平台内生成 → 草稿评审 → 采纳」；失败场景展示稳定中文错误且不泄漏 Key 与上游正文；结果记入回归清单。
- **关联代码**：`apps/server/src/modules/ai/providers.ts`、`apps/server/src/modules/ai/safeHttp.ts`、`packages/shared/src/ai/index.ts`

## 平台治理

### 超管侧「平台计划只读详情」界面 · P3

- **现状**：`apps/web/src/api/admin.ts` 已有 `planDetail(planId)` 与 `AdminPlanDetail` 类型，服务端已有 `GET /api/admin/plans/:planId`（A18）；`apps/web/src/pages/AdminPage.tsx` 只有全平台计划列表，没有进入只读详情的界面。
- **影响**：超管只能看列表摘要，无法在平台管理页查看单计划只读详情。
- **建议方案**：在 AdminPage 计划列表增加「只读详情」入口，展示 `AdminPlanDetail` 字段；页面保持只读（不提供编辑行程 / 改账单 / 改成员 / 删链接）；所有操作由服务端 RBAC 强制。
- **验收**：超管可从计划列表打开只读详情，内容不含账单明细与成员联系方式；页面无写入入口，直接调写接口被服务端拒绝并留痕（A21–A23）。
- **关联代码**：`apps/web/src/api/admin.ts`、`apps/web/src/pages/AdminPage.tsx`、`apps/server/src/modules/admin/routes.ts`

## 分享页

### `/s/:token` 预渲染路由限流 · P3

- **现状**：`apps/server/src/app.ts` 对 `/api/public` 挂了独立限流（`shareRateWindowSec` / `shareRateMax`），`createSharePageRouter` 的 `/s/:token`（`apps/server/src/modules/share/prerender.ts`）未挂限流器。
- **影响**：预渲染首字节面向爬虫 / 微信内置浏览器，过严限流会误伤；页面本身不记录访问次数（`countView: false`）。风险主要是匿名请求放大数据库读取。
- **建议方案**：若加，使用比 API 更宽松的独立限流 + 预渲染结果短缓存；不要把 `/api/public` 的严格阈值直接套到 `/s/:token`。
- **验收**：匿名高频访问被限流时正常用户与爬虫首字节仍可达；预渲染缓存命中不增加数据库读取。
- **关联代码**：`apps/server/src/app.ts`、`apps/server/src/modules/share/prerender.ts`
