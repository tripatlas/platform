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
| 地图 | 真实浏览器验证在线地图 SDK 加载路径 | P2 |
| 平台内 AI | 真实供应商连通与长响应验证 | P2 |
| 分享页 | `/s/:token` 预渲染路由限流 | P3 |
| 客户端 | 发布共享包后升级客户端依赖并接入语义能力矩阵 | P2 |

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

## 平台内 AI

### 真实供应商连通与长响应验证 · P2

- **现状**：自动化用例用可编程供应商替身覆盖配置、幂等、配额、取消、输出校验与草稿链路；协议适配单测用假传输验证了 OpenAI 兼容 / Anthropic / Gemini 的请求头、请求体与错误映射，但未用真实 Key 访问公网服务。`openai_chat` 固定发送 `max_tokens: 8192`、Gemini 生成请求固定开启 `responseMimeType: application/json`，个别新模型或网关可能有不同参数要求。
- **影响**：真实账号下的鉴权、模型名称、限流、长响应耗时与部分兼容网关的参数差异只能靠实际调用确认。
- **建议方案**：分别用 OpenAI 兼容（含至少一家国内兼容网关）、Anthropic、Gemini 的真实 Key 在部署环境走一遍：个人配置测试 / 生成、平台配置测试 / 生成、错误 Key / 不存在模型 / 429、长行程（多天多地点）输出与取消；记录不兼容的参数差异后再决定是否按协议细分参数。
- **验收**：三条协议各至少一家真实服务完成「测试连接 → 平台内生成 → 草稿评审 → 采纳」；失败场景展示稳定中文错误且不泄漏 Key 与上游正文；结果记入回归清单。
- **关联代码**：`apps/server/src/modules/ai/providers.ts`、`apps/server/src/modules/ai/safeHttp.ts`、`packages/shared/src/ai/index.ts`

## 分享页

### `/s/:token` 预渲染路由限流 · P3

- **现状**：`apps/server/src/app.ts` 对 `/api/public` 挂了独立限流（`shareRateWindowSec` / `shareRateMax`），`createSharePageRouter` 的 `/s/:token`（`apps/server/src/modules/share/prerender.ts`）未挂限流器。
- **影响**：预渲染首字节面向爬虫 / 微信内置浏览器，过严限流会误伤；页面本身不记录访问次数（`countView: false`）。风险主要是匿名请求放大数据库读取。
- **建议方案**：若加，使用比 API 更宽松的独立限流 + 预渲染结果短缓存；不要把 `/api/public` 的严格阈值直接套到 `/s/:token`。
- **验收**：匿名高频访问被限流时正常用户与爬虫首字节仍可达；预渲染缓存命中不增加数据库读取。
- **关联代码**：`apps/server/src/app.ts`、`apps/server/src/modules/share/prerender.ts`

## 客户端

### 发布共享包后升级客户端依赖并接入语义能力矩阵 · P2

- **现状**：共享包已升至 `0.3.0` 并新增 `@tripatlas/shared/permissions` 与 `@tripatlas/shared/sync`；客户端仓当前锁定的 `@tripatlas/shared` 仍为 `0.2.1`，客户端已把能力字符串改为语义名但尚未直接依赖共享包矩阵。
- **影响**：客户端与平台的能力定义存在再次漂移的风险。
- **建议方案**：共享包发布后把客户端依赖升到 `^0.3.0` 并更新 lockfile，移除客户端重复的角色/能力常量，改为从 `@tripatlas/shared/permissions` 读取。
- **验收**：客户端不依赖本地链接即可安装构建，能力矩阵单测直接覆盖共享包导出。
- **关联代码**：`tripatlas-client/package.json`、`tripatlas-client/src/config/connection.ts`、`packages/shared/src/permissions/index.ts`
