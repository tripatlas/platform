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
| 响应式与视觉门禁 | 真浏览器五档复核与像素级视觉门禁 | P2 |
| 地图 | 腾讯地图真实浏览器验证与双供应商回归 | P2 |
| 平台内 AI | 真实供应商连通与长响应验证 | P2 |
| 平台内 AI | 局部范围改写与按天合并 | P3 |
| MCP | 真实客户端兼容、OAuth 与流式响应验证 | P2 |
| 分享页 | `/s/:token` 预渲染路由限流 | P3 |
| 客户端 | 恢复开发后升级共享包依赖并接入语义能力矩阵 | P2 |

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

## 响应式与视觉门禁

### 真浏览器五档复核与像素级视觉门禁 · P2

- **现状**：已在真浏览器复核 800px 桌面与 390px 手机下的行程节点、记一笔面板、费用概览、地图看板与 AI 抽屉；但 `jsdom` 仍没有布局引擎，`apps/web/test/responsive-structure.test.ts` 只机检结构约定（无内联固定栅格、表格有 `.ta-tablewrap`、断点只有 768/420）。完整的 375 / 390 / 768 / 1024 / 1440 五档全页复核、遮挡/触控尺寸检查与像素级截图/溢出比对尚未进入自动化门禁。
- **影响**：375 / 390 / 768 / 1024 / 1440 五档下的真实排版问题只能靠人工发现，回归依赖自觉。
- **建议方案**：逐页在 DevTools 五档检查 `document.scrollingElement.scrollWidth <= clientWidth + 1`，重点检查行程/费用表、TeamTab 成员行、Admin 表格、记录面板与底部 Tab Bar；评估引入真浏览器截图/溢出比对门禁（新增依赖需单独评审）。
- **验收**：五档逐页无横向溢出、弹窗/抽屉可关闭可提交、底部导航不遮正文末行；有可重复执行的机检或复核清单。
- **关联代码**：`apps/web/test/responsive-structure.test.ts`、`apps/web/src/styles/global.css`

## 地图

### 腾讯地图真实浏览器验证与双供应商回归 · P2

- **现状**：高德已在真实浏览器验证底图加载、路线与落点渲染、看板锚定和关闭后保留视野；单元测试覆盖降级路径、脚本 URL 与适配器投影逻辑（`apps/web/test/map-fallback.test.tsx`、`map-popup-anchor.test.tsx`、`map-tencent.test.ts`、`map-credentials.test.ts`）。腾讯 SDK 的真实加载、初始化与交互尚未在真实浏览器中验证，双供应商的失败重试/筛选联动回归也尚未记入清单。
- **影响**：配好腾讯凭证后的真实底图渲染、点位/线路/交互只能靠人工确认，SDK 行为变化可能漏检。
- **建议方案**：用腾讯（`VITE_TMAP_KEY` 或 `_TMapSecurityConfig`）凭证在真实浏览器中走一遍：底图加载、点/线绘制、看板锚定、日期/费用筛选联动；并复核两套供应商在无效 key / 超时 / 断网下均落到示意图且可重试。
- **验收**：腾讯凭证在真实浏览器中可出图并完成交互；两套供应商的失败场景均落到示意图且可重试；结果记入回归清单。
- **关联代码**：`apps/web/src/lib/mapAdapter.ts`、`apps/web/src/lib/mapCredentials.ts`、`apps/web/src/components/MapView.tsx`、`apps/web/src/components/SketchMap.tsx`、`apps/web/test/map-fallback.test.tsx`、`apps/web/test/map-tencent.test.ts`、`apps/web/test/map-credentials.test.ts`

## 平台内 AI

### 真实供应商连通与长响应验证 · P2

- **现状**：自动化用例用可编程供应商替身覆盖配置、幂等、配额、取消、输出校验与草稿链路；协议适配单测用假传输验证了 OpenAI 兼容 / Anthropic / Gemini 的请求头、请求体与错误映射，但未用真实 Key 访问公网服务。`openai_chat` 固定发送 `max_tokens: 8192`、Gemini 生成请求固定开启 `responseMimeType: application/json`，个别新模型或网关可能有不同参数要求。
- **影响**：真实账号下的鉴权、模型名称、限流、长响应耗时与部分兼容网关的参数差异只能靠实际调用确认。
- **建议方案**：分别用 OpenAI 兼容（含至少一家国内兼容网关）、Anthropic、Gemini 的真实 Key 在部署环境走一遍：个人配置测试 / 生成、平台配置测试 / 生成、错误 Key / 不存在模型 / 429、长行程（多天多地点）输出与取消；记录不兼容的参数差异后再决定是否按协议细分参数。
- **验收**：三条协议各至少一家真实服务完成「测试连接 → 平台内生成 → 草稿评审 → 采纳」；失败场景展示稳定中文错误且不泄漏 Key 与上游正文；结果记入回归清单。
- **关联代码**：`apps/server/src/modules/ai/providers.ts`、`apps/server/src/modules/ai/safeHttp.ts`、`packages/shared/src/ai/index.ts`

