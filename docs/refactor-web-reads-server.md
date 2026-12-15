# Web 端数据层重构：去掉 Dexie 本地优先，改为服务端数据库直读

> 状态：**已实施（2026-12-15）**
> 范围：只有 `platform` 仓（`packages/shared`、`apps/server`、`apps/web`）。**`client` 仓不动**。
> 作者：架构师（Bob）
>
> **实施结果（以代码为准）**
> - 测试：Web 58 文件 / 319 条全绿，Server 17 文件 / 214 条全绿；`packages/shared` 未改动（385）。
> - 删除：`apps/web/src/data/db.ts`、`hooks/useSyncEngine.ts`、`api/sync.ts`；`dexie` / `fake-indexeddb`
>   从 `package.json` 移除；导出 `DataMode/getDataMode/isRemoteAvailable/initDataLayer/CURRENT_USER_ID/
>   setCurrentUserId/writeAuditLog/maskEmail/restoreMember/restoreShareLink/probeApi/buildPublicPlanDto` 已删。
> - 服务端：P01 补 6 字段（`expense_total_cents` 按 participant 裁剪、`budget_estimate_yuan` 人数 0→1）；
>   分享 DTO `pickBudgetItems(value, includeNotes)` 修复预算项备注泄漏；邀请改「角色 + 生成链接」。
> - 实施期修正（设计稿未预见的落地细节）：①`useTripShell` 用**两个独立竞态序号**
>   （`bundleSeqRef` 摘要批次 / `detailSeqRef` 详情请求）而非单一序号，`reload()` 真 `await`；
>   ②`ApiError` 增加对嵌套错误体的解析；③`saveItineraryVersion` 去掉 `phases` 死参数
>   （相位统一由服务端 `derivePhasesForTrip` 派生）。

---

## 1. 目标与非目标

### 1.1 目标

1. **Web 端唯一数据源 = 服务端数据库（经 REST）**。所有页面读、写都打到 `/api/*`。
2. 删除本地业务数据缓存（Dexie/IndexedDB）、离线写队列（`syncQueue`）、"本地模式"降级。
3. 会话令牌存在 `localStorage`，启动时用 `GET /api/me` 校验并刷新用户；`401` 清会话回登录页。
4. 服务端不可达时**不再降级**，而是**应用级错误页 + 重试入口**。
5. 保持所有既有业务口径不变：金额整数（账单分 / 预算元）、Σ份额=总额、双人均两个值、
   分享物理隔离、审计只增、超管只读、预算估算与实际支出永不合并。
6. **不得漂移**：`packages/shared/src/renderer/**`、`apps/web/src/lib/tripRender.ts`、
   `TripSurface.tsx` 的渲染链路一律不动；渲染基线逐字节对拍必须继续通过。

### 1.2 非目标

- **不做 PWA**、**不做离线**、**不做 Service Worker**、**不做本地缓存预热**。
- 不接入 React Query / SWR / MSW 等新框架（假服务端用纯 `fetch` 桩）。
- 不改 `client`（Capacitor）仓；不动分享渲染器、地图适配器、导入解析器。
- 不改导入解析（仍在浏览器端完成，后端不接收原始 HTML）。

### 1.3 为什么

> "这个项目是离线优先设计……但是有问题，又不是 app 为什么考虑浏览器缓存。"
> 只有 App 才需要考虑本地落库。Web 端有一等公民服务端数据库，本地缓存带来的是：
> 双写不一致（`repository.ts` 里 fire-and-forget + `.catch(()=>undefined)` 吞错）、
> 契约缺口被本地库掩盖（卡片永远 0、版本缺 `data`）、以及一整套只为离线存在的测试与代码。

---

## 2. 数据流

```
Page / Hook
   │  (只读经 useAsyncData；写经 props/事件)
   ▼
src/data/repository.ts   ← 唯一的“服务端数据访问层”门面（函数名尽量不变）
   │  这里只做：wire↔DTO 映射、口径薄透传（computeShares/settle/...）、把错误原样抛出
   ▼
src/api/<domain>.ts       ← 每个领域模块负责 HTTP + .strict() 契约字段映射
   │
   ▼
src/api/client.ts         ← 唯一接触 fetch 的地方；Bearer token；ApiError
   │  HTTP (JSON)
   ▼
apps/server/src/modules/<domain>/{routes,service,repository}
   │  SQL（SQLite / Postgres 同一套，无方言分支）
   ▼
服务端数据库
```

- **页面不直接调 `api/*`**：保留 `data/repository.ts` 作为唯一门面，页面继续从它 import。
- **门面不再吞错**：写操作 `await` 服务端结果，失败 `throw`，由页面提示。
- **无本地降级**：`getDataMode / isRemoteAvailable / initDataLayer / CURRENT_USER_ID` 全部删除。
- **口径计算**仍在 `repository.ts` 薄透传 `@tripatlas/shared`（不是本文件重新实现）。

---

## 3. 契约缺口与修改

现状核对结论（已读码确认）：
- `PlanSummaryView`（P01）缺卡片字段；`fromPlanSummaryWire` 把支出/预算/版本号恒置 0。
- I01 `ItineraryView` 的 `versions` 是**摘要**（无 `data/phases`），只有 `active` 版本详情内联在
  `data/phases`；I02 才按版本给详情。Web 的 `listVersions()` 假设每条都带 `data`。
- 服务端 `MemberView` 只有 `is_me`，无 `user_id`；Web `Member` 要求 `user_id`。
- 服务端分享 `pickBudgetItems()` 未受 `include_notes` 约束 → 预算项备注泄漏。
- `budget_estimate_yuan` 计算需容忍 `travelers=0`（Web 的 `safeTravelers` 口径）。
- 邀请成员接口返回邀请链接，不是"立刻新增成员"。

### 3.1 服务端改动（`apps/server`）

#### （A）P01 计划列表摘要补齐卡片字段

`src/modules/plans/service.ts` —— `PlanSummaryView` 增加字段：

