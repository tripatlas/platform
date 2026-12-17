# AGENTS.md

> [!IMPORTANT]
> **本仓库已停止开发与维护，不再接受新功能、修复或发布。** 所有后续开发已迁移至单仓库
> [tripatlas/tripatlas](https://github.com/tripatlas/tripatlas)：移动端 → `apps/mobile`，
> Web → `apps/web`，服务端 → `apps/server`，共享包 → `packages/core` / `packages/local-data` / `packages/ui`。
> 本仓库的 CI、镜像发布、共享包发布与依赖更新流程均已停用。
> **编码代理与贡献者请不要在本仓库继续开发或提交改动，请前往新仓库并遵循其 `AGENTS.md`。**

> 以下为迁移前的历史操作约定，仅存档参考；其中命令、CI 与发布流程可能已失效。

给在本仓库改代码的编码代理与贡献者的操作约定。

## 0. 文档分工与代码即文档

| 文档 | 职责 |
|---|---|
| [`README.md`](./README.md) | 产品说明、环境变量、部署、核心口径、接口一览 |
| [`apps/web/README.md`](./apps/web/README.md) / [`packages/shared/README.md`](./packages/shared/README.md) | 包级实现与用法 |
| [`TODO.md`](./TODO.md) | 已停用：原待办全部废弃，文件保留迁移说明 |
| `AGENTS.md` | 贡献与编码约定（本文件） |

- 可核对的文档只有仓库内的代码、类型、测试、注释与上述文档。
- 注释解释**为什么**（约束、顺序、踩过的坑），不解释「是什么」，不写变更历史。
- 行为 / 接口 / 配置变更时同步更新 `README.md`、本文件与 `TODO.md` 的对应条目。
- `README.md` 与包级 README 只描述当前的产品、配置与运维事实；实现布局（schema 表、迁移文件、目录明细）以代码与本文件为准，不复述。合并、搬迁或重构文件后，重读受影响的文档句子，删掉因本次调整才成立的特指，而不是只替换文件名。
- 文档与注释中的路径一律相对仓库根，不引用本机路径或仓库外文档路径。
- 新增能力前先 grep 本仓 `apps/**` 与 `packages/shared`，确认同一能力是否已有实现（见 §8）。

---

## 1. 仓库结构

三个包，**一个真源**：

| 包 | 角色 |
|---|---|
| `packages/shared/` | `@tripatlas/shared` —— 数据契约、金额/分摊/结算、阶段推导、导入解析器、同源渲染器。**唯一实现** |
| `apps/server/` | Express 4 服务端；驱动抽象层（SQLite / Postgres 同源）、迁移、RBAC、审计 |
| `apps/web/` | React + MUI + Tailwind 的 Web 前端（服务端同源托管 `dist/`） |

根 `package.json` 的 workspaces **只覆盖 `packages/*`**：`apps/*` 要在各自目录里
`npm install` 并执行脚本。忘了这点会得到「脚本不存在 / 依赖找不到」这类假故障。

---

## 2. 命令

```bash
# 根目录（共享包）
npm install && npm run build      # 产出 packages/shared/dist
npm test && npm run typecheck

# 服务端
cd apps/server && npm install
npm run typecheck && npm run lint && npm test
npm run build && npm start        # 无 watch 模式：改代码后重新 build + start
npm run migrate                   # 执行迁移

# Web 前端
cd apps/web && npm install
npm run dev && npm test && npm run build
```

**共享包改动后必须重建**：`cd packages/shared && npm run build`。
`npm test` 不会重建 `dist`，前端与脚本会跑在旧产物上（有门禁用 mtime 拦：
`dist` 不得比 `src` 旧）。共享包重建后如遇「脚本算新结果、测试算旧结果」，
清 `apps/web/node_modules/.vite/`（`npm run test:clean`）。

---

## 3. 代码地图

### 服务端（路径相对 `apps/server/`）

| 位置 | 职责 |
|---|---|
| `src/app.ts` | 装配：中间件顺序、路由挂载（`/api/plans` 前缀的成因写在注释里） |
| `src/index.ts` | 启动：选驱动 → 迁移 → 种子超管 → 优雅停机 |
| `src/db/` | 驱动抽象（`driver/types.ts`）、迁移执行器、`migrations/*.sql` |
| `src/modules/<域>/` | `routes` / `service` / `repository` 三层：`auth` `plans` `itinerary` `drafts` `ai` `expenses` `members` `receipts` `share` `sync` `admin` |
| `src/middleware/` | auth、RBAC、限流、校验、错误处理、静态托管 |
| `src/lib/` | 审计、幂等、能力表、加密、缓存、超管守卫 |
| `src/modules/ai/` | 已有取材出口之外，另有配置服务 / 路由（`settingsService.ts` / `settingsRoutes.ts`）、协议适配与出站安全（`providers.ts` / `safeHttp.ts`）、生成任务与进程内执行器（`generationService.ts` / `generationRoutes.ts`）、仓储（`repository.ts`） |

### Web（路径相对 `apps/web/`）

- 行程渲染唯一挂载点：`src/components/TripSurface.tsx`。它调用 `src/lib/tripRender.ts`
  （取 body / 执行共享包生成的运行时脚本）并用 `src/lib/cssScope.ts` 给渲染器 CSS 加作用域；
  页面只编排，不复刻渲染模板。
- 计划详情一级 Tab 为 **行程 / 记账 / 团队**；`/plans/:planId` 与 `/plans/:planId/live`
  都落到 `/itinerary`。
- 行程子 Tab 的节点级「记一笔」由 `src/hooks/useLiveRecord.ts` + `src/components/RecordOverlay.tsx`
  叠加在渲染器 DOM 上（写的是与记账 Tab 同一份 `Expense`，用 `node_key` / `budget_item_id` 关联行程与预算项，
  默认带出节点分类与绑定预算项、切换分类同步预算项；当天视角默认不自动关联预算项；账单 / 节点归集按
  `live.resolveExpenseAttribution()` 有效归属，节点小计只收有效类别匹配节点默认类别的账单；
  面板内可改分类 / 删除已记账单；按钮与小计绝对定位在固定槽位，不挤压卡片正文，
  本地 UI 态键 `tripatlas.live.<planId>`）。「编辑行程」入口挂在吸顶头部日期筛选下方 `#trip-actions`
  宿主槽位（随行程子 Tab 显示/隐藏，滚到晚上节点时就地编辑仍够得着；`TripSurface` 重建 innerHTML 时保留并回插槽位节点，
  完成编辑一次点击生效），「和 AI 改」入口在 `PlanDetailPage` 页头「导入」旁。
  逐笔账单由 `src/lib/expenseActuals.ts` 在宿主侧准备成 `CostActuals`（整数分）后经
  `TripSurface.actuals` 注入渲染器，内嵌进预算明细行（未关联的进「当天其他记账」，日期外的进
  「其他日期记账」）；导出 / 分享不注入，产物里不出现实际账单内容。
- 数据访问统一经 `src/data/repository.ts` 一个门面（服务端数据库直读，经 `src/api/*`
  做 wire ↔ DTO 映射）：页面不得绕开仓储直接调 `api/*`，也不得在组件里另写业务算法；
  读走 REST、写 `await` 且失败冒泡，**没有本地库、没有离线队列、没有本地模式**。
- 平台内 AI：`/account`（`AccountPage`）配个人服务与连通测试，`AdminPage` 的「AI 配置」Tab 配平台全局，
  `/templates`（`TemplatePage`）默认「平台内生成」、另一页签保留外部 HTML 模板包（提示词 / 模板 / 导回行程）；生成面板是
  `PlatformAiGeneratePanel`，个人 / 平台字段共用 `AiConfigFields`，任务成功后进入既有草稿评审页。
- 响应式约定：全站断点只有 `900px` / `420px` 两档（375px 硬指标）；页面不写内联固定
  `gridTemplateColumns`，表格统一包 `.ta-tablewrap`；结构机检见
  `test/responsive-structure.test.ts`。
- 地图用户可见文案只有「地图 / 示意图」两档，技术词只留在注释与文档。
- 更细的页面、组件、hook 与测试布局见 `apps/web/README.md`。

---

## 4. 结构性不变量（由工具层强制，不靠自觉）

1. **分享物理隔离**：`src/modules/share/**` 不得 import 记账域 / 成员域仓储，
   也不得 import 具体驱动实现（ESLint `no-restricted-imports` + 依赖图闭包测试）。
   分享 DTO 必须**逐字段挑选**构造，不能 `...spread` 业务对象。
2. **审计只增不改**：除 `src/lib/audit.ts` 外，任何位置不得出现 `UPDATE audit_log` /
   `DELETE FROM audit_log`；服务端不提供删除接口。被拒绝的操作同样要留痕。
3. **仓储无方言分支**：`src/modules/**` 内不得访问 `.driver`、不得 import `sqlite*` / `postgres*`。
   SQL 以同一套 `.sql` 同时跑两种库；确需分叉时用 `NNN_name.<driver>.sql`，且每个驱动最多命中一个文件。
4. **平台角色与计划角色正交**：超管是 `users.platform_role`，不是 `plan_members.role`；
   超管**不自动**获得任何计划的写权限，进入计划一律只读，并受默认禁止项（A21–A23）约束。
5. **契约优先**：导入先读数据区，解析失败才降级；不得「先 iframe 后补解析」。
6. **必填配置缺一即启动失败**：不给内置弱默认值；密钥留空则首次生成并持久化，之后不得静默重建。
7. **AI Key 只写不读**：个人 / 平台 AI Key 用 `SECRET_KEY` 派生密钥 + 作用域 AAD 加密，接口只返回末四位提示，
   审计、日志、错误响应不得出现明文或密文；`SECRET_KEY` 变化后旧密文不可解密，必须提示重新填写，不得静默清空。
8. **AI 出站只去公网 HTTPS**：解析后的全部地址必须公网，连接钉住已校验地址、不跟随重定向；用户 / 管理员填的 Base URL
   一律走 `safeHttp`，不得绕过它直接 `fetch`。模型只输出 `TripData` 数据，校验后只创建草稿；
   提示词不得包含账单、结算、成员身份，个人与平台来源不得静默回退。

---

## 5. 渲染器：源码即产物（构建期生成运行时脚本）

`<script id="trip-renderer">` 的内容由 `packages/shared/scripts/gen-runtime-script.mjs`
在**构建期**用 esbuild 把 `src/renderer/runtimeProgram.ts` 打成**未压缩 ESM**，执行一次
`buildRuntimeScriptFromSource()`，把结果固化成字符串常量 `src/renderer/runtimeScript.generated.ts`。

约束：

- **勿手改生成物**：`npm run build` 会先跑生成脚本；`npm run check:runtime`
  （`--check`）是过期门禁（生成物与源码不一致即退出码 1）。改运行时行为改
  `runtimeProgram.ts`（及其引用的引擎函数），不要改 `runtimeScript.generated.ts`。
- 改 `runtimeProgram.ts` 或它打包进来的金额 / 分摊 / 渲染函数会改变
  `<script id="trip-renderer">` 的字节与骨架 Manifest 的 `runtime_hash`
  → **基线快照与固定常量必须重新生成**（这是预期行为，不是回归）。
- 运行时包内**不得引用**未被打包进去的私有 helper，否则浏览器端会 `ReferenceError`。
  金额护栏统一走 `assertIntegerAmount`（运行时包已包含）。
- 渲染器里存在一些**签名统一但参数未使用**的导出（如 `render*(ctx, data)` 中的 `ctx`）：
  它们是被运行时脚本按固定位置调用的契约，不要为了「消 unused」去改签名。
- 运行时以宿主根元素为界：`window.__tripRendererBoot(root, {state, actuals})`，
  同页多实例互不干扰；`actuals` 只由 Web 登录态宿主经 `TripSurface.actuals` 注入，
  导出 / 分享不注入。
- 基线只能由脚本产出，**不要手改快照**：
  - 共享包参考值：`node packages/shared/scripts/render-baseline.mjs`（打印 sha256 / 字节数）；
  - Web 端：`cd apps/web && npx vite-node scripts/generate-render-baseline.ts`；
  - 重新生成后同步固定常量：`apps/web/test/render-baseline.test.ts` 的
    `BASELINE_SHA256` / `BASELINE_BYTES`、`packages/shared/test/renderer/baseline-byte-identity.test.ts`
    的 `BASELINE_SHA256` / `BASELINE_BYTES`。
    `apps/web/test/qa-independent-verification.test.tsx` 读取 Web 端常量文件，无需另改。

---

## 6. 数值与口径

- 金额一律**整数**：账单域用「分」，预算域用「元」，禁止浮点金额。
- 乘除法都要过安全整数护栏：入参合法不代表中间结果合法（`×100`、`total × ratio`）。
- 均分余数按成员固定顺序依次 +1 分，保证 Σ 份额 === 总额且可复现。
- 团队人均与分摊口径人均**两个值都要算**；预算估算与实际支出**绝不合并**。
- 坐标全链路 **GCJ-02**：入口只对显式 `crs: 'wgs84'`（含大小写 / 连接符变体）的坐标纠偏一次；
  `unknown` 与缺省原样保留并统一输出 `gcj02`，不按坐标范围猜测。
- 预算 vs 实付、阶段归属（跨阶段日归前一阶段）、8 项受保护色值等口径以根 README
  「核心口径」一节为唯一可核对来源；代码里不要另立标准。

---

## 7. 注释与文档规范

注释与文档解释**为什么**、描述**当前**事实，不解释「是什么」。

- 不要写复述代码的行内注释（紧贴调用点复述函数名那种）。
- 不留过时描述、变更历史或兼容说明（「原…」「改为…」「旧版…」「兼容旧数据…」）；
  原因写成当前约束。不为说明当前布局而保留某次改动的痕迹（例如「X 是完整 schema（包含上次新增的三张表）」）；受影响对象已合并或搬迁时，删掉特指或改写成整体事实。
- 保留真正有价值的注释：幂等与顺序、并发与事务边界、跨账号/跨端一致性、
  为什么不能那样写、以及踩过的坑（这类删掉会重踩）。
- **禁止需求、阶段、验收与接口内部编号**（如 `C01`、`M1`、`R1`、`T2`、`H7`、
  `A18`、`E02`、`Y01`、`P1`，以及 `BUG-01`、`Phase 2` 等）。用读者能直接理解的语义名：
  能力写 `expense:create`，接口写 `POST /api/plans/:planId/expenses`，
  行为写「拒绝非成员参与者」，测试标题直接描述被测行为。真实 wire 字段或枚举值
  （例如能力的语义字符串）按字段名引用，不另造代号。
- 分区标题用普通名词（`// 记账路由`），不带编号；需要导航时写清该段职责。
- 测试标题、`describe` 名称与文档同样遵守以上规则；不要保留指向已删除设计文档的编号引用。
- **内联进产物的函数内部**尽量少写注释：那些字节会进入用户可见的导出 HTML，
  也会进入逐字节对拍（真要写，就想清楚它会跟着产物一起变更）。

---

## 8. 死代码、重复实现与补丁规范

- 删净：无用变量/参数/导入、死分支、只写不读的状态、计算后弃用的结果、
  被取代的旧逻辑、被注释掉的代码块（历史交给 git）。
- **不要动「预留」的代码**：带明确注释说明为未来能力保留的导出或参数
  （例如「预留：后续按计划限定 pull 范围」），即使当前没有调用点也保留。
  判断依据是**有没有说明用途**，而不是「有没有人调用」。
- 删 `packages/shared` 导出前先 grep 本仓 `apps/**` 与 `test/qa`（`test/qa` 不在
  tsconfig 里，只跑 tsc 查不出来），再确认它不是类型契约（类型导出零运行成本，倾向于保留）。
  删导出后跑 `typecheck` + `lint`，清掉失效 import。
- 本仓已标注的预留面（注释里写了用途，不要因为 grep 不到调用点就删）：
  - 服务端：`validateQuery` / `validateParams`（`apps/server/src/middleware/validate.ts`）、
    `migrationsDirExists`（`apps/server/src/db/migrate.ts`）、`requestLogFields`
    （`apps/server/src/lib/logger.ts`）、`clientIp`（`apps/server/src/lib/crypto.ts`）、
    `newUuid`（`apps/server/src/lib/ids.ts`）、`adminMask`
    （`apps/server/src/modules/admin/service.ts`）、`issueShareToken`
    （`apps/server/src/modules/share/service.ts`）、`createExpense` / `saveReceipt` 的 `memberId` 参数；
  - Web：`adminResetPassword`（`apps/web/src/data/repository.ts`）、`useSuperAdmin`
    （`apps/web/src/hooks/usePermissions.ts`）、`VIEWER_CAPABILITIES` / `getCapability`
    （`apps/web/src/lib/capabilities.ts`）、`getAuthToken`（`apps/web/src/api/client.ts`）。
- **同一能力只允许一处实现**：新增前先 grep 本仓 `apps/**` 与 `packages/shared`，
  确认是否已有唯一实现。多宿主各自落地时必须把规则收敛到共享包，宿主只做薄适配。
  已存在的重复（如段筛选规则、静态示意图、聚焦逻辑）按此原则逐步收敛，不要在新改动里再加第 N 套。
- **禁止补丁套补丁**：先定位根因再改代码。上一轮已有同类补丁时，先评估合并或替换，
  不得在症状处再叠开关 / 特判 / 复制代码。问题反复出现时先查 `git log`，确认上一轮到底改了什么。
- **测试要验证真实行为**：不得只断言「元素存在 / 函数被调用」；不得先构造好 DOM 再单独执行脚本，
  绕开真实加载时序来让测试变绿。测试绿 ≠ 功能可用，交付前要在真实时序下复核一遍。

---

## 9. 常见陷阱

- **迁移**：schema 以单个 `001_init.sql` 为真源；Postgres 专属对象放同前缀的
  `.pg.sql` 增量文件（无同基名通用文件时只在该驱动执行）；表结构变化直接更新
  `001_init.sql`（项目尚未对外发布），不要保留按阶段拆分的 `ALTER TABLE` 历史迁移。
  迁移失败必须让进程启动失败，不得半迁移运行；构建脚本负责把 `.sql` 复制到 `dist`。
- **静态托管**：`serveWeb` 必须挂在全部 `/api/*` 与探针之后、`notFound()` 之前；
  `/s/:token` 预渲染路由必须挂在 `serveWeb` 之前，否则 SPA 兜底会先返回空壳 `index.html`。
  API 的 404 必须仍是 JSON，带扩展名的资源缺失必须 404 而不是兜成 HTML。
- **幂等键**：同步通道的 `client_mutation_id` 要区分「自己的键」与「别人的键」，
  只看「键是否存在」会让撞键方的账静默丢失。
- **乐观锁**：`revision = revision + 1` 写在 SET 子句里，写进 WHERE 会恒不成立。
- **Web 没有本地模式**：Web 端数据访问直接读写服务端数据库（`src/data/repository.ts`），
  不设本地库、离线队列或降级数据；离线库只属于移动端（原客户端仓，现迁移至新仓库 `apps/mobile`）。
- **渲染器**：改 `runtimeProgram.ts` 或它打包的函数必须按 §5 重新生成产物与基线；
  运行时以宿主根元素为界，多实例互不干扰。
- **地图凭证**：构建期高德 / 腾讯二选一（`VITE_AMAP_KEY` + `VITE_AMAP_SECURITY_CODE`，
  或 `VITE_TMAP_KEY`），缺失或同时配置都会让 `vite.config.ts` 直接失败；运行期 SDK
  加载失败 / 5 秒超时 / 初始化异常降级为示意图，用户可见文案只有「地图 / 示意图」。
- **超管**：最后一个超管不可被回收；授予/回收都要理由 + 二次确认 + 审计。
- **平台内 AI**：生成任务执行器在进程内跑，状态写库（重启时运行中任务标记失败、排队任务继续）；新增协议只改
  `modules/ai/providers.ts`，输出校验与提示词只改 `packages/shared/src/ai/`，不要在前端或草稿域另写一份。
  改了共享包后必须重建 `dist`，否则服务端会吃旧产物。

---

## 10. 提交前清单

1. `packages/shared`：`npm run build`、`npm test`。
2. `apps/server`：`typecheck` + `lint` + `test`。
3. `apps/web`：`typecheck` + `test`（数据层用内存假服务端 `test/support/fakeServer.ts`，
   不引真实后端；动了渲染或共享包则确认基线未漂移）。
4. 结构性禁令未被绕过（分享隔离 / 审计只增 / 无方言分支）。
5. 本次没有留下变更历史（注释或文档叙述）、复述型注释、死代码、重复实现或补丁套补丁；行为 / 接口 / 配置变更
   已同步 `README.md` / `AGENTS.md` / `TODO.md`。
6. 提交信息用中文，只写**改了什么、为什么**；类型前缀、代码标识符和专有名词可保留英文。**不要**写
   `Co-Authored-By` 之类署名 trailer（包括 AI / 编码工具的署名）。作者身份由 `git config` 决定，
   不在消息里重复声明。