### 局部范围改写与按天合并 · P3

- **现状**：平台 AI 改写与外部 AI 导入目前按整份行程生成新版本；「和 AI 改」中某一天 / 交通 / 住宿 / 预算 / 只要样式等局部范围已置灰。
- **影响**：只想调整某一天或某一类内容时，模型需要返回完整行程，较长行程可能超出上下文或输出不稳定。
- **建议方案**：在草稿评审中支持按天差异选择采纳与可回退合并，并为平台 AI 提供按范围裁剪的提示词与输出校验；合并逻辑必须留在服务端草稿域，仍由用户确认后落新版本。
- **验收**：局部改写后未涉及的天与数据保持不变；草稿仍展示完整差异与冲突；整份采纳路径不回归。
- **关联代码**：`apps/server/src/modules/drafts/service.ts`、`apps/server/src/modules/ai/generationService.ts`、`apps/web/src/components/AiDrawer.tsx`

## MCP 接入

### 真实客户端兼容、OAuth 与流式响应验证 · P2

- **现状**：公开 `/api/mcp` 已支持 JSON-RPC 单次 POST、协议版本协商、通知 202 与用户级 Bearer 令牌，支持计划已有行程的修改与空计划从零生成首版草稿，自动化测试使用 HTTP 直接调用覆盖工具与权限；未接 OAuth 授权流程与 SSE 流式响应，也未在真实外部 AI 客户端中逐家验证连接配置复制流程。
- **影响**：只接受 OAuth 或强制流式响应的客户端可能无法直接用静态 Bearer 配置连接；不同客户端对配置 JSON 字段（如 `type: http`）的兼容性存在差异。
- **建议方案**：用常见 MCP 客户端分别验证配置粘贴、初始化、工具列表、读取与提交草稿全链路；根据结果评估增加 OAuth 2.1 授权或 SSE 流式兼容，并完善复制模板的客户端格式选项。
- **验收**：至少两类真实外部客户端可按页面复制内容完成「读取 → 修改 → 提交草稿 → 平台采纳」；无效/吊销令牌与关闭开关的错误提示稳定且不泄漏内部信息。
- **关联代码**：`apps/server/src/modules/ai/mcp.ts`、`apps/server/src/modules/ai/mcpConfig.ts`、`apps/web/src/components/AiDrawer.tsx`、`apps/web/src/lib/aiAccess.ts`

## 分享页

### `/s/:token` 预渲染路由限流 · P3

- **现状**：`apps/server/src/app.ts` 对 `/api/public` 挂了独立限流（`shareRateWindowSec` / `shareRateMax`），`createSharePageRouter` 的 `/s/:token`（`apps/server/src/modules/share/prerender.ts`）未挂限流器。
- **影响**：预渲染首字节面向爬虫 / 微信内置浏览器，过严限流会误伤；页面本身不记录访问次数（`countView: false`）。风险主要是匿名请求放大数据库读取。
- **建议方案**：若加，使用比 API 更宽松的独立限流 + 预渲染结果短缓存；不要把 `/api/public` 的严格阈值直接套到 `/s/:token`。
- **验收**：匿名高频访问被限流时正常用户与爬虫首字节仍可达；预渲染缓存命中不增加数据库读取。
- **关联代码**：`apps/server/src/app.ts`、`apps/server/src/modules/share/prerender.ts`

## 客户端

### 恢复开发后升级共享包依赖并接入语义能力矩阵 · P2

- **现状**：客户端仓已暂停开发并回退到 `@tripatlas/shared 0.2.1`；共享包现已升至 `0.3.0` 并新增 `@tripatlas/shared/permissions` 与 `@tripatlas/shared/sync`，客户端尚未直接依赖共享包能力矩阵。
- **影响**：客户端与平台的能力定义存在再次漂移的风险。
- **建议方案**：共享包发布后把客户端依赖升到 `^0.3.0` 并更新 lockfile，移除客户端重复的角色/能力常量，改为从 `@tripatlas/shared/permissions` 读取。
- **验收**：客户端不依赖本地链接即可安装构建，能力矩阵单测直接覆盖共享包导出。
- **关联代码**：`tripatlas-client/package.json`、`tripatlas-client/src/config/connection.ts`、`packages/shared/src/permissions/index.ts`