```ts
export interface PlanSummaryView {
  // ...既有字段...
  budget_low_cents: number | null;          // 新增：卡片“预算区间”
  budget_high_cents: number | null;         // 新增
  latest_version_no: number;                // 新增：卡片“行程 vN”
  itinerary_version_count: number;          // 新增
  expense_total_cents: number;              // 新增：卡片“实际支出”（分，按角色裁剪）
  budget_estimate_yuan: number;             // 新增：卡片“预算估算”（元，取 active 版本）
}
```

`listPlans()` 组装时（每个 plan 一次循环，均复用现有仓储方法）：

| 字段 | 来源 | 说明 |
|---|---|---|
| `budget_low_cents` / `budget_high_cents` | `row.budget_low_cents` / `row.budget_high_cents` | 行里已有，直接透传 |
| `itinerary_version_count` | `deps.plans.countVersions(planId)` | 已有方法 |
| `latest_version_no` | `deps.plans.maxVersionNo(planId)` | 新增：`SELECT COALESCE(MAX(version_no),0) AS v FROM itinerary_versions WHERE plan_id = ?` |
| `expense_total_cents` | 见下「按角色裁剪」 | 新增 |
| `budget_estimate_yuan` | 见下「预算估算」 | 新增 |

**`expense_total_cents` 按角色裁剪（关键：participant 不得看到团队总额）**

必须与 E01「列表」同口径。**不得另写一份裁剪逻辑**（AGENTS.md §8「同一能力只允许一处实现」）。
做法：把 E01 的角色裁剪谓词抽成 `ExpenseRepository` 内的**私有单一实现**，两处复用：

```ts
// expenses/repository.ts
/** participant 可见范围：自己付款 或 自己参与（E01 口径，唯一实现）。 */
private participantScope(memberId: string): { clause: string; params: (string|number)[] } { ... }

// 现有 listByPlan(...) 内部改用它（行为不变）
// 新增：
async totalCents(planId: string, restrictToMemberId: string | null): Promise<number> {
  const where = ['plan_id = ?', 'deleted_at IS NULL'];
  const params: (string|number)[] = [planId];
  if (restrictToMemberId) { const s = this.participantScope(restrictToMemberId); where.push(s.clause); params.push(...s.params); }
  const { rows } = await this.db.query<{ total: number }>(
    `SELECT COALESCE(SUM(amount),0) AS total FROM expenses WHERE ${where.join(' AND ')}`, params);
  return Number(rows[0]?.total ?? 0);
}
```

- `PlanServiceDeps` 增加**只读**依赖 `expenses: ExpenseRepository`（在 `app.ts` 装配处把同一个
  `ExpenseRepository` 实例注入）。plans 域只调用 `totalCents`，不做别的事；不违反分享隔离禁令
  （只约束 `modules/share/**`）。
- `listPlans` 里：`const member = await deps.members.findByPlanAndUser(...)`；若
  `member?.role === 'participant'` → `expenseTotalCents(planId, member.member_id)`，否则
  `expenseTotalCents(planId, null)`。`member_count`/`my_role` 逻辑不变。
- **注意**：`amount` 是账单「分」，与 E01 一致；含 `exclude_all`（个人私有）行与 Web 旧行为一致
  （旧 `buildPlanSummary` 对所有未删账单一并求和）。

**`budget_estimate_yuan`（容忍 travelers=0）**

新增 `PlanRepository.activeVersionBudgetItemsJson(planId)`：
```sql
SELECT iv.data_json FROM itinerary_versions iv
  JOIN plans p ON p.active_version_id = iv.id
 WHERE p.id = ?
```
在 service 里：解析 `data_json` 取 `budget_items`，用共享包 `summarizeBudget(budget_items, safeTravelers(headcount)).avg`。

**`safeTravelers` 口径必须与 Web 一致**（否则把 BUG-10「travelers=0 让计划列表页崩」搬到服务端）：
```ts
// plans/service.ts —— 复用同一口径（非法 / 0 / 非整数 → 1）
function safeTravelers(n: number | null): number {
  if (typeof n !== 'number' || !Number.isFinite(n) || !Number.isInteger(n) || n < 1) return 1;
  return n;
}
```
> 这是 Web `repository.safeTravelers` 的搬迁。**Web 侧删除后，服务端成为唯一实现**；若之后
> 别处还需要，收敛到 `packages/shared`（当前仅此一处，就地放置即可）。

> **性能说明（已知折衷）**：`listPlans` 现为每计划数条查询（member_count / version_count /
> max_version_no / budget / expense）。当前计划量级小，可接受；若日后变大，再批量化（一次 `IN`
> 聚合），本期不做。

#### （B）分享 DTO 备注泄漏修复（`src/modules/share/publicDto.ts`）

`pickBudgetItems` 增加 `includeNotes` 形参，与 `pickDays` 行为对齐：

```ts
function pickBudgetItems(value: unknown, includeNotes: boolean): BudgetItem[] {
  return arr(value).map((raw) => {
    const item = obj(raw);
    const picked: BudgetItem = { /* day_no/category/item/low/high 不变 */ };
    if (includeNotes && typeof item['note'] === 'string') picked.note = item['note']; // ★
    if (typeof item['count_basis'] === 'string') picked.count_basis = ...;
    return picked;
  });
}
// buildPublicPlanDTO 内：
if (input.includeBudget) dto.budget_items = pickBudgetItems(data['budget_items'], includeNotes);
```
**新增服务端用例** `apps/server/test/share-dto.test.ts`：
- `include_notes=false` → `budget_items[].note` 键**整个不存在**（用 `'note' in item === false` 断言）；
- `include_notes=true` → 备注保留；
- 既有 4 条零账单字段 / 成员名 / 票据路径扫描继续通过。

#### （C）成员派生语义确认（不改 `MemberView` 结构）

**不给 `MemberView` 加 `user_id`**（避免扩大跨账号泄漏面）。Web 侧用 `is_me` 映射（见 §4）。

