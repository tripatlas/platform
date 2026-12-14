# AGENTS.md — 平台仓（tripatlas-platform）

给在本仓库改代码的编码代理与贡献者的操作约定。
产品说明、环境变量清单、部署、接口一览见 [README.md](./README.md)；
Web 前端的实现细节见 `apps/web/README.md`，共享包见 `packages/shared/README.md`。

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
`npm test` 不会重建 `dist`，前端与脚本会静默跑在旧产物上（有门禁用 mtime 拦：
`dist` 不得比 `src` 旧）。vitest 会缓存工作区依赖的转换结果，共享包重建后如遇
「脚本算新结果、测试算旧结果」，清 `apps/web/node_modules/.vite/`（`npm run test:clean`）。

---

## 3. 代码地图（服务端，路径相对 `apps/server/`）

| 位置 | 职责 |
|---|---|
| `src/app.ts` | 装配：中间件顺序、路由挂载（`/api/plans` 前缀的成因写在注释里） |
| `src/index.ts` | 启动：选驱动 → 迁移 → 种子超管 → 优雅停机 |
| `src/db/` | 驱动抽象（`driver/types.ts`）、迁移执行器、`migrations/*.sql` |
| `src/modules/<域>/` | `routes` / `service` / `repository` 三层：`auth` `plans` `itinerary` `expenses` `members` `receipts` `share` `sync` `admin` |
| `src/middleware/` | auth、RBAC、限流、校验、错误处理、静态托管 |
| `src/lib/` | 审计、幂等、能力表、加密、缓存、超管守卫 |

Web 前端：`src/components/TripSurface.tsx` 是行程渲染的**唯一挂载点**，
`src/lib/tripRender.ts` 负责取 body / 执行共享包生成的运行时脚本，
`src/lib/cssScope.ts` 给渲染器 CSS 加作用域。页面只编排，不复刻渲染模板。

---

## 4. 结构性不变量（由工具层强制，不靠自觉）

1. **分享物理隔离**：`src/modules/share/**` 不得 import 记账域 / 成员域仓储，
   也不得 import 具体驱动实现（ESLint `no-restricted-imports` + 依赖图闭包测试）。
   分享 DTO 必须**逐字段挑选**构造，不能 `...spread` 业务对象。
2. **审计只增不改**：除 `src/lib/audit.ts` 外，任何位置不得出现 `UPDATE audit_log` /
   `DELETE FROM audit_log`；服务端也不提供删除接口。被拒绝的操作同样要留痕。
3. **仓储无方言分支**：`src/modules/**` 内不得访问 `.driver`、不得 import `sqlite*` / `postgres*`。
   SQL 以同一套 `.sql` 同时跑两种库；确需分叉时用 `NNN_name.<driver>.sql`，且每个驱动最多命中一个文件。
4. **平台角色与计划角色正交**：超管是 `users.platform_role`，不是 `plan_members.role`；
   超管**不自动**获得任何计划的写权限，进入计划一律只读，并受默认禁止项（A21–A23）约束。
5. **契约优先**：导入先读数据区，解析失败才降级；不得「先 iframe 后补解析」。
6. **必填配置缺一即启动失败**：不给内置弱默认值；密钥留空则首次生成并持久化，之后不得静默重建。

---

## 5. 渲染器：源码即产物

导出 HTML 里的运行时脚本是用 `Function.prototype.toString()` 把**函数源码本身**
内联进去的（`packages/shared/src/renderer/runtime.ts` 的 `INLINE_RENDERERS` / `INLINE_ENGINE` 名单）。

后果：

- 改这些函数的**函数体、参数、内部注释、格式**，都会改变导出 HTML 的字节；
- 基线快照（`apps/web/src/test/__snapshots__/trip-render-reference.html`，客户端仓有同名同路径的一份）
  与指纹门禁、跨仓对拍会立刻失败 —— 这不是噪声，是设计；
- 内联函数里**不得引用**未列入内联名单的私有 helper，否则浏览器端 `ReferenceError`。
  金额护栏统一走 `assertIntegerAmount`（已在名单里）。
- 渲染器里存在一些**签名统一但参数未使用**的导出（如 `render*(ctx, data)` 中的 `ctx`）：
  它们是被内联脚本按固定位置调用的契约，不要为了「消 unused」去改签名。
- 基线只能由脚本产出：Web 端 `npx vite-node scripts/generate-render-baseline.ts`，
  客户端仓用 `node scripts/verify-shared-render.mjs --write`。**不要手改快照**。

---

## 6. 数值与口径

- 金额一律**整数**：账单域用「分」，预算域用「元」，禁止浮点金额。
- 乘除法都要过安全整数护栏：入参合法不代表中间结果合法（`×100`、`total × ratio`）。
- 均分余数按成员固定顺序依次 +1 分，保证 Σ 份额 === 总额且可复现。
- 团队人均与分摊口径人均**两个值都要算**；预算估算与实际支出**绝不合并**。
- 预算 vs 实付、阶段归属（跨阶段日归前一阶段）、8 项受保护色值等口径以根 README
  「核心口径」一节为唯一可核对来源；代码里不要另立标准。

---

## 7. 注释规范

注释解释**为什么**，不解释**是什么**。