#### （D）邀请成员（不改接口，只改 Web 消费语义）

`POST /api/plans/:id/members/invitations` 已返回 `{ id?, url, token, expires_at }`，**不接受昵称**。
Web 侧 `inviteMember` 改为返回邀请链接（见 §4、§5）。

### 3.2 Web `api/*` 的 wire ↔ DTO 映射

#### `api/plans.ts`

`fromPlanSummaryWire` 补齐：
```ts
budget_min: centsToYuan(r['budget_low_cents']),
budget_max: centsToYuan(r['budget_high_cents']),
latest_version_no: num(r['latest_version_no']) ?? 0,
itinerary_version_count: num(r['itinerary_version_count']) ?? 0,
expense_total_cents: num(r['expense_total_cents']) ?? 0,
budget_estimate_yuan: num(r['budget_estimate_yuan']) ?? 0,
```
（不再用 `active_version_id ? 1 : 0` 之类的近似。）

#### `api/itinerary.ts`（版本分层）

新增 wire 映射，产出 Web 侧类型：

```ts
// data/types.ts
export interface ItineraryVersionSummary {
  id: string; version_no: number;
  source: 'manual'|'import'|'legacy'|'ai'|'restore';
  import_level?: 'L0'|'L1'|'L2'|'L3'; note?: string;
  created_at: string; is_active: boolean;
  fingerprint?: string; contract_version?: string; renderer_version?: string; created_by?: string|null;
}
export interface ItineraryVersionDetail extends ItineraryVersionSummary {
  plan_id?: string; data: TripData; phases: Phase[];
}
```

`itineraryApi`（映射服务端 `ItineraryView` / `ItineraryVersionView`）：

```ts
fromVersionSummaryWire(raw): ItineraryVersionSummary
fromVersionDetailWire(raw): ItineraryVersionDetail   // 带 data/phases

detail(planId): Promise<{ versions: ItineraryVersionSummary[]; active: ItineraryVersionSummary | null;
                          activeData: TripData; activePhases: Phase[] }>  // I01
version(planId, versionId): Promise<ItineraryVersionDetail>                // I02
createVersion(planId, body): Promise<ItineraryVersionDetail>              // I03 返回详情
```

> 注意：服务端 `ItineraryVersionView` 不含 `plan_id`；`plan_id` 在 DTO 内为可选（消费方不依赖它）。

#### `api/members.ts`

新增映射 `fromMemberWire(raw)`：`MemberView → shared Member`：
```ts
user_id: raw.is_me ? currentUserId : '',   // 仅自己带真实 user_id；他人一律空串
contact: raw.contact_value ? raw.contact : 'none',
avatar: raw.avatar ?? undefined,
// id/plan_id/display_name/role/joined_at/status 直取
```
`currentUserId` 来自 `api/client.getCurrentUser()`。列表顺序：owner 在前。

`invite(planId, { role })` 返回 `InvitationResult`（`{url, token, expires_at}`）。

#### `api/share.ts` / `api/expenses.ts` / `api/admin.ts`

- `share.publicPlan` 已有，直接返回服务端 `PublicPlanDTO`（分享页不再做本地构造）。
- `expenses` wire 即 `ExpenseView`，需在 repository 里把 `amount`（分）等映射到 shared `Expense`
  形态（字段基本同名；`participants`/`shares`/`revision`/`deleted_at` 存在，直接带上）。
  `settlement` / `summary` / `mine` 复用现有类型（`team_total` 对 participant 不存在 → 保持可选）。
- `admin` 映射不变。

---

## 4. Web 文件级改动清单

> 约定：路径相对 `apps/web/`。✔=改，✖=删，＋=新增。

### 4.1 数据层（`src/data/`）

| 文件 | 动作 | 说明 |
|---|---|---|
| `data/db.ts` | ✖ 删除 | Dexie 库 `tripatlas-web`、9 张表、`readSetting/writeSetting` 全删。无消费者。 |
| `data/repository.ts` | ✔ 重写为“服务端数据访问层” | 见 §4.2 函数清单 |
| `data/session.ts` | ✔ 重写 | 令牌 + 用户存 `localStorage`；无本地账号体系 |
| `data/publicDto.ts` | ✔ 部分删除 | **删 `buildPublicPlanDto`**（改造后仅测试引用，属死代码）；**保留 `publicDtoToTrip`**（`SharePage` 用，必要时移到 `src/lib/publicDtoToTrip.ts`）。`withoutNotes` 随 `buildPublicPlanDto` 一起删。 |
| `data/types.ts` | ✔ | 新增 `ItineraryVersionSummary` / `ItineraryVersionDetail`；`ItineraryVersion` 保留为 detail 别名或删除；`Member`/`ShareLinkMeta` 等保留 |
| `data/referenceTrip.ts` | 保留 | 仅回归基线 / 测试用（不依赖 db） |
| `data/fixtures/reference-sample.json` | 保留 | 基线构造用 |

### 4.2 `repository.ts` 函数清单（门面保留，签名尽量不变）

**删除（连同调用点）**：`DataMode`、`getDataMode`、`isRemoteAvailable`、`initDataLayer`、
`CURRENT_USER_ID`、`setCurrentUserId`、`writeAuditLog`、`remoteSignIn`/`remoteSignUp`（迁到 `session.ts`/`client.ts` 处理）、
`maskEmail`（保留，纯函数，admin 展示用）。

**计划**
- `listPlans(sort)` → `planApi.list(sort)`（服务端已按“我参与的”裁剪）。
- `getPlan(planId)` → `planApi.detail(planId)`；不存在时抛 404 → 上层映射为 `undefined`（保持 `Promise<Plan|undefined>`）。
- `createPlan(form)` → `planApi.create(form)`；**不再写本地 owner 成员**（服务端建 owner 成员）。
  **签名变更**：去掉 `ownerUserId` 参数（由 token 决定）→ `createPlan(form: PlanForm): Promise<Plan>`。
- `updatePlan(planId, patch)` → `planApi.update`（保留“preferences 整对象替换”的 wire 补全逻辑）。
- `deletePlan/restorePlan` → 对应 API。**撤销软删除**由调用方在 10s 内调 `restorePlan`（服务端支持）。
- `transferPlanOwnership(planId, toMemberId)` → `planApi.transferOwnership`（薄透传，不再本地改角色）。

**行程（版本分层）**
- `listVersions(planId): Promise<ItineraryVersionSummary[]>` → `itineraryApi.detail(planId).versions`。
- `getItinerary(planId): Promise<{ versions; active; activeDetail }>`（新）——I01 一次取回。
- `getVersionDetail(planId, versionId): Promise<ItineraryVersionDetail>`（新）——I02。
- `getActiveItinerary(planId): Promise<ItineraryVersionDetail | null>` → 用 I01 的 active + activeData/activePhases 组装。
- `saveItineraryVersion(input): Promise<ItineraryVersionDetail>` → `itineraryApi.createVersion`（`client_mutation_id` 用 `newId('mut')`），返回详情；**不再 `void ...catch`**。
- `restoreItineraryVersion(planId, from: ItineraryVersionDetail)` → `saveItineraryVersion({ trip: from.data, phases: from.phases, source: 'restore', note })`。

**成员**
- `listMembers(planId): Promise<Member[]>` → `memberApi.list` + `fromMemberWire`（见 §3.2）。
- `inviteMember(planId, role): Promise<InvitationResult>`（**签名变更**：去掉 `displayName`）。
- `updateMemberRole/removeMember/restoreMember` → 对应 API（`restoreMember` 仍为预留，服务端无对应恢复接口则保持“未接线”注释）。
- `transferPlanOwnership` 见上。

**账单**
- `listExpenses(planId, query?)` → `expenseApi.list`（服务端按角色裁剪）；`ExpenseView → Expense` 映射。
- `createExpense(planId, expense)` → `expenseApi.create`（走服务端分摊引擎，`client_mutation_id`）。
- `updateExpense/deleteExpense/restoreExpense` → 对应 API。
- `computeShares/sharesToRecord/computeSettlement/computePersonalStats/computeExpensePhase` **保留**（纯函数薄透传 shared；前端预算预览、结算展示仍用）。
- `safeTravelers` 保留（`ExpenseTab` 预算估算仍用本地 `summarizeBudget` 对 active 版本 `data.budget_items` 计算）。

**分享**
- `listShareLinks/createShareLink/revokeShareLink` → 对应 API。`createShareLink` 的 `createdBy` 参数可去掉（服务端从 token 取）。
- `getPublicPlan(token)` → `shareApi.publicPlan(token)`；404 → `null`。**删除本地兜底分支**。

**平台管理**
- `adminListPlans/adminListUsers/adminListAuditLogs/adminBanUser/adminUnbanUser/adminResetPassword/adminGrantSuperadmin/adminRevokeSuperadmin` → 对应 API（删除本地分支与“至少一个超管/不能自我”等本地校验；服务端强制）。保留 403→友好文案映射。

### 4.3 会话与启动（`src/hooks/`、`src/api/client.ts`）

**`api/client.ts`**：新增当前用户存取（供 `fromMemberWire` 判 `is_me`）
```ts
let currentUser: User | null = null;
export function setCurrentUser(u: User | null): void { currentUser = u; }
export function getCurrentUser(): User | null { return currentUser; }
```

**`data/session.ts`**（重写）
- `const AUTH_KEY = 'tripatlas.auth.v1'`（版本化）。
- `loadStoredSession(): { token: string; user: User } | null`：读 `localStorage`，`JSON.parse`，异常返回 null。
- `persistSession(session|null)`：写/删 `localStorage`，并 `setAuthToken` + `setCurrentUser`。
- `signIn(email,pwd)`：`authApi.login` → `persistSession`。
- `signUp(input)`：`authApi.register` → `persistSession`。
- `signOut()`：`authApi.logout`（尽力而为，失败忽略）+ `persistSession(null)`。
- `restoreSession()`（新）：读本地 token → `setAuthToken` → `authApi.me()`：
  - 成功 → `setCurrentUser(me.user)`、刷新本地 user（`persistSession`）；
  - `401` → `persistSession(null)`，返回 null（回登录）；
  - 网络不可达（`ApiError.status===0`）→ **抛错**（由 `useSession` 呈现应用级错误页 + 重试）。

**`hooks/useSession.tsx`**（重写）
- 移除 `mode`、`initDataLayer`；`SessionContextValue` 用 `loading / error / session / isSuperAdmin / signIn / signUp / signOut / refresh`。
- `bootstrap()`：`setError(null)` → `restoreSession()` → setSession；catch → setError。`finally setLoading(false)`。
- 暴露 `refresh: bootstrap`（错误页“重试”按钮调用）。

**`hooks/useAsyncData.ts`**：文档注释改为“服务端读取”；逻辑不变（已支持 `error/reload`）。

### 4.4 组件与页面（`src/components/`、`src/pages/`）