- 不要写复述代码的行内注释（紧贴调用点复述函数名那种）。
- 不要留过时描述：改了行为就同步改注释；行为已不存在就删注释。
  典型：注释承诺「N 秒内可撤销」「已记入某台账」，而对应能力/文档并不存在。
- 保留真正有价值的注释：幂等与顺序、并发与事务边界、跨账号/跨端一致性、
  为什么不能那样写、以及踩过的坑（这类删掉会重踩）。
- 路由编号标签（`// E02 新建账单`）、分区标题属于导航，可保留。
- **内联进产物的函数内部**尽量少写注释：那些字节会进入用户可见的导出 HTML，
  也会进入逐字节对拍（真要写，就想清楚它会跟着产物一起变更）。

---

## 8. 死代码、重复实现与补丁规范

- 删净：无用变量/参数/导入、死分支、只写不读的状态、计算后弃用的结果、
  被新实现取代的旧逻辑、被注释掉的代码块（历史交给 git）。
- **不要动「预留」的代码**：带明确注释说明为未来能力保留的导出或参数
  （例如「预留：后续按计划限定 pull 范围」），即使当前没有调用点也保留。
  判断依据是**有没有说明用途**，而不是「有没有人调用」。
- `packages/shared` 的导出面按「两仓 + `shared/test` 都无引用」清理过一次。再删前：
  grep **客户端仓、本仓 apps、本仓 test/qa**（`test/qa` 不在 tsconfig 里，
  只跑 tsc 查不出来），再确认它不是类型契约（类型导出零运行成本，倾向于保留）。
- 删导出后跑一遍 `typecheck` + `lint`，把随之失效的 import 一起清掉。
- 本仓已标注的预留面（注释里写了用途，不要因为 grep 不到调用点就删）：
  - 服务端：`validateQuery` / `validateParams`（`middleware/validate.ts`）、
    `migrationsDirExists`、`requestLogFields`、`clientIp`、`newUuid`、`addDaysIso`、
    `adminMask`、`issueShareToken`，以及 `createExpense` / `saveReceipt` 的 `memberId` 参数；
  - Web：`isRemoteAvailable`、`restoreMember`、`restoreShareLink`（撤销移除的落点）、
    `adminResetPassword`（A15 客户端绑定）、`useSuperAdmin`、`VIEWER_CAPABILITIES`、
    `getCapability`、`getAuthToken`；
  - `useSyncEngine(planId)` 的参数为 pull 范围预留。
- **同一能力只允许一处实现**：新增前先 grep 三处——本仓 `apps/**`、`packages/shared`、另一宿主（Web / 客户端）。
  多宿主各自落地时必须把规则收敛到共享包，宿主只做薄适配；不允许「各写一套也能跑」。
  已存在的重复（如段筛选规则、静态示意图、聚焦逻辑）按此原则逐步收敛，不要在新改动里再加第 N 套。
- **禁止补丁套补丁**：先定位根因再改代码。上一轮已有同类补丁时，先评估合并或替换，
  不得在症状处再叠开关 / 特判 / 复制代码。问题反复出现时先查 `git log`，确认上一轮到底改了什么。
- **测试要验证真实行为**：不得只断言「元素存在 / 函数被调用」；不得先构造好 DOM 再单独执行脚本，
  绕开真实加载时序来让测试变绿。测试绿 ≠ 功能可用，交付前要在真实时序下复核一遍。

---

## 9. 常见陷阱

- **迁移**：`ALTER TABLE ... ADD COLUMN` 在 SQLite 上不支持 `IF NOT EXISTS`，
  靠迁移版本表保证只执行一次；迁移失败必须让进程启动失败，不得半迁移运行。
- **静态托管**：`serveWeb` 必须挂在全部 `/api/*` 与探针之后、`notFound()` 之前；
  API 的 404 必须仍是 JSON，带扩展名的资源缺失必须 404 而不是兜成 HTML。
- **幂等键**：同步通道的 `client_mutation_id` 要区分「自己的键」与「别人的键」，
  只看「键是否存在」会让撞键方的账静默丢失。
- **乐观锁**：`revision = revision + 1` 写在 SET 子句里，写进 WHERE 会恒不成立。
- **本地模式不预置数据**：Web 端未探测到后端时降级为本地模式，空库起步，
  不要为了「看着有内容」塞演示数据。
- **超管**：最后一个超管不可被回收；授予/回收都要理由 + 二次确认 + 审计。

---

## 10. 提交前清单

1. `packages/shared`：`npm run build`、`npm test`。
2. `apps/server`：`typecheck` + `lint` + `test`。
3. `apps/web`：`typecheck` + `test`（动了渲染或共享包则确认基线未漂移）。
4. 结构性禁令未被绕过（分享隔离 / 审计只增 / 无方言分支）。
5. 本次是否顺手留下了复述型注释、过时描述或死代码（对照 §7 / §8 自查）。
6. 本次是否引入重复实现或补丁套补丁？新增测试是否只断言「元素存在」而未验证真实行为？
7. 提交信息只写**改了什么、为什么**；**不要**加 `Co-Authored-By` 之类署名 trailer
   （包括 AI / 编码工具的署名）。作者身份由 `git config` 决定，不在消息里重复声明。