| 文件 | 动作 | 具体 |
|---|---|---|
| `components/AppShell.tsx` | ✔ | 删除 `useSyncEngine` 依赖、`待同步 N` Chip、`本地模式/已同步` Chip。其它不变。 |
| `hooks/useSyncEngine.ts` | ✖ 删除 | 离线队列；无替代（写直达服务端）。 |
| `api/sync.ts` | ✖ 删除 | 同上。 |
| `pages/ImportPage.tsx` | ✔ | 删除 `isRemoteAvailable()` 分支与 `saveItineraryVersion` 本机保存；**统一走草稿**：`draftsApi.create` → adopt / 评审页。`getPlan` 失败 → 错误提示。 |
| `hooks/useTripShell.ts` | ✔（核心） | 版本分层 + 切版本竞态（见 §4.5） |
| `pages/ItineraryTab.tsx` | ✔ | `shell.state.version` 现为 `ItineraryVersionDetail`；其余逻辑不变（`version.data` 仍有效）。 |
| `pages/PlanDetailPage.tsx` | ✔ | `version.data.meta.days` 仍可用（detail）；增加读错误呈现。 |
| `pages/LiveTripPage.tsx` | ✔ | 入参 `trip` 由 detail 提供；`createExpense/listExpenses` 走服务端；写失败冒泡。 |
| `pages/ExpenseTab.tsx` | ✔ | 读走服务端；`getActiveItinerary` 返回 detail；写失败 Snackbar；participant 裁剪已由服务端返回（`!C09` 的本地 filter 保留为体验兜底即可）。 |
| `pages/TeamTab.tsx` | ✔ | 邀请弹窗改「角色 + 生成邀请链接 + 复制」；成员/分享链接读服务端；写失败提示。 |
| `pages/DraftReviewPage.tsx` | ✔ | `baseVersion` 需先由 summaries 找 `version_no===base_version_no`，再 `getVersionDetail` 取 `data`。 |
| `pages/SharePage.tsx` | ✔ | `getPublicPlan` 只走服务端；`publicDtoToTrip` 保留。 |
| `pages/PlanListPage.tsx` | ✔ | 卡片字段由服务端补齐（§3.1A）；删除/撤销失败提示。 |
| `pages/LoginPage.tsx` | ✔ | 删除“本地模式”文案与提示；保留初始化错误页 + 重试；`mode` 引用去掉。 |
| `pages/PlanFormPage.tsx` / `PlanProfilePage.tsx` | ✔ | `createPlan`/`updatePlan` 签名变化；写失败提示 |
| `hooks/usePermissions.ts` | ✔ | `resolveRole`/`myMemberId` 依赖 `Member.user_id`（自己已映射为真实 id）；`refresh` 失败时暴露 `error`（不再静默清空）。 |

### 4.5 `useTripShell` 版本分层与竞态（详细）

**状态字段**（`TripShellState`）：
```ts
versions: ItineraryVersionSummary[]        // 全部版本摘要（服务端 I01）
activeVersion: ItineraryVersionSummary | null  // 服务端 active（is_active===true）
versionId: string | null                    // 当前查看的版本 id
version: ItineraryVersionDetail | null      // 当前查看版本的详情（按需加载）
isViewingHistory: boolean                   // version.id !== activeVersion.id
loading: boolean; detailLoading: boolean; error: Error | null
```

**加载流程**：
1. `planId` 变化 → `getItinerary(planId)`：拿 `versions + active + activeDetail`。
2. 目标 `versionId` = `requestedVersionId`（路由）> `active.id` > `versions[0]?.id`。
3. 若目标 === `active.id`：`version = activeDetail`（I01 已内联，零额外请求）。
4. 否则（历史版本）：`getVersionDetail(planId, target)`。
5. **竞态**：维护 `requestSeqRef`；每次加载 `const seq = ++ref.current`；`.then` 里
   `if (seq !== ref.current) return;` 才 `setVersion`。切版本时旧请求结果被丢弃。
6. **切版本 `selectVersion(id)`**：仅改 `versionId`，触发详情加载（历史版本）；切回 active 走内联。
7. **`reload()`**：重跑 ①（用于就地编辑/回退后刷新列表）。
8. **`restoreCurrent()`**：`restoreItineraryVersion(planId, version)` → `getItinerary` 刷新 →
   `versionId = 新版本.id`，`version = 新版本详情`（I03 已返回详情，无需再取）。回退用哪份数据：
  **永远用当前查看版本 `version.data/phases` 作为内容源**落新版本。

**回退后一帧纠偏**：沿用现逻辑——先拿新列表再切 `versionId`，避免“id 不在列表里”闪回。
`I03` 返回详情可直接顶 `version`，避免再发一次 I02。

**`ItineraryTab` / `useItineraryEditing`**：
- `useItineraryEditing({ version })` 的 `version` 类型改为 `ItineraryVersionDetail|null`；`version.data` 为渲染唯一真源（逻辑不变）。
- 编辑落库 `saveItineraryVersion` 现返回详情；`onSaved(saved)` 里 `saved.data` 顶 `committedData`（逻辑不变）。
- 切版本/切 Tab 前 `flush()`（逻辑不变）。

**`DraftReviewPage`**：`listVersions` → summaries，找 `base_version_no` 对应 summary，再 `getVersionDetail` 得 `data` 供 `PreviewPane` 对比；不存在则 `baseVersion=null`（显示“基准版本已被删除”）。

### 4.6 删除清单（逐个：谁在用 → 怎么替代）

| 删除项 | 谁在用 | 删后替代 |
|---|---|---|
| `data/db.ts`（含 `readSetting/writeSetting`、`SyncQueueRecord`） | repository / session / useSyncEngine / 大量测试 | 读走 `api/*`；设置类直接用 `localStorage`（会话见 §4.3）；无业务本地库 |
| `hooks/useSyncEngine.ts` | `AppShell`（两个 Chip） | 删除；写直达服务端 |
| `api/sync.ts` | `useSyncEngine` | 删除 |
| `dexie` 依赖、`fake-indexeddb` 依赖（devDependencies） | 库 + 测试 | 从 `package.json` 移除 |
| `AppShell` 的两个 Chip（待同步 / 本地模式） | AppShell | 删除；顶栏不再有同步/模式标记 |
| `ImportPage` 的 `isRemoteAvailable()` 本地分支 | ImportPage | 统一草稿路径 |
| `repository`: `getDataMode/isRemoteAvailable/initDataLayer/CURRENT_USER_ID/setCurrentUserId/DataMode` | useSession/session/ImportPage/tests | 全部删除；会话改 `localStorage` + `/api/me` |
| `repository.writeAuditLog` | repository（本地 admin 分支） | 删除；审计只由服务端写（本就“只增”） |
| `data/publicDto.buildPublicPlanDto` + `withoutNotes` | 测试 / 旧本地分享 | 删除；隔离语义迁到服务端用例（含 include_notes）；`publicDtoToTrip` 保留 |
| `session.ts` 的本地账号分支 | session / 测试 | 删除；仅服务端登录/注册 |

> **预留项核对（AGENTS.md §8）**：`useSyncEngine(planId)` 参数是“预留 pull 范围”——随 `useSyncEngine`
> 整个删除而一并移除（离线能力不再存在，该预留失效）。`isRemoteAvailable` 属预留导出，也随本地模式删除。

---

## 5. 用户可见行为变化

1. **顶栏**：不再有「待同步 N」「本地模式/已同步」两个 Chip。只剩品牌、导航、用户、退出。
2. **断网 / 服务端不可达**：
   - 启动且本地有 token 时 → 应用级错误页「无法连接服务器」+ 重试；
   - 页面读取失败 → 该页出现「加载失败，请重试」+ 重试按钮（`useAsyncData.error`）；
   - 写失败 → **明确提示**（Snackbar/红条），不再“看起来成功了其实没落库”。
3. **登录页**：不再有“本地模式、任意邮箱可登录”。服务端不可达时登录按钮提交 → 报“网络不可用”。
4. **计划卡片**：能正确显示「行程 vN」「实际支出」「预算估算」（此前恒为 0 / 暂无行程）。
5. **participant 可见性**：卡片「实际支出」按 E01 裁剪，**只含自己付款/参与的账单**，不泄漏团队总额；
   团队总额/全局结算仍由 `C08/C10` 能力控制。
6. **邀请成员**：从「填昵称 → 立刻多一个成员」改为「选角色 → 生成邀请链接 → 复制发送」；
   成员在自己登录后通过邀请链接加入（与 `client` 端一致）。
7. **删除撤销**：计划/账单 10 秒内撤销仍可用（调用服务端 `restore`）；分享链接撤销即时失效。
8. **分享页**：完全由服务端 DTO 渲染；`include_notes=false` 时预算项备注也不出现（修复合入后）。

---

## 6. 测试迁移矩阵

### 6.1 新增测试基座 `apps/web/test/support/fakeServer.ts`

纯 `fetch` 桩（**不引 MSW**）：拦截 `globalThis.fetch`，维护内存状态，覆盖：
`auth`（login/register/logout/me，返回 200/401）、`plans`（P01 含新字段、P02/P03/P04/P05/P06、M06）、
`itinerary`（I01 摘要+active 内联、I02 详情、I03 创建返详情）、`members`（含 `is_me`）、
`expenses`（列表/创建/更新/删除/恢复/summary/settlement/mine，返回 `ExpenseView` 形状）、
`share-links`（创建/列表/撤销，列表带 token）、`public/plans/:token`（`PublicPlanDTO`，含 include_notes 裁剪）、
`admin`（列表/封禁/超管）、`health`。返回**真实 wire 形状**（`.strict()` 字段名、金额单位）。

提供便捷：`fakeServer.reset()`、`fakeServer.seed({ plans, members, versions, expenses, ... })`、
`fakeServer.fail('/api/health', 'network')` 等，供各用例组合。

### 6.2 矩阵（文件 → 处置 → 理由 → 替代覆盖）

| 测试文件 | 处置 | 理由 | 替代覆盖 |
|---|---|---|---|
| `local-mode.e2e.test.tsx` | **删除** | 本地模式不存在 | 新 `app-e2e.test.tsx`：fakeServer 登录→列表→建计划→导入→行程渲染（同源渲染仍断言）；新 `server-unreachable.test.tsx`：断网→错误页+重试 |
| `qa-web/qa-sync-queue-status.test.ts` | **删除** | 同步队列删除 | `server-unreachable.test.tsx`（断网不再静默降级）+ `repository-write-error.test.ts`（写失败冒泡，不再 `.catch(()=>undefined)`） |
| `plan-create-remote.test.ts` | **重写** | 原断言写本地库 | 断言 `POST /api/plans` 一次、返回服务端 id、`listPlans` 能读回 |
| `register-data.test.ts` | **重写** | 本地注册删除 | 保留远端契约用例（已存在）；新增“邮箱占用→界面报错”经 fakeServer |
| `register.test.tsx` | **重写** | 无本地模式文案 | 登录/注册页在在线模式下的入口与报错 |
| `version-restore.test.tsx` | **重写** | 依赖 db | fakeServer 造多版本；断言横幅、设为当前落新版本（I03 详情） |
| `share-freeze.test.tsx` | **重写** | 依赖 db 播种 | fakeServer 造分享链接 + 公开 DTO；删 `buildPublicPlanDto` 用法，改用固定 DTO 字面量 |
| `draft-review.test.tsx` | **重写** | 依赖 db/listVersions | fakeServer：drafts + 版本 summaries + I02 base 详情 |
| `live-trip.test.tsx` | **重写** | 依赖 repository 本地写 | fakeServer：`createExpense` 入库，`listExpenses` 读回 |
| `inbox-import.test.tsx` | **调整** | 本机保存分支删除 | 统一走草稿；删除“本机保存”断言 |
| `inline-edit-merge/undo/rollback/text/structure/permission.test.tsx`（6） | **保留 + 类型适配** | 它们 `vi.mock('../src/data/repository')`，不碰 Dexie | 仅把 `makeVersion` 造的对象对齐 `ItineraryVersionDetail`；逻辑断言不变 |
| `render-baseline.test.ts` | **保留** | 渲染共享包 + referenceTrip | 复核未 import db；基线逐字节不变 |
| `same-source-render.test.tsx` / `qa-web/qa-same-source-render.test.tsx` | **保留/适配** | 同源渲染 | 若依赖 db 播种→改 fakeServer；渲染断言不变 |
| `shared-algorithm-parity.test.ts` / `permissions.test.tsx` / `id-space.test.tsx` / `admin-api.test.ts` / `plan-api-wire.test.ts` | **保留** | 纯函数/映射 | `plan-api-wire` 增补新摘要字段断言；`permissions` 用 `fromMemberWire` 口径 |
| `timeline` / `settlement-panel` / `empty-state` / `map-*` / `sandbox-preview` / `trip-*` / `export-*` / `import-precheck` / `share-isolation` / `share-linkage` / `ai-drawer` | **保留（按需最小适配）** | 组件/纯逻辑，不依赖本地库 | `share-isolation`：改为对固定服务端 DTO 断言（零账单字段） |
| `qa-web/qa-offline-online-parity.test.ts` | **重写** | 名字里的“离线”已不存在 | 保留「仓储薄透传 === shared 原生」逐位相等断言（纯函数，无需 db）；删 Dexie 读写段与“分享离在线差异”段；新增「服务端 settlement 与 shared settle 同口径」经 fakeServer |
| `qa-web/qa-resilience.test.tsx` | **重写** | 离线健壮性语义变化 | 断网→错误页+重试（同 `server-unreachable`） |
| `qa-web/qa-boundary / qa-known-gaps / qa-permissions / qa-superadmin-cross / qa-import-page-ui` | **适配 fakeServer** | 渲染 App/页面依赖数据层 | 把 fetch 桩换成 `fakeServer` |
| `qa-web/qa-share-depth.test.ts` | **调整** | 原来断言 Web 侧 include_notes 裁剪 | 改为断言：**服务端** DTO（`include_notes=false`）无 `budget_items[].note`（与新增 `server/test/share-dto.test.ts` 呼应）；Web 侧只剩 `publicDtoToTrip` 透传 |
| `qa-web/qa-l1-silence / qa-docs-hygiene / qa-fixture-truth / qa-map-fallback / qa-shared-link` | **保留** | 不依赖本地库（按需复核） | — |

> 原则：删除能力对应用例可删，但**必须在矩阵里写明替代覆盖**（如“断网不再静默降级”由
> `server-unreachable` + `repository-write-error` 覆盖）。不得出现“删了没人管”。

### 6.3 服务端新增用例

- `apps/server/test/plans-summary.test.ts`：P01 返回新字段；participant 的 `expense_total_cents`
  只含自己付款/参与，且 `<` 团队总额；`travelers=0` 时 `budget_estimate_yuan` 不抛错（按 1 算）。
- `apps/server/test/share-dto.test.ts`：追加 `include_notes=false → budget_items[].note 键不存在`。

### 6.4 验收命令

```bash
cd packages/shared && npm run build && npm test
cd apps/server && npm run typecheck && npm run lint && npm test
cd apps/web && npm run test:clean && npm run typecheck && npm test
# 渲染基线不得漂移：
cd apps/web && npx vitest run test/render-baseline.test.ts test/same-source-render.test.tsx
```

---

## 7. 有序任务列表

> 与团队任务系统对应：T1=服务端摘要(T2)，T2=Web 去 Dexie(T3)，T3=测试迁移(T4)，T4=QA+文档(T5)。
> 下面给出**实现层面的有序拆分**（依赖在括号内），验收命令见每条。

### T1 服务端契约补齐（P0，独立，可先做）
**文件**：`apps/server/src/modules/plans/{service,repository}.ts`、`apps/server/src/modules/expenses/repository.ts`、
`apps/server/src/app.ts`（注入 `expenses` 依赖）、`apps/server/src/modules/share/publicDto.ts`、
`apps/server/test/plans-summary.test.ts`、`apps/server/test/share-dto.test.ts`。
**内容**：§3.1 A/B/C/D —— `PlanSummaryView` 补 6 字段（participant 裁剪、safeTravelers、active 版本预算）；
`ExpenseRepository.totalCents` + 唯一裁剪谓词；`pickBudgetItems(value, includeNotes)`。
**依赖**：无。
**验收**：`cd apps/server && npm run typecheck && npm run lint && npm test`。

### T2 Web 数据层去 Dexie（P0，依赖 T1 的字段定义）
**文件**：`data/{db,repository,session,publicDto,types}.ts`、`api/{client,plans,itinerary,members,share,expenses}.ts`、
`hooks/{useSession,useAsyncData}.tsx`、`hooks/usePermissions.ts`、删除 `hooks/useSyncEngine.ts`、`api/sync.ts`。
**内容**：§3.2 映射 + §4.2/§4.3 门面重写；删本地库/模式/会话本地分支；`publicDto` 删 `buildPublicPlanDto`。
**依赖**：T1（P01 字段名）。
**验收**：`cd apps/web && npm run typecheck`（此阶段组件尚未全改，typecheck 可能红，允许 T3 收口）。
> 建议 T2/T3 在**同一 PR 内**完成以确保 CI 绿；任务系统里可分两条便于并行认领。

### T3 Web 组件与页面接线（P0，依赖 T2）
**文件**：`components/AppShell.tsx`、`hooks/useTripShell.ts`、`pages/{ImportPage,ItineraryTab,PlanDetailPage,LiveTripPage,ExpenseTab,TeamTab,DraftReviewPage,SharePage,PlanListPage,LoginPage,PlanFormPage,PlanProfilePage}.tsx`。
**内容**：§4.4/§4.5 —— 版本分层与竞态；删两个 Chip；邀请弹窗改链接；逐页错误/加载/重试；写失败冒泡。
**依赖**：T2。
**验收**：`cd apps/web && npm run typecheck && npm run build`。

### T4 测试迁移到假服务端（P0，依赖 T2/T3 的最终签名）
**文件**：`test/support/fakeServer.ts`（新）+ §6.2 矩阵中所有“重写/调整/删除/新增”文件。
**内容**：搭 `fakeServer`；逐文件迁移；删除本地模式/同步队列用例并补替代覆盖。
**依赖**：T2、T3。
**验收**：`cd apps/web && npm run test:clean && npm test`（全绿）+ 渲染基线两条不得漂移。

### T5 文档同步与 QA 独立复核（P1，依赖 T4）
**文件**：`apps/web/README.md`、`platform/AGENTS.md`、根 `docs/02-程序设计.md`、`docs/refactor-web-reads-server.md`（本文）。
**内容**：见 §9。QA 走查边界（断网、participant 可见性、邀请链接、渲染基线）。
**依赖**：T4。
**验收**：`cd apps/web && npm test`；文档 grep 无“本地模式/Dexie/离线队列”残留描述。

### 任务依赖图

```
T1 ──► T2 ──► T3 ──► T4 ──► T5
```
（T1 可与 T2 的前期映射编码并行；T2/T3 同 PR 收口。）

---

## 8. 风险与回滚

| 风险 | 影响 | 缓解 / 回滚 |
|---|---|---|
| **版本详情加载不全**（I01 只内联 active） | 历史版本/草稿对比拿不到 `data` | §4.5 摘要+按需 I02；竞态 `requestSeqRef`；`DraftReviewPage` base 详情单独取 |
| **participant 支出泄漏** | 卡片泄漏团队总额 | 服务端 `totalCents` 复用 E01 谓词、单测断言 `<` 团队总额；前端不做裁剪兜底为真 |
| **分享备注泄漏回归** | 预算项备注进入公开页 | 服务端 `pickBudgetItems(includeNotes)` + `share-dto.test.ts` 断言键不存在 |
| **travelers=0 崩溃搬家** | 列表页 500 | 服务端 `safeTravelers` 按 1；单测覆盖 |
| **切版本竞态** | 看到错误版本内容 | `requestSeqRef` 丢弃过期响应 |
| **写失败被 UI 忽略** | 用户以为保存成功 | 门面不吞错；逐页 Snackbar/红条；`repository-write-error` 用例 |
| **渲染基线漂移** | 导出 HTML 与 App 分叉 | 全程不动 `renderer/**`、`tripRender.ts`、`TripSurface.tsx`；基线用例门禁 |
| **测试一次性大改导致假绿** | 覆盖下降 | 矩阵强制“删用例必须写替代覆盖”；新增 fakeServer 返回真实 wire 形状 |
| **邀请语义变更引发误解** | 用户以为点了就加人 | 弹窗文案明确“生成邀请链接，对方登录后加入”；复制入口显眼 |

**回滚**：本次重构集中在 `apps/web/src/data`、`api`、`hooks`、`pages` 与 `apps/server` 少量新增字段/方法；
`client` 仓与共享包渲染器零改动。若需回滚，整体 revert 上述 PR 即可；服务端新增字段为**纯增**，
对旧前端兼容（旧前端忽略未知字段），可独立回滚服务端而不破坏线上。

---

## 9. 文档同步清单

### 9.1 `apps/web/README.md`
- 技术栈表：删除「本地存储 Dexie 4（IndexedDB）」行。
- 目录结构：删 `data/db.ts`、`hooks/useSyncEngine.ts`、`api/sync.ts`；`data/repository.ts` 注释改「服务端数据访问层」；
  `data/publicDto.ts` 注明仅保留 `publicDtoToTrip`。
- **整节删除**「本地模式（后端未就绪时怎么跑）」（含 `local-mode.e2e` 验证）。
- 「应用启动时探测服务端健康检查……整体降级为本地模式」→ 改为「启动用 `GET /api/me` 校验会话；
  服务端不可达显示错误页 + 重试」。
- 测试文件表：`local-mode.e2e` 等删除项同步移除；新增 `fakeServer` 说明。
- 环境变量节：`VITE_API_BASE_URL` 说明保留（同源部署不变）。

### 9.2 `platform/AGENTS.md`
- §3 代码地图：Web 端删「Dexie / repository 本地优先」表述，改为「`data/repository.ts` 为服务端数据访问层」。
- §8 预留导出清单：移除 `isRemoteAvailable`（随本地模式删除）、`useSyncEngine(planId)` 参数预留（随删除）；
  保留 `restoreMember` / `restoreShareLink`（撤销移除落点）、`adminResetPassword`、`getAuthToken` 等其余项。
- §9 常见陷阱：删除「**本地模式不预置数据**」条目（本地模式不存在）。
- 提交前清单：web 测试项补「假服务端 + 渲染基线不漂移」。

### 9.3 根 `docs/02-程序设计.md`
- L37-38「离线库 Dexie 4」表格行删除。
- L90 目录树 `data/ db.ts（Dexie）· repository.ts（isRemoteAvailable）` → `data/ repository.ts（服务端数据访问层）· types.ts`。
- **§6.2「数据层（本地优先 + 远端回写）」整节重写**为「数据层（服务端直读）」：
  门面 `repository.ts` → `api/*` → `server`；无本地库/无离线队列；会话存 `localStorage`。
- 时序 / 分层图（Mermaid，含 `data/repository` 节点）相应更新：数据流为 Page → repository → api → server → DB。
- 删除“离线优先/本地模式”相关流程描述；保留“同源渲染唯一挂载点”等不变章节。

---

## 附录 A：口径不变量核对（任一任务不得放宽）

- 金额整数：账单「分」、预算「元」；乘除过安全整数护栏。
- Σ份额 === 总额；均分余数按成员固定顺序 +1 分。
- 团队人均 vs 分摊口径人均两个值都算；预算估算与实际支出**不合并**。
- 分享物理隔离：DTO 顶层恰为 `{plan_public, itinerary, budget_items?, public_meta}`，逐字段挑选，不 spread。
- 审计只增不改；被拒操作也留痕（服务端）。
- 超管默认禁止：平台列表只读、审计只 GET、进计划只读、授/回收需理由、最后超管不可回收、不能自我提权。
- 无方言分支：服务端 SQL 同一套跑 SQLite/Postgres。
- 渲染器源码即产物：`renderer/**`、`tripRender.ts`、`TripSurface.tsx` 本次零改动，基线逐字节不漂。
