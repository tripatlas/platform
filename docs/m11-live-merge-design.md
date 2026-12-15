# M11 系统设计 · 在路上一体化进行程 + 子 tab 交互/布局 + 地图文案去技术化 + 全页面响应式

> 上游输入：`docs/m11-live-merge-prd.md`（R1–R20 / D1–D8 / §3.1–3.10）。本文件是**设计与任务分解**，
> 不含实现代码。文中「现状」均来自平台仓代码逐行核对（引用已标注到文件与函数）。
> 仓外参考数据只提相对名（不写本机路径）；跨仓协作只提仓库名 + 相对路径。

---

## 0. 结论摘要（给主理人）

| 项 | 结论 |
|---|---|
| Q6 实际记账列数据通路 | **可行**：宿主注入「列描述符 + 分金额」，渲染器只实现呈现机制；不碰 `TripData`、不落 HTML/导出、产品文案也由宿主给 → 导出产物零出现（连字样都不出现） |
| Q7 是否加显式时段字段 | **不加**（契约零变更）。改为共享包 `live` 抽出 `planDayNodes()` 投影（**非契约**，additive），`LiveNode` 增可选 `ref` |
| 需求 1.4 / 1.5「过滤联动」根因 | 5 条（见 §2），核心是**运行时用全局 `document.getElementById` 寻址 + 筛选态只活在闭包里 + 空交集被兜底吞掉**；同页多实例（草稿审核「滑动对照」挂 2 个 `TripSurface`）会直接串台 |
| 契约版本 | `contract_version` **不变**（1.0）；`renderer_version` 1.1 → **1.2**（骨架 CSS/shell 变了，见 `contract/version.ts` 的判定规则）；`data-sk` 20 个标记**全保留** |
| 新增第三方依赖 | **无** |
| 任务数 | **5**（T01 共享包 → T02 Web 宿主/行程/记一笔/实际列通路 → T03 地图与文案 → T04 全站响应式 → T05 数据/模板/测试/基线/文档） |
| 需主理人确认 | 3 条（§13 第 1、2、3 项），均有推荐默认值 |

---

## 1. 实现方案总览与关键决策

### 1.1 分层与红线（不变的那几条）

```
TripData(行程域, 契约 1.0, 不变)          Expense(记账域, 分, 隔离)
        │                                          │
        ▼                                          ▼
packages/shared/src/live/index.ts         apps/web/src/lib/expenseActuals.ts
   planDayNodes()  ← 归属/顺序唯一实现          buildActualsColumn()  ← 分→元聚合(整数)
        │                                          │
        ▼                                          ▼
packages/shared/src/renderer  (content/skeleton/runtimeProgram)  ← 唯一渲染实现
        │  renderDayCards / renderCostDetail / renderCostTypeSummary / boot(root,{state,actuals})
        ▼
apps/web 宿主：TripSurface(挂载+协议) → RecordOverlay(记一笔叠加层) / MapView(地图)
```

- **同源渲染红线不动**：行程/费用内容仍只有 `renderDayCards` / `renderCostDetail` / `renderCostTypeSummary` 一份。
  本次所有「视图变化」都发生在渲染器里；宿主只做三件事：挂载、注数据（实际记账）、叠宿主 UI（记一笔按钮与面板、inline 编辑）。
- **两个数据域永不合并**：实际记账永远是**并列一列**，不进 `budget_items`、不进 `TripData`、不进分享 DTO。
- **骨架指纹**：本次必然改变 `css_hash` / `runtime_hash` / `shell_hash`（新增节点样式、去方式行与图例、运行时重写），
  因此按 `AGENTS.md` §5 走脚本重生成基线与固定常量；`data-sk` 标记集合**一个不减**（`EXPECTED_SKELETON_MARKERS` 20 项保持）。

### 1.2 关键决策（逐条对应主理人口径）

| # | 决策 | 落点 |
|---|---|---|
| D1 | 一级 Tab 收敛为 行程 / 记账 / 团队；`/live` 重定向到 `/itinerary`；删除 `LiveTripPage`（能力迁入行程子 tab） | `router.tsx` / `PlanDetailPage.tsx` |
| D2 | 新行程排版在 `renderDayCards` 内改；排序/归属只有 `planDayNodes()` 一份实现（`buildLiveNodes` 改为它的消费者） | `live/index.ts` / `renderer/content.ts` |
| D3 | 行程筛选栏只剩「日期」；移除方式行 + 筛选栏下方法例（地图卡片内 `SketchMap` 走线配色小图例保留） | `renderer/skeleton.ts` / `content.ts` |
| D4 | 实际记账只做**同名精确匹配**（账单 `categories` ∩ 预算类别）；无同名一律「—」 | `renderer/content.ts` |
| D5 | 实际记账数据只在 Web 登录态出现；导出/分享**不注入** ⇒ 列与文案都不出现 | §3.4 协议 |
| D6 | 地图文案只有「地图」「示意图」两档；失败统一「在线地图暂不可用，显示示意图」 | T03（+ `mapSketch.ts` 在 T01） |
| D7 | 只改数据写法 + 投影规则，不动契约版本（`contract_version` 1.0 不变）；旧格式 fixture 不动 | T05 |
| D8 | `mapBackendLabel()` 回归两档（`地图` / `示意图`），单测同步 | T03 |
| Q1 | 不做全局悬浮「记一笔」；只做节点就地记账 | `RecordOverlay` |
| Q2 | 只删行程筛选栏的图例块；`SketchMap` 内部图例保留 | T01 / T03 |
| Q3 | 无实际数据源时不渲染该列（导出/分享/无账单读取能力一律不出现） | §3.4 |
| Q5 | 失败文案保留「在线地图暂不可用，显示示意图」；未配置/关闭只说「示意图」 | T03 |

### 1.3 运行时协议重构（本次最重要的结构改动）

**现状问题**（`packages/shared/src/renderer/runtimeProgram.ts`）：脚本是 IIFE，全部 DOM 访问走
`document.getElementById('app' | 'daylist' | 'daybar' | 'costsum' | 'costdetail' | 'costtypesum' | 'trip-map-data' | 'map')`，
事件走 `document.addEventListener('trip:filter' | 'trip:focus' | 'trip:focus-segment')`。
一个文档里只要有两个渲染器实例（`PreviewPane` 的「滑动对照」视图同时挂 2 个 `TripSurface`），
第二个实例的脚本就会把监听挂到**第一个** `#app` 上、把自己的内容写进**第一个** `#daylist`。

**新协议（单一实现，导出与宿主共用同一段脚本）**

```
runtimeProgram.ts → buildRuntimeScriptFromSource()
  (function(){ "use strict";
     <内联常量/引擎/渲染函数（不变机制）>
     function boot(root, options) { ...全部现有逻辑，DOM 访问一律 root.querySelector('#x')... 
                                   返回 { setActuals(v), setFilter(state), getState(), destroy() } }
     window.__tripRendererBoot = boot;        // 宿主的唯一入口
     var self = document.currentScript;
     if (self && !self.getAttribute('data-trip-manual')) {
       boot(document.body, null);             // 导出 HTML：自启动（布局=standalone）
     }
  })();
```

- **事件**：由 `document.dispatchEvent` 改为 `root.dispatchEvent(new CustomEvent(name, { detail, bubbles: true }))`。
  导出页的 `document.addEventListener('trip:filter')` 仍能收到（冒泡）；宿主 `TripSurface` 改为**在自己宿主元素上**监听 → 多实例零串台。
- **状态**：`boot(root, { state })` 接受初始筛选态 `{ day, cday, ctype, spot }`。
  宿主把「当前筛选态」镜像在 ref 里（由 `trip:filter` 事件更新，**不触发 React 重渲染**），
  宿主不得不重建 DOM（`data` 变化 / 版本切换 / 就地编辑提交）后，用同一份镜像态回放 → 不再「改一个字筛选就归零」。
- **幂等**：`boot()` 返回 handle；同一宿主重复 boot 前先 `destroy()`（解绑监听、断开 MutationObserver）。
- **`data-trip-manual`**：`tripRender.ts` 创建 `<script>` 时打上该属性 → 脚本不自启动，由宿主显式 `boot(host, opts)`。
- **禁止**：任何 `document.getElementById` / 全局 `document.addEventListener('trip:*')` 残留（`export-selfcontained`
  与 `production-bundle` 两个门禁用例补一条「同页两个实例互不干扰」的反证断言）。

### 1.4 行程子 tab 排版（R2 / R3 / R16 / R18）

**顺序与归属的唯一实现**：`packages/shared/src/live/index.ts` 新增

```ts
export interface DayNodesPlan {
  day_no: number;
  slots: Array<{                     // 仅包含「有内容」的时段，按 LIVE_SLOT_ORDER
    slot: LiveSlot;                  // breakfast|morning|lunch|afternoon|dinner|evening
    label: string;                   // 早餐/上午/…
    meal_slot?: MealSlot;            // 该桶的餐食（breakfast/lunch/dinner 桶才有）
    slot_key?: DaySlotKey;           // 该桶的时段正文（morning/afternoon/evening 桶才有）
    segments: string[];              // segment.id，按「提及位置」升序
    spots: string[];                 // place_key，按「提及位置」升序
  }>;
  extra: { segments: string[]; spots: string[] };  // 判不出时段的 → 「当天其他」
}

/** 归属 + 顺序算法（唯一实现）。提及位置 = 名称候选片段在时段正文里首次出现的下标。 */
export function planDayNodes(trip: TripData, dayNo: number): DayNodesPlan;
/** 位置检索：段/景点在哪个时段、以什么位置被提到（未命中返回 null）。 */
export function locateNode(trip: TripData, dayNo: number, ref: {segmentId?: string; placeKey?: string}): {slot: LiveSlot; at: number} | null;
```

- `buildLiveNodes()` **改为消费 `planDayNodes()`**（输出顺序不变，键名不变：`d{n}-meal-{slot}` / `d{n}-slot-{key}` /
  `d{n}-seg-{id}` / `d{n}-spot-{key}`），并给 `LiveNode` 增**可选** `ref`（`{slot_key?}` / `{meal_slot?}` /
  `{segment_id?}` / `{place_key?}`）与 `at?: number`（提及位置）。additive，客户端仓照常编译。
- **R18（P2）免费拿到**：桶内 `segments` / `spots` 一律按提及下标升序（未命中者排最后、保持原数据顺序），
  即「正文先写到的先出现」——这正是「按时间顺序」的确定性代理，不需要解析 `09:30`。
- **名称匹配加强**（根因级修，不是特判）：`nameFragments()` 目前**只取后缀**，所以
  「野象谷」(D4) / 「植物园」(D3) 这类「全名的前缀」永远命不中。改为 **前缀 + 后缀都取**（长度 ≥2，按长度降序打分，并列取更早时段）。
  `docs/2027春节云南行程规划.json` 里 6 个 tail 节点的成因已逐一核对（见 §7 表），数据写法补齐后 tail 应为 0。

**DOM 结构（`renderDayCards` 产出）** —— 保留全部既有选择器（宿主/测试/地图/就地编辑都依赖）：

```html
<article class="daycard" data-d="3">
  <header class="dayhd"><span class="dbadge">D3</span><h2>…</h2></header>
  <ol class="slots">                                  <!-- 保留：data-eid 锚点按位置对齐 -->
    <li class="slot meal" data-live-node="d3-meal-breakfast">
      <span class="mlab">早餐</span><p>…</p>          <!-- 保留 .meal / p -->
    </li>
    <li class="slot" data-live-node="d3-slot-morning">
      <span class="lab">上午</span>
      <div class="sbody">
        <p>…</p>                                      <!-- textHostOf() 仍取第一个 <p> -->
        <ul class="nodes">                            <!-- 归属该时段的节点 -->
          <li class="node node--seg">
            <div class="mini t-road" data-mode="road" data-segment-id="seg-3-1"
                 data-from="gz" data-to="botanicw" data-live-node="d3-seg-seg-3-1">
              <div class="top"><span class="mini-mode">公路</span><span>A → B</span></div>
              <div class="meta2">耗时：… ｜ 费用：…</div>
              <div class="how2">…</div>                <!-- R16：默认折叠（<details>） -->
            </div>
          </li>
          <li class="node node--spot">
            <span class="spot spot-link" data-key="botanic" data-live-node="d3-spot-botanic">…</span>
          </li>
        </ul>
      </div>
    </li>
    …
  </ol>
  <div class="daynote">…</div>                        <!-- 保留 -->
  <footer class="dayfoot">                            <!-- 保留容器名 -->
    <div class="footrow"><span class="footlab">其他</span><div class="spots">…</div></div>
    <div class="seglist">…mini（当天其他）…</div>
  </footer>
</article>
```

硬约束（改动时不许破）：

1. `article.daycard[data-d]`、`h2`、`.daynote`、`.spot[data-key]`、`.mini[data-segment-id][data-from][data-to][data-mode]`、
   `ol.slots > li`、`.spots`、`.dayfoot` **全部保留**（`inlineEdit.ts`、`editableAnchors.ts`、地图 `trip:focus*`、`inline-edit-*` 用例都吃这些）。
2. `ol.slots > li` 的**顺序**必须仍是 `早餐 → 上午 → 午餐 → 下午 → 晚餐 → 晚上`，与 `projection.expectedDayNodes()` 的
   `[day-title, meal(breakfast), slot(morning), meal(lunch), slot(afternoon), meal(dinner), slot(evening), note]` **逐位对齐**（现状恰好一致，新排版沿用 → `projection.ts` **不需要改**）。
3. 嵌套节点用 `<ul class="nodes"><li>`，绝不能把交通/景点做成 `ol.slots > li`（否则锚点错位）。
4. `.spots` 在**每张日卡片末尾恒存在**（哪怕为空）：它是 `inlineEdit.decorateCard()` 注入「+ 加地点」的稳定挂点；
   空的 `.spots` 无内容无高度，对导出产物零视觉影响。
5. `data-live-node` 由**渲染器**输出（值 = `buildLiveNodes` 的 key），宿主「记一笔」叠加层据此定位；
   它不参与骨架指纹（`#daylist` 子树整体被跳过，见 `contract/fingerprint.ts` 的 `DYNAMIC_CONTAINER_IDS`）。
6. R16 折叠：`how2` / `line2` / `time2` / `buy2` / `cny2` 收进 `<details class="more">`，`<summary>` 显示「方式 + 起终点 + 耗时/费用」摘要；
   默认关闭。`<details>` 内的文本仍属于 `.mini`，`trip:focus-segment` 点击热区不受影响（点 summary 不冒泡成 `.mini` 点击——见 §13 第 3 项）。

`renderSkeletonCss` 新增/调整（L2，措辞解释「为什么」）：`.sbody` / `.nodes` / `.node` / `.node--seg` / `.node--spot` / `.slot .lab` 固定宽不换行、
`.mini summary` 样式、`.node + .node` 紧凑行距、`@media (max-width:900px)` 单列与 `≤420px` 收紧（复用现有两档断点，不新增魔法数）。

### 1.5 「记一笔」整合（R5/R6/R7/R8/R19）

拆两个新文件，把 `LiveTripPage` 里已经验证过的规则原样搬过来（**不重写业务规则**），并补上 `C05` 权限判断：

- `apps/web/src/hooks/useTripRecord.ts`：`tripatlas.live.<planId>` 本地 UI 态（`current` / `modes` / `skipped` / `others`，
  **兼容读旧键**、`notes` → `others` 迁移）、`listMembers` / `listExpenses`、「按 `[nodeKey]` 前缀归集 → `byNode`；当天按 `occurred_on` 归集 → `dayTotal`」、
  `record(node, form)`（写同一条 `Expense`、备注前缀、均分、`unit_price × quantity`）、`jumpTo(node)` / `jumpToDay(dayNo)`。
- `apps/web/src/components/RecordOverlay.tsx`：DOM 叠加层 + React Portal 面板（详见 §3.3）。

叠加层为什么是「DOM 委托 + Portal」而不是 React 重画：行程 HTML 的所有权属于渲染器（红线），
宿主只能像 `inlineEdit` 那样往已挂载 DOM 上**注入自己的节点**；表单要 MUI + hooks，所以面板本体走 `createPortal` 挂到注入的锚点容器里。

**与 `inlineEdit` 共存的三条规则**（写进代码注释，别再踩）：

1. 所有注入节点带 `data-ta-overlay`；`inlineEdit.onClick` 在现有「自己注入的 UI 直接跳过」那条旁边加一条
   `if (target.closest('[data-ta-overlay]')) return;`（顺序在 `[data-ti-edit]` 判断之后、交通方式标签判断之前）。
2. 注入的按钮/小计**不得嵌套在 `.spot[data-key]` 或 `.mini[data-from][data-to]` 内部**（否则点按钮会同时触发地图 `trip:focus`）；
   一律放在 `.node` 行尾的兄弟容器 `.nodeact` 里。
3. 渲染器重画 `#daylist`（筛选 / 就地编辑提交 / 版本切换）后，叠加层用 **MutationObserver 重挂**（与 `inlineEdit` / `editableAnchors`
   同一套「断开 → 装饰 → 重连」模式，避免自触发死循环）；`openKey` 记在 React state 里，重挂后按 key 重新解析锚点，
   节点被筛掉就暂时不渲染面板（筛回来即恢复），不丢用户输入。

### 1.6 费用域：实际记账列 + 筛选一致性（R10 / R11）

见 §3.4 的数据结构与 §4 的时序图。两句话概括：

- **呈现机制**在渲染器（`renderCostDetail` / `renderCostTypeSummary` 增加可选第 4 参 `actuals`);
  **数据与文案**由 Web 宿主注入（`CostActualsColumn`）；**不注入就不渲染列** ⇒ 导出/分享零出现。
- **筛选联动单一状态**：`applyCostFilter()` 同时驱动「4 格汇总 / 明细 / 分类汇总 / 地图」；实际列由同一个函数用**当前** `actuals` 重画，
  所以「筛选后实际列不同步」这类问题在结构上不可能再出现。

---

## 2. 需求 1.4 / 1.5「过滤联动」根因（逐条定位到代码）

| 编号 | 根因 | 证据 | 症状 |
|---|---|---|---|
| **RC-1** | 运行时用**全局 ID** 寻址 + `document` 级事件。同页两个渲染器实例时，后执行者把监听挂到前者的 `#app`、把内容写进前者的 `#daylist`；前者的 `#daylist` 被别人的数据覆盖 | `runtimeProgram.ts` L155/L170/L195-210/L222-282；`PreviewPane.tsx` L189-233（「滑动对照」同时挂 2 个 `TripSurface`，`enableMap={false}` 也照挂） | **点 chip 内容不变 / 高亮与内容不一致**（草稿审核页最明显） |
| **RC-2** | 筛选态只活在运行时闭包的 `state` 里，宿主一换 `innerHTML` 就丢；宿主侧 `useTripShell` 又另存 `dayFilter/modeFilter` 一份，无人对账 | `TripSurface.tsx` L176-228（effect 依赖 `artifacts.fragment`）；`useTripShell.ts` L104-105/L201-230 | 编辑一处文字 / 切版本后筛选归零，但宿主仍以为在 D3 |
| **RC-3** | 空交集被**兜底吞掉**：地图侧 `visiblePlaces.length === 0 → visiblePlaces = places`；宿主 `filterKeys.length > 0 ? filterKeys : focusKeys`；`SketchMap` 在 `focusKeys.length === 0` 时**不收敛落点** | `runtimeProgram.ts` L777；`TripSurface.tsx` L328；`SketchMap.tsx` L112 | 筛选后地图「看起来没变」；空结果与全量长得一样 |
| **RC-4** | 费用日期**不参与**线段收敛（只有 `category` 才过滤段），且行程域/费用域共用一个 `state` 对象，两套 chip 会互相污染 | `runtimeProgram.ts` L720-779（`if (dayNo …)` 用的是行程域 `dayNo`，`costDay` 只影响落点集合） | 汇总/明细/分类汇总 与 地图 不同源一致（R10 #8） |
| **RC-5** | 费用空态缺失：明细空结果只出一行「当前筛选合计（0 项）」，分类汇总只剩合计行；`renderDayCards` 的**方式筛选**会把「D2 + 飞机」变成 0 天（也是 RC-2 的放大器） | `content.ts` L364-402 / L407-429 / L172-187 | 「点了没反应」/「不知道筛没筛」 |

**修复原则（不在症状上叠特判）**

1. 运行时按宿主根参数化（`boot(root, …)`），事件走 `root` 冒泡（§1.3）→ 根治 RC-1。
2. 筛选态**只有一个真源**（运行时）；宿主只做镜像并在重建后回放；删掉 `useTripShell` 里那份独立筛选状态（`modeFilter` 随「方式」筛选一起消失）→ 根治 RC-2。
3. 取消所有「空交集兜底」：地图/示意图/明细在空交集时给明确空态（文案见 §9），宁可为空不许假装全量 → 根治 RC-3。
4. 把「费用筛选 → 涉及日期集合」的推导**收到共享包一处**（`costFilterDays(data, {day_no, category})`），
   运行时地图、宿主 `focusKeys`、`SketchMap`、`mapAdapter.segmentMatchesFilter` **全部调用它**（现为 3 份重复实现 → 收敛）→ 根治 RC-4。
5. 明细/分类汇总补空态行；`renderDayCards` 去掉 `mode` 分支（筛选栏已无方式）→ 根治 RC-5。

---

## 3. 数据结构与接口

### 3.1 共享包 · 投影与渲染（T01）

```mermaid
classDiagram
    class TripData {
      +contract_version: "1.0"
      +renderer_version: "1.2"
      +days: ItineraryDay[]
      +places: Place[]
      +segments: Segment[]
      +meals: Record~string,Meal~
      +budget_items: BudgetItem[]
    }
    class DayNodesPlan {
      +day_no: number
      +slots: PlannedSlot[]
      +extra: {segments: string[], spots: string[]}
    }
    class PlannedSlot {
      +slot: LiveSlot
      +label: string
      +meal_slot?: MealSlot
      +slot_key?: DaySlotKey
      +segments: string[]
      +spots: string[]
    }
    class LiveNode {
      +key: string
      +day_no: number
      +kind: LiveNodeKind
      +label: string
      +text: string
      +slot?: LiveSlot
      +category?: ExpenseCategory
      +detail?: string[]
      +modes?: string[]
      +ref?: NodeRef
      +at?: number
    }
    class NodeRef {
      +slot_key?: DaySlotKey
      +meal_slot?: MealSlot
      +segment_id?: string
      +place_key?: string
    }
    class LiveProjection {
      <<module live/index.ts>>
      +LIVE_SLOT_ORDER: LiveSlot[]
      +SLOT_LABELS: Record~LiveSlot,string~
      +planDayNodes(trip, dayNo) DayNodesPlan
      +buildLiveNodes(trip) LiveNode[]
      +inferCurrentNodeKey(trip, nodes, now) string|null
    }
    class RenderContent {
      <<module renderer/content.ts>>
      +renderDayCards(ctx, data, filter?) string
      +renderCostDetail(ctx, data, filter?, actuals?) string
      +renderCostTypeSummary(ctx, data, filter?, actuals?) string
      +renderCostColgroup(withActual: boolean) string
      +renderCostThead(withActual: boolean) string
      +renderCostActualNote(actuals?) string
      +costFilterDays(data, filter) number[]|undefined
    }
    class Skeleton {
      <<module renderer/skeleton.ts>>
      +TabKey: trip|cost|stay
      +renderSkeletonCss(tabs) string
      +renderSkeleton(ctx, data, options) string
    }
    class RuntimeProgram {
      <<module renderer/runtimeProgram.ts>>
      +buildRuntimeScriptFromSource() string
      -boot(root, options) TripRuntimeHandle
    }
    class TripRuntimeHandle {
      +setActuals(actuals|null) void
      +setFilter(state) void
      +getState() TripRenderState
      +destroy() void
    }
    class TripRenderState {
      +day: number
      +cday: number
      +ctype: string
      +spot: string
    }
    TripData --> DayNodesPlan : planDayNodes 读取
    DayNodesPlan --> LiveProjection
    LiveProjection --> LiveNode : buildLiveNodes 消费 planDayNodes
    LiveNode --> NodeRef
    RenderContent --> LiveProjection : renderDayCards 复用归属/顺序
    Skeleton --> RenderContent
    RuntimeProgram --> RenderContent : 内联同一批函数
    RuntimeProgram --> TripRuntimeHandle : boot 返回
    TripRuntimeHandle --> TripRenderState
```

**类型/签名（新增或调整，其余不变）**

```ts
// packages/shared/src/live/index.ts
export const SLOT_LABELS: Readonly<Record<LiveSlot, string>>;   // 导出供运行时内联（JSON 注入）
export function planDayNodes(trip: TripData, dayNo: number): DayNodesPlan;
export interface LiveNode { /* 既有字段不变 */ ref?: NodeRef; at?: number; }

// packages/shared/src/renderer/content.ts
export interface DayFilter { day_no?: number; }                   // ← mode 删除
export interface CostFilter { day_no?: number; category?: BudgetCategory; }
/** 实际记账列（**宿主提供的描述符 + 分金额**，渲染器只做机制）。 */
export interface CostActualsColumn {
  v: 1;
  header: string;                      // 「实际记账」由宿主给
  note: string;                        // 表下口径说明，由宿主给（'' = 不渲染）
  categories: string[];                // 账单域类别集合（同名精确匹配用）
  present: boolean;                    // false → 连列都不渲染
  by_day: Record<string, number>;      // "3" → 分（当天全部类别）
  by_day_category: Record<string, number>; // "3|餐饮" → 分
}
export function renderCostDetail(ctx: RenderContext, data: TripData, filter?: CostFilter, actuals?: CostActualsColumn | null): string;
export function renderCostTypeSummary(ctx: RenderContext, data: TripData, filter?: CostFilter, actuals?: CostActualsColumn | null): string;
export function renderCostColgroup(withActual: boolean): string;
export function renderCostThead(withActual: boolean): string;
export function renderCostActualNote(actuals?: CostActualsColumn | null): string;
/** 费用筛选 → 涉及的日期集合（undefined = 未生效；[] = 交集为空）。唯一实现。 */
export function costFilterDays(data: TripData, filter: { day_no?: number; category?: string } | null): number[] | undefined;
/** 某段是否命中筛选（导出地图 / 宿主 / 示意图 / 适配器共用）。 */
export function segmentMatchesFilter(segment: {day_no: number; mode: string}, filter: {day_no?: number; mode?: string; days?: number[]} | null): boolean;

// packages/shared/src/renderer/skeleton.ts
export function renderSkeletonCss(tabs?: readonly TabKey[]): string;   // + .sbody/.nodes/.node/.more 等
// renderSkeleton 新增：<colgroup id="costcols">…、<thead id="costhead">…、<p class="tiny" id="costactualnote" hidden></p>
```

**内联清单变化**（`runtimeProgram.ts` 的 `INLINE_*`，顺序固定以保证产物确定性）：

- `INLINE_CONSTANTS` += `LIVE_SLOT_ORDER` / `SLOT_LABELS`
- `INLINE_ENGINE` += `planDayNodes`（及其引用的 `locateNode` / `nameFragments` / `mentionScore` / `bestSlot` / `stripBracket`）/
  `costFilterDays` / `segmentMatchesFilter` / `formatCents`（实际列按**分**格式化，避免任何浮点中间值）
- `INLINE_RENDERERS` += `renderCostColgroup` / `renderCostThead` / `renderCostActualNote`
- 删除 `renderLegend`（`content.ts` + `skeleton.ts` 的引用一起删，见 `AGENTS.md` §8）

> ⚠️ 内联函数只能引用「已内联的名字」与自身参数/局部变量。新增 `planDayNodes` 后必须保证它的每个自由变量都在
> `INLINE_CONSTANTS`/`INLINE_ENGINE` 名单里，否则导出 HTML 在浏览器抛 `ReferenceError`（`export-selfcontained` 门禁会红）。

### 3.2 Web 宿主 · 协议与状态（T02）

```mermaid
classDiagram
    class TripSurfaceProps {
      +data: TripData
      +styleTokens?: StyleTokenMap
      +focusKeys?: string[]
      +enableMap?: boolean
      +showMapArea?: boolean
      +hostRef?: RefObject~HTMLDivElement~
      +height?: string
      +layout?: RenderLayout
      +actuals?: CostActualsColumn|null   ← 新增
    }
    class TripSurface {
      -runtimeRef: TripRuntimeHandle|null
      -stateRef: TripRenderState
      +render() JSX.Element
    }
    class tripRender {
      <<module lib/tripRender.ts>>
      +bootTripRuntime(host, opts) TripRuntimeHandle|null
      +applyRendererFilter(host, filter) void  ← 仅 day_no
      +buildTripArtifacts(data, options) TripRenderArtifacts
      +renderTripDocumentHtml(data, options) string
      +mirrorBodyClass(host) () => void
    }
    class TripFilterDetail {
      +day_no?: number
      +cost_day_no?: number
      +category?: string
      +days?: number[]
    }
    class useTripRecord {
      +state: TripRecordState
      +byNode: Map~string,Spend~
      +dayTotal: Map~number,Spend~
      +nodes: LiveNode[]
      +record(node, form) Promise~void~
      +jumpTo(key) void
      +jumpToDay(dayNo) void
      +reload() void
    }
    class RecordOverlay {
      +hostRef
      +nodes: LiveNode[]
      +byNode: Map~string,Spend~
      +dayTotal: Map~number,Spend~
      +canRecord: boolean
      +currentKey: string|null
      +onRecord(node, form)
      +onSkip(key)
      +onMode(key, mode)
    }
    class Spend {
      +count: number
      +cents: number
    }
    TripSurface --> tripRender : bootTripRuntime / 事件订阅
    TripSurface --> TripRuntimeHandle : setActuals
    TripSurface --> TripFilterDetail
    RecordOverlay --> useTripRecord
    RecordOverlay --> TripRuntimeHandle : 只读 DOM（不改内容）
```

`TripFilterDetail`（`trip:filter` 的 detail，**去掉 `mode`**）：

```ts
export interface TripFilterDetail {
  day_no?: number;        // 行程日期
  cost_day_no?: number;   // 费用日期
  category?: string;      // 费用类型
  days?: number[];        // 费用筛选涉及的日期集合（存在即表示费用筛选生效，[] = 交集为空）
}
export function hasTripFilter(f: TripFilterDetail | null | undefined): boolean; // day_no / cost_day_no / category
```

宿主聚焦策略（修 RC-3）：`focusKeys` 只在**没有任何筛选**时才回落到 `props.focusKeys`；
筛选生效时传 `[]`（地图交给 `filter` 收敛），空交集时页面给空态而不是全量。

### 3.3 记一笔叠加层（T02）

```ts
// apps/web/src/hooks/useTripRecord.ts
export interface TripRecordState {        // = localStorage['tripatlas.live.<planId>']，兼容旧键（notes→others）
  current: string | null;
  modes: Record<string, string>;
  skipped: Record<string, boolean>;
  others: Record<string, string>;
}
export interface Spend { count: number; cents: number; }
export interface RecordForm {
  category: ExpenseCategory; amount: string; qty: string; unitPrice: string; note: string;
}
export function useTripRecord(planId: string, trip: TripData | null, canRecord: boolean): {
  state: TripRecordState; nodes: LiveNode[]; byNode: Map<string, Spend>; dayTotal: Map<number, Spend>;
  currentKey: string | null;
  record(node: LiveNode, form: RecordForm): Promise<void>;   // 写同一条 Expense（分），备注 `[nodeKey] D{n} {label} …`
  toggleSkip(key: string): void; setMode(key: string, mode: string): void; setOther(key: string, text: string): void;
  jumpTo(key: string): void; jumpToDay(dayNo: number): void;
  message: string | null; busy: boolean;
};
```

- 记账写库口径**逐字沿用** `LiveTripPage.quickRecord`（备注前缀 `[key] D2 上午 … · 出行方式 · 备注`、
  付款人=自己、参与者=全体、`equal` 均分、支付方式「未指定」、填单价则 `unit_price × quantity`）。
- `canRecord = permissions.can('C05')`：无权限时**不注入按钮**（只显示小计）——补上原页面缺的权限判断（R7）。
- 面板 DOM 约定：`.nodeact[data-ta-overlay="act"]`（按钮 + 小计）、`.ta-rec__panel[data-ta-overlay="panel"]`（Portal 容器）、
  `.ta-rec__day[data-ta-overlay="dayspend"]`（当天小计，注入 `.dayhd` 尾部）、`.ta-rec__slot[data-ta-overlay="slotspend"]`（时段小计）。
- 样式全部 `ta-rec__*` 前缀写进 `global.css`；**不新增 `<style>` 标签、不改渲染器 CSS**（与 `inlineEdit` 的注入约定一致）。

### 3.4 实际记账列（T02 数据通路 + T01 呈现）

```ts
// apps/web/src/lib/expenseActuals.ts（新）
export function buildActualsColumn(expenses: readonly Expense[] | null, dayDates: Map<number, string>): CostActualsColumn;
```

- `expenses === null`（读取失败 / 无读取能力）→ `present: false`（**不渲染列**）。
- `expenses === []`（登录态、读到了、确实还没记账）→ `present: true`，所有单元格「—」（R11 j）。
- 聚合：`by_day[day_no] = Σ amount`（分，按 `occurred_on` 匹配 `day.date`）；`by_day_category["day|category"] = Σ amount`（按 `expense.category`，
  **不按备注前缀**——实际列与预算行是类别维度，节点维度的小计属于「记一笔」）。
- `categories` = 本次账单里出现的类别集合（去重排序）；同名匹配交给渲染器（`budgetCategory ∈ categories`）。
- 金额全程**分**（整数）；渲染器用 `formatCents` 格式化（`¥1,234.56`），无 `×100`/`÷100` 浮点中间值。

**渲染器侧规则（唯一实现，`content.ts`）**

| 位置 | 取值 |
|---|---|
| 表头 | `actuals.header`（宿主给「实际记账」），插在「均价」与「情况说明」之间 |
| 日分组行 | `by_day[day_no]`，该天无账单 → 「—」 |
| 明细行 | `by_day_category[day|category]`，且需 (a) `category ∈ actuals.categories`（同名精确匹配）、(b) 该 (day, category) 在其可见分组内**第一行**；否则「—」 |
| 合计行 | 见下「合计口径」；类型为机票/当地交通 → 「—（无对应账单类别）」；空交集 → 0 且输出空态行 |
| 分类汇总 | 追加一列；同名类别 = 该类别在筛选日期范围内求和，无同名 → 「—」；合计行同「合计口径」 |
| 口径说明 | `actuals.note`，渲染进 `#costactualnote`（`hidden` 由运行时开关） |

**合计口径（写死，避免两端各算一套）**

```
scopeDays = 筛选命中的日期集合（costFilterDays(data, filter)；未生效时 = 全部有预算行的天）
if (actuals.categories 里没有 filter.category 的同名项) → 合计显示「—（无对应账单类别）」
else if (filter.category 为空)                          → 合计 = Σ by_day[d] for d in scopeDays
else                                                    → 合计 = Σ by_day_category[day|filter.category] for d in scopeDays
若该筛选下明细行为空 → 输出空态行 + 合计 0（不是「—」，R10 #10）
```

**传输（为什么不写进 DOM 脚本块）**：`TripSurface` 拿到 `runtimeRef` 后直接调 `runtimeRef.setActuals(actuals)`。
数据只活在 JS 对象里，**从不进入 HTML 字符串** → 导出/分享/沙盒预览天然零泄漏，也不需要「先塞 JSON 再读」的第二条路。

**列结构切换**：`present === true` 时运行时同时替换 `#costcols` / `#costhead`（`renderCostColgroup(true)` / `renderCostThead(true)`）与
`#costdetail` / `#costtypesum`，并给 `#costactualnote` 填文案；`present !== true` 时**一律不碰**（静态产物就是 7 列表）。

> 注：`renderCostDetail` 的源码会被内联进 `<script id="trip-renderer">`，但**产品文案（列名/口径）不在渲染器里**，
> 所以导出 HTML 的字节里连「实际记账」四个字都不会出现 —— 文本级 grep 与结构级断言都能过。

---

## 4. 程序调用流程

### 4.1 行程日期筛选 → 重绘 → 叠加层/地图/实际列同步

```mermaid
sequenceDiagram
    participant U as 用户
    participant APP as #app(渲染器 DOM)
    participant RT as 运行时实例 boot(root, state)
    participant HOST as TripSurface(宿主)
    participant OV as RecordOverlay
    participant MAP as MapView/SketchMap

    U->>APP: 点击 D2 chip（data-day=2）
    APP->>RT: click 委托（#app 上的监听）
    RT->>RT: state.day = 2; markChip('daybar', 2)
    RT->>APP: #daylist.innerHTML = renderDayCards(CTX,data,{day_no:2})
    RT->>HOST: root 冒泡 trip:filter {day_no:2, cost_day_no, category}
    HOST->>HOST: stateRef.current = detail（镜像，不 setState 重渲染）
    HOST->>MAP: filter=detail；focusKeys = 筛选生效 ? [] : props.focusKeys
    APP-->>OV: MutationObserver（#daylist 子树变化）
    OV->>APP: sync()：按 [data-live-node] 重挂 按钮/小计（重连用 key 找回锚点）
    OV->>OV: openKey 仍在 → 重新解析锚点 → createPortal 渲染面板
    U->>APP: 再点「全部日期」(data-day=0)
    RT->>APP: daylist 恢复全部日卡片
    RT->>HOST: trip:filter {}/空
    HOST->>MAP: filter={}；focusKeys=props.focusKeys（回到全程视野）
```

### 4.2 记一笔 → 账单创建 → 小计刷新

```mermaid
sequenceDiagram
    participant U as 用户
    participant OV as RecordOverlay
    participant REC as useTripRecord
    participant REPO as data/repository
    participant HOST as TripSurface
    participant RT as 运行时实例

    U->>OV: 点节点「记一笔」→ 打开 Portal 面板
    OV->>OV: togglePanel(node)：category=node.category，清空输入
    U->>OV: 金额 50 / 数量 / 单价 / 备注 → 提交
    OV->>REC: record(node, form)
    REC->>REC: cents = parseYuanToCents(amount)（或 unitPrice × qty，整数护栏）
    REC->>REPO: createExpense(planId, {...note: `[nodeKey] D2 上午 …`})
    REPO-->>REC: ok
    REC->>REPO: listExpenses(planId) → reload()
    REC-->>OV: byNode[nodeKey] = {count+1, cents+50}；dayTotal 同步
    OV->>HOST: 只更新注入的 .ta-rec__sum 文本（不重画渲染器内容）
    Note over OV,HOST: 不改 data ⇒ 不触发 innerHTML 重建 ⇒ 筛选态与面板都不丢
    U->>OV: 切到「记账」Tab → ExpenseTab 读到同一笔（同一份 Expense）
```

### 4.3 实际记账列注入 + 费用筛选联动（R10/R11）

```mermaid
sequenceDiagram
    participant U as 用户
    participant P as ItineraryTab
    participant REC as useTripRecord
    participant ACT as buildActualsColumn
    participant HOST as TripSurface
    participant RT as 运行时实例

    P->>REC: listExpenses(planId)
    REC-->>P: expenses | null(失败)
    P->>ACT: buildActualsColumn(expenses, dayDates)
    ACT-->>P: CostActualsColumn{present, header, note, categories, by_day, by_day_category}
    P->>HOST: <TripSurface actuals={column}/>
    HOST->>RT: bootTripRuntime(host,{state, actuals}) → handle
    RT->>RT: present=true → 替换 #costcols/#costhead/#costdetail/#costtypesum/#costactualnote
    U->>RT: 点费用「D2」+「餐饮」
    RT->>RT: state.cday=2; state.ctype='餐饮'
    RT->>RT: applyCostFilter(): filter={day_no:2, category:'餐饮'}
    RT->>RT: #costsum/#costdetail/#costtypesum 全部按同一 filter + 当前 actuals 重画
    RT->>HOST: trip:filter {cost_day_no:2, category:'餐饮', days: costFilterDays(...)}
    HOST->>HOST: 空交集 ⇒ days=[]（不兜底成全量）
    HOST->>HOST: focusKeys=[] + filter 交地图 → 地图给空态
```

### 4.4 就地编辑 / 拖拽 与 叠加层共存

```mermaid
sequenceDiagram
    participant U as 用户
    participant HOST as TripSurface 宿主 (#daylist)
    participant IE as inlineEdit 层
    participant OV as RecordOverlay
    participant RT as 运行时实例

    U->>HOST: 点时段正文 <p>（[data-eid=day:3:slot:morning]）
    HOST->>RT: click 冒泡（无 data-day/spot/seg 匹配 → 忽略）
    HOST->>IE: onClick：closest('[data-eid]') → 文字级 → 原地换 <input>
    U->>IE: 回车提交 → applyTextEdit → data 变
    Note over HOST: TripSurface 重建 innerHTML（fragment 变）
    HOST->>RT: boot(host,{state: stateRef.current}) ← 回放筛选态
    HOST->>HOST: annotateEditableAnchors(host,data) 重打 data-eid
    HOST-->>IE: MutationObserver → decorate（draggable / +）
    HOST-->>OV: MutationObserver → sync（按钮/小计/面板重挂）
    HOST->>IE: 点「记一笔」→ closest('[data-ta-overlay]') 命中 → 直接 return（不当文本编辑）
```

---

## 5. 文件清单

### 新增

| 路径 | 说明 |
|---|---|
| `apps/web/src/hooks/useTripRecord.ts` | 记一笔的本地 UI 态 + 账单归集 + `record()`（自 `LiveTripPage` 迁入并补 `C05`） |
| `apps/web/src/components/RecordOverlay.tsx` | DOM 叠加层（按钮/小计）+ `createPortal` 记账面板 |
| `apps/web/src/lib/expenseActuals.ts` | `buildActualsColumn()`：账单（分）→ `CostActualsColumn` |
| `docs/m11-live-merge-design.md` | 本文件 |

### 修改（要点）

| 路径 | 改动要点 |
|---|---|
| `packages/shared/src/live/index.ts` | 新增 `planDayNodes` / `locateNode` / `DayNodesPlan` / `PlannedSlot`；导出 `SLOT_LABELS`；`buildLiveNodes` 改为消费 `planDayNodes`；`LiveNode` += `ref?` / `at?`；`nameFragments` 增前缀候选；桶内按提及位置排序 |
| `packages/shared/src/renderer/content.ts` | `renderDayCards` 改为时段分组排版（`data-live-node`、`.sbody/.nodes/.node`、`<details>` 折叠、`当天其他`）；`DayFilter` 去 `mode`；`renderCostDetail`/`renderCostTypeSummary` 增 `actuals` 参数 + 空态行 + 防重复计入 + 合计口径；新增 `renderCostColgroup` / `renderCostThead` / `renderCostActualNote` / `costFilterDays` / `segmentMatchesFilter`；删除 `renderLegend` |
| `packages/shared/src/renderer/skeleton.ts` | 删 `typefrow`/`typebar`/`legend`（保留 `#dayfrow`/`#daybar`）；费用表头/列组改由 `renderCostColgroup/Thead(false)` 产出并挂 `id="costcols"/"costhead"`；新增 `<p class="tiny" id="costactualnote" hidden>`；`renderSkeletonCss` 新增排版/折叠/窄屏样式；`data-sk` 标记**不动** |
| `packages/shared/src/renderer/runtimeProgram.ts` | `boot(root, options)` 参数化（全部 `document.getElementById/querySelector` → `root.*`）；事件改 `root` 冒泡派发；`window.__tripRendererBoot`；`data-trip-manual` 自启动开关；`state.mode` 删除；`setState/getState/destroy/setActuals`；`applyCostFilter` 带上 `actuals`；`applyMapFilter` 去掉空集兜底、费用日期参与线段收敛、改用 `costFilterDays`/`segmentMatchesFilter`；内联清单同步 |
| `packages/shared/src/renderer/runtimeScript.generated.ts` | **由 `npm run build`（`gen:runtime`）重生成**，不手改 |
| `packages/shared/src/renderer/mapSketch.ts` | 头部 `地图 · N 个地点`（去 GCJ-02）；删除 `mpsvg__foot` 整行；无坐标兜底改「这条行程还没有可显示的地点。」；`aria-label="地图"` |
| `packages/shared/src/contract/version.ts` | `RENDERER_VERSION` 1.1 → 1.2（注释注明原因：骨架 CSS/shell 变更） |
| `apps/web/src/lib/tripRender.ts` | `activateTripRuntime` → `bootTripRuntime(host, {state?, actuals?})`（返回 handle）；`applyRendererFilter` 只处理 `day_no` |
| `apps/web/src/components/TripSurface.tsx` | 事件改为宿主元素级监听；`stateRef` 镜像 + 重建后回放；`actuals` prop → `handle.setActuals`；`focusKeys` 空交集不回落；`hasTripFilter` 去 `mode`；`segmentsForFilter` 委托 `segmentMatchesFilter` |
| `apps/web/src/pages/ItineraryTab.tsx` | 挂 `useTripRecord` + `RecordOverlay`；把 `actuals` 传给 `TripSurface`；工具条 + 叠加层 id/样式约定 |
| `apps/web/src/pages/PlanDetailPage.tsx` | 一级 Tab 变 3 个（默认 `itinerary`）；页头 meta 用 `mapBackendLabel()`（「地图」/「示意图」）；删 `/live` 分支 |
| `apps/web/src/router.tsx` | `/plans/:planId` → `itinerary`；`/plans/:planId/live` → `<Navigate to="itinerary" replace/>`；注释表更新 |
| `apps/web/src/lib/inlineEdit.ts` | 点击分派跳过 `[data-ta-overlay]` |
| `apps/web/src/hooks/useTripShell.ts` | 删 `modeFilter` / `setModeFilter`（方式筛选已不存在，见 `AGENTS.md` §8）；`pushFilter` 只推 `day_no` |
| `apps/web/src/lib/mapAdapter.ts` | `mapBackendLabel()` 两档（`地图` / `示意图`）；`MapFilter` 加 `cost_day_no`；`segmentMatchesFilter` 委托共享包（去重复实现） |
| `apps/web/src/components/MapView.tsx` | 5 处文案改口径（§3.10 表）；空交集不兜底（无 payload 时也给空态）；重试文案保留 |
| `apps/web/src/components/SketchMap.tsx` | 头部 `示意图 · N 个地点`（+ 聚焦名）；`aria-label="地图"`；图例保留；空态文案统一 |
| `apps/web/src/styles/global.css` | 新增 `ta-rec__*` 叠加层样式；新增通用响应式工具类（`.ta-grid2` / `.ta-tablewrap` / `.ta-filterbar` 等，§6）；`@media (max-width:900px)` 补各页栅格与顶栏 |
| `apps/web/src/lib/promptTemplate.ts` | 「口径要求」补「每天三段正文按发生顺序写全所有交通段起终点与景点名（可辨识短名即可）+ 时:分」与「三餐齐全」；`COMMON_MISTAKES` 补一条 |
| `apps/web/test/support/editHarness.tsx` | 同步 `TripShell` 去掉 `modeFilter`；`TripSurface` 新 props |
| 各页面（响应式，T04） | `ExpenseTab` / `TeamTab` / `AdminPage` / `LoginPage` / `PlanListPage` / `PlanFormPage` / `PlanProfilePage` / `ImportPage` / `DraftReviewPage` / `TemplatePage` / `SharePage` / `NotFoundPage` / `AppShell` 按 §6 清单改（无逻辑变更，只换类名与断点） |
| `README.md` / `TODO.md` | 一级 Tab 与 `/live` 兼容重定向、渲染器版本 1.2、客户端仓 `applyRendererFilter(mode)` 待清理等登记 |

### 删除

| 路径 | 说明 |
|---|---|
| `apps/web/src/pages/LiveTripPage.tsx` | 能力迁入 `useTripRecord` + `RecordOverlay`；无残留引用 |
| `packages/shared/src/renderer/content.ts` 的 `renderLegend` | 图例块已删，无调用点（先 grep 两仓 + test 确认） |

### 仓外（需同步但不在本仓）

| 位置 | 说明 |
|---|---|
| 参考数据（与本仓同级的 `docs/2027春节云南行程规划.json`） | 按 §7 表补齐 6 个 tail 节点的时段正文写法（**不改任何真实行程信息**，只把已有信息写回对应时段） |
| 客户端仓 `src/test/cross-repo-visual.test.ts` 的 `BASELINE_SHA256` | 重新生成后同步（**只改常量**，不改逻辑；客户端暂停开发） |
| 客户端仓 `scripts/verify-cross-repo.mjs` 的 `EXPECTED_BASELINE_SHA256` | 同上 |

---

## 6. 全页面响应式（R13）· 逐页清单与约定

**统一约定（写进 `global.css` 注释，全站唯一口径）**

1. 断点只有两档：`@media (max-width: 900px)`（单列）与 `@media (max-width: 420px)`（进一步收紧，375 是硬指标）。**不允许新断点**。
2. 栅格一律用类名，不写内联 `gridTemplateColumns`：`.ta-grid2`（桌面 `1fr minmax(280px,380px)`，≤900px 单列）、
   `.ta-grid-auto`（`repeat(auto-fit,minmax(260px,1fr))`）。
3. 表格一律包一层 `.ta-tablewrap{overflow-x:auto;-webkit-overflow-scrolling:touch}`；表格自身 `min-width:min(100%,540px)`
   → 窄屏在容器内横滑，**页面不溢出**（`scrollingElement.scrollWidth` 不增长）。
4. 行内 flex 有「按钮 + 文本 + 下拉」的一律 `flex-wrap:wrap`，文本侧 `min-width:0`，按钮侧 `flex:none`。
5. 页面根容器 `padding` 窄屏统一走 `--ta-gutter`（14px），不写死 16/24。
6. 触控目标 ≥40×40：自定义圆形/胶囊按钮（`.ta-chip`、`.ta-rec__act`、`.ta-board__act`）在 ≤900px 下 `min-height:34px;padding:8px 12px`。

**逐页问题点 → 改法（读码逐条核对）**

| 页面 / 组件 | 现状问题（定位） | 改法 |
|---|---|---|
| `ExpenseTab` | 根容器内联 `gridTemplateColumns:'minmax(0,1fr) minmax(280px,380px)'`（`ExpenseTab.tsx` L203-212），375px 必然超宽；账单表 6 列无横滑容器（L300-356）；筛选两个固定宽 `170/140`（L264/L279）在窄屏挤占整行 | 根容器 → `.ta-grid2`；表格包 `.ta-tablewrap`；筛选条 → `.ta-filterbar`（`width:100%;max-width:220px` 弹性） |
| `TeamTab` | 根容器 `display:grid`+`padding:16`（L252）可；**成员行 `display:flex` 无 wrap**（L320-380：昵称+chip+角色下拉 110px+移除按钮）→ 375px 溢出；分享链接行（L428-440）`code` 已 `min-width:0` OK | 成员行 `flexWrap:'wrap'` + 操作区 `.ta-rowact{flex:none;margin-left:auto}`；窄屏把「改角色」下拉降到 92px |
| `AdminPage` | 三张 6~7 列表格无横滑（L158/L213/L308）；`Tabs` 3 项在 375px 勉强；筛选/分页行 OK | 表格包 `.ta-tablewrap`；`Tabs` 加 `variant="scrollable"` |
| `LoginPage` | 根 `padding:16` + Paper `p:4`(32px)（L80/L153）→ 375px 内容区仅 279px，输入框拥挤；两 tab 按钮 `fullWidth` OK | `p:{xs:2.5,sm:4}`；根 `padding:{xs:12,sm:16}` |
| `PlanListPage` | 卡片网格 `minmax(320px,1fr)`（`global.css` L304）→ 375-28=347 OK；排序下拉固定 132px 与标题同一行 `flex-wrap:wrap` 已 OK | 无需改（复核一遍即可）；`.ta-pagehead__actions` 窄屏 `margin-left:0;width:100%` |
| `PlanFormPage` / `PlanProfilePage` | `PlanProfilePage` 三处 `gridTemplateColumns:'1fr 1fr'`（L205/L231/L250）在 375px 下方被压到 150px；`sx={{maxWidth:220}}` OK | 三处 → `.ta-grid2`（窄屏单列） |
| `ImportPage` | `maxWidth:900` + 文本域 OK；预检面板列表行可能有长文件名 | `.ta-tablewrap` 兜住预检表；长文本 `overflow-wrap:anywhere` |
| `DraftReviewPage` / `PreviewPane` | 预览区固定 `height:560`（L154）；「滑动对照」两栏 + 16px 拖条在 375px 下每栏 ~160px，靠 `overflow:hidden` 不溢出但不可读；`PreviewPane` 是 `TripSurface` **多实例**现场 | ≤900px：视图切换默认 `after`，`slider` 加「左右切换」降级按钮；预览高度 `min(560px,60vh)`；`overflow:hidden` 保底。**必须在 T02 的运行时根化之后**才多实例可用 |
| `TemplatePage` | 顶部两个控件 `sx={{width:260}}` + `flex:1,minWidth:240`（L138-152）→ 375px 换行挤压；卡片网格 `minmax(300px,1fr)`（L156）→ 347 OK | 控件 → `.ta-filterbar`（窄屏 100%）；`minWidth:240` → `min-width:0` |
| `SharePage` | `padding:24`、`maxWidth:520/420`（L70/L78）→ 窄屏可但浪费横向空间；`TripSurface` 在 `showMap=false` 时左栏吃满已 OK | 窄屏 `padding:12` |
| `NotFoundPage` | 纯文本 + 按钮，OK | 复核 |
| `AppShell` | 顶栏：`ta-brand`(18+文字) + `ta-user`(头像 26 + 名字，名字已 `display:none` 在 ≤900) + 「退出」按钮 + `actions` → 375px 接近临界；`--ta-header-h:56px` 放不下时会被压扁 | `.ta-topbar{gap:6px}`；`ta-brand` 文字在 ≤420px `max-width:96px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap`；`actions` 在 ≤900px 允许 `flex-wrap` 或收进「更多」菜单 |
| `PlanDetailPage` 页头 | `ta-detailhead__row` 已有 wrap；三级 Tab（3 个）单行可容纳；`ta-detailhead__title` 需截断而非换行 | 标题 `overflow:hidden;text-overflow:ellipsis;white-space:nowrap`；meta 允许换行 |
| 渲染器（行程/费用） | 已自带 ≤900 / ≤420 两档；新增 `.nodes/.node` 需同档样式；费用表 7→8 列要用百分比列宽 + `item/note` 换行（`table-layout:fixed` 已在） | 在 `renderSkeletonCss` 内补齐（T01） |
| 弹窗 / 抽屉 | `AiDrawer` `width:380,maxWidth:'92vw'` OK；`PlaceDetailPanel` `width:340` OK（375 下贴边）；`ExpenseForm` 栅格 `minmax(180px,1fr)` OK；`VersionSwitcher`/删除确认 `Dialog xs` OK；记账面板（新） | 记录面板在 ≤420px 全宽贴底（`position:fixed;left:0;right:0;bottom:var(--ta-tabbar-h)`）；其余复核 |

**自查方法（诚实写清局限）**：jsdom 没有布局引擎，`scrollWidth === clientWidth === 0`，
**断言 `scrollWidth ≤ clientWidth+1` 在 jsdom 里恒真、毫无意义**。因此：

- 机检只做「结构级」断言：容器是否用了 `.ta-tablewrap`、是否还残留内联固定 `gridTemplateColumns`、断点是否只有 900/420（grep + 单测）；
- 真溢出必须**人工**在 375/390/768/1024/1440 五档逐一过（Chrome DevTools 设备工具栏 + 控制台跑
  `document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth`），或引入 Playwright（本次**不引入**，避免新增依赖，见 §13 第 5 项）。

---

## 7. 源数据与模板补齐（R14 / §3.8）

`planDayNodes` 在参考数据上剩 6 个 tail 节点（已实测），逐个核对成因：

| tail 节点 | 所属天 | 为什么判不出 | 数据写法修法（不改行程事实） |
|---|---|---|---|
| `d3-seg-seg-3-1`（告庄西双景 → 植物园西门） | D3 | 上午正文写「09:30 到中科院植物园」，**没写起点**「告庄西双景」，也没写落点全名「植物园西门」 | D3 上午改为「08:00 从告庄西双景坐景区直通车出发，09:30 到植物园西门（中科院植物园，¥80 + 西区观光车 ¥50）…」 |
| `d4-seg-seg-4-1`（告庄西双景 → 野象谷景区） | D4 | 正文写「08:00 出发野象谷」，缺起点；`野象谷` 是「野象谷景区」的**前缀**，旧的「只取后缀」候选命不中 | D4 上午写「08:00 从告庄西双景打车去野象谷景区（¥58，车程 40–50 分钟）…」；**同时**改投影取前缀（§1.4），两处都改才稳 |
| `d4-spot-elephant`（野象谷景区） | D4 | 同上（景点名同因） | 同上 |
| `d5-spot-heshun`（和顺古镇景区） | D5 | 晚上正文写「到和顺古镇入住」，落点全名是「和顺古镇景区（住宿）」→ 后缀候选只有「景区/古镇景区…」，正文没有「古镇景区」 | D5 晚上写「…打车到和顺古镇景区（和顺古镇）入住…」 |
| `d8-seg-seg-8-3`（和顺 → 龙陵） | D8 | 下午正文写「包车或拼车赴芒市（1.5–2 小时）」，没写中途途经点「龙陵县」 | D8 下午写「13:00 从和顺古镇景区包车经龙陵县赴芒市（1.5–2 小时；拼车 ¥57–78/人，包车 ¥300–400/车）…」 |
| `d8-seg-seg-8-4`（龙陵 → 芒市） | D8 | 同上 | 同上 |

**模板（`promptTemplate.ts`）**

- 【口径要求】新增两条：
  - 「每天的 `slots`（上午/下午/晚上）必须**按发生顺序**写到当天**每一段交通的起点与终点名称**、以及**每一个景点名称**（用可辨识的完整名称，不要只写「出发」「前往」）；同一时段多处内容按先发生先写的顺序排列」
  - 「每天三餐齐全：`meals` 必须含 breakfast / lunch / dinner 各一条」
- 【内容要求】第 3 条改为「每日安排 days[]：… slots（上午·下午·晚上，按时间顺序写清所有段与景点）…」
- `COMMON_MISTAKES` 新增：「某天只写一段正文 / 漏写三餐 / 写成『全天自由活动』→ 交通段与景点归不进时段，会掉到『当天其他』」

**回归护栏**：把上面 4 天的写法做成**仓内**最小 fixture 放进 `packages/shared/test/live/live.test.ts`
（不引用仓外路径，`AGENTS.md` §0），断言 `planDayNodes(...).extra` 为空；
旧格式 fixture `apps/web/src/data/fixtures/reference-sample.json` **一个字都不改**。

---

## 8. 依赖包

**无新增第三方依赖**（沿用 Vite + React 18 + TypeScript 5 + MUI 5 + Tailwind 3 + Vitest 2）。
`<details>` 折叠、Portal、MutationObserver 都是平台原生能力；响应式用 CSS，不引 UI 库。
明确**不引入** Playwright / Storybook（响应式机检的替代方案见 §6 自查方法与 §13 第 5 项）。

---

## 9. 共享知识（跨文件约定，Engineer 必读）

1. **CSS 断点**：只有 `900px` / `420px` 两档；375 是硬指标；像素值集中的只有 `global.css` 的 `--ta-*` 变量。
2. **类名前缀**：渲染器 `.sbody/.nodes/.node/.more`（新增）；宿主叠加层 `ta-rec__*`；通用布局 `ta-grid2/.ta-tablewrap/.ta-filterbar/.ta-rowact`。
   **禁止**在页面里写内联 `gridTemplateColumns`（除 `1fr`）与固定 `width` 的筛选控件。
3. **data 属性**：`data-live-node`（渲染器输出，值 = `buildLiveNodes` key）、`data-ta-overlay`（宿主注入节点，`inlineEdit` 必须跳过）、
   `data-sk`（骨架标记，20 个不许动）、`data-eid`（DOM 侧锚点，仍在挂载后打）。
4. **事件**：`trip:filter` / `trip:focus` / `trip:focus-segment` / `trip:map-data` / `trip:tab`，
   **一律在宿主根元素上派发并冒泡**（`detail` 形状见 `TripFilterDetail`）；宿主在自己元素上监听，不再用 `document`。
5. **运行时只允许一个入口**：`bootTripRuntime(host, {state, actuals})`；禁止再写第二段运行时脚本或让 Web 自己画第二套表。
6. **金额**：账单域「分」、预算域「元」，永不混算；实际列以**分**注入、用 `formatCents` 展示，禁止 `×100/÷100` 浮点中间值。
7. **文案禁用词**（用户可见处，含导出与分享）：`key`/`凭证`/`密钥`/`瓦片`/`底图`/`公开瓦片`/`免 key`/`GCJ-02`/`坐标系`/高德/腾讯/AMap/SDK/初始化。
   地图只说「地图」「示意图」；失败只说「在线地图暂不可用，显示示意图」。技术细节只留在注释/README/`.env`。
8. **空态口径（新增，统一文案）**：
   行程：`当前筛选下没有行程日`（保留现有）；
   费用明细：`当前筛选下没有费用条目`；
   分类汇总：`当前筛选下没有费用类别`；
   地图：`当前筛选下没有可画的地点`。
   **任何空交集都不得回退成全量**。
9. **版本**：`contract_version` 1.0 不变；`renderer_version` 1.2；`data-fingerprint` 会变（走脚本重生成，不手改快照）。
10. **注释规范**：解释「为什么」（多实例串台、回放筛选态、防重复计入、为何不把 Expense 塞进 TripData），
    不复述代码；内联进产物的函数里尽量不写注释（字节会进用户可见 HTML 与逐字节对拍）。

---

## 10. 程序调用流程补充：宿主启动顺序

```mermaid
sequenceDiagram
    participant P as ItineraryTab
    participant H as TripSurface
    participant S as 宿主要素 .trip-render-host
    participant RT as 运行时(boot)

    P->>H: data / actuals / hostRef
    H->>H: buildTripArtifacts(data,{layout:'embedded'}) → fragment + scopedCss
    H->>S: innerHTML = fragment
    H->>H: activate：创建带 data-trip-manual 的 <script> → 注册 window.__tripRendererBoot
    H->>RT: boot(host, { state: stateRef.current, actuals })
    RT->>S: root.querySelector('#daylist') 重画；root.querySelector('#costdetail') 重画
    RT-->>H: handle { setActuals, setFilter, getState, destroy }
    H->>S: annotateEditableAnchors(host, data)
    H->>P: 把 handle 交给 RecordOverlay（通过 props/context）
    P->>H: actuals 变化 → handle.setActuals(next)（不重建 innerHTML）
    H-->>P: trip:filter（宿主元素级）→ stateRef 更新
```

---

## 11. 任务分解（5 个，按依赖排序）

> 每个任务都能独立验收；T02/T03/T04 之间**只需 T01 落地**，T02 与 T03 可在 T01 后并行。

### T01（P0）共享包：投影 + 同源排版 + 运行时根化 + 费用域机制

- **源文件**
  `packages/shared/src/live/index.ts`、`packages/shared/src/renderer/content.ts`、
  `packages/shared/src/renderer/skeleton.ts`、`packages/shared/src/renderer/runtimeProgram.ts`、
  `packages/shared/src/renderer/mapSketch.ts`、`packages/shared/src/contract/version.ts`、
  `packages/shared/src/renderer/runtimeScript.generated.ts`（生成物）
- **依赖**：无
- **要点**
  1. `planDayNodes` / `locateNode` / `DayNodesPlan`；`buildLiveNodes` 改为其消费者；桶内按提及位置排序；`nameFragments` 取前缀+后缀。
  2. `renderDayCards` 新排版（§1.4 DOM 约定）+ `data-live-node` + `<details>` 折叠 + `当天其他`；删 `mode` 分支与 `renderLegend`。
  3. `renderSkeletonCss` 新样式（`.sbody/.nodes/.node/.more`）+ 去掉 `typefrow/typebar/legend`（其余 `data-sk` 不动）
     + `renderCostColgroup/Thead(false)` + `#costcols/#costhead/#costactualnote`。
  4. `runtimeProgram.ts`：`boot(root, {state, actuals})`；事件 root 冒泡；`window.__tripRendererBoot` + `data-trip-manual`；
     `state.mode` 删除；`setActuals/setState/getState/destroy`；费用域四处（汇总/明细/分类/地图）同源；去空集兜底；
     `costFilterDays` / `segmentMatchesFilter` 收敛；内联清单补齐（含 `formatCents`、`planDayNodes` 全链依赖）。
  5. `mapSketch.ts` 文案（头/尾/兜底/aria）；`RENDERER_VERSION` → 1.2。
- **验收点**
  - `npm run build` 后 `npm run check:runtime` 通过；`npm test` 全绿（含 `export-selfcontained`、`production-bundle`、
    `runtime-script-generated`、`baseline-byte-identity` 已按脚本重生成）；
  - 新用例：同页 2 个实例互不干扰（在 `production-bundle.test.ts` 里放两份 fragment 并真实点 chip）；
  - 新用例：`planDayNodes` 对「前缀全名 / 缺起终点 / 无线索」三种写法分别归位 / 落 `extra`；
  - 新用例：费用筛选空交集 → 明细空态行 + 合计 0 + 地图不回落全量；
  - 渲染产物中搜索禁用词列表 0 命中（`mapSketch` 相关）。
- **命令**：`cd packages/shared && npm run build && npm test && npm run typecheck`

### T02（P0）Web 宿主协议 + 行程整合 + 「记一笔」+ 实际列数据通路

- **源文件**
  `apps/web/src/lib/tripRender.ts`、`apps/web/src/components/TripSurface.tsx`、
  `apps/web/src/lib/expenseActuals.ts`（新）、`apps/web/src/hooks/useTripRecord.ts`（新）、
  `apps/web/src/components/RecordOverlay.tsx`（新）、`apps/web/src/pages/ItineraryTab.tsx`、
  `apps/web/src/pages/PlanDetailPage.tsx`、`apps/web/src/router.tsx`、`apps/web/src/lib/inlineEdit.ts`、
  `apps/web/src/hooks/useTripShell.ts`、`apps/web/test/support/editHarness.tsx`、删除 `apps/web/src/pages/LiveTripPage.tsx`
- **依赖**：T01
- **要点**：§1.3 协议对接、§1.5 记一笔迁移与 `C05`、§3.4 实际列通路、§2 的 RC-2/RC-3 宿主侧修复、Tab/路由收敛。
- **验收点**
  - 真实点击 `#daybar` chip：内容/高亮/`trip:filter` 三者一致；就地编辑提交后筛选态**不丢**（回放生效）；
  - 节点「记一笔」50 元 → 节点/时段/当天小计同步；无 `C05` 时无按钮但仍显示小计；切到记账 Tab 看到同一笔；
  - 预置旧键 `tripatlas.live.<planId>`（含 `notes`）→ 跳过与出行方式仍在；
  - `/plans/:id` 与 `/plans/:id/live` 都落到 `/itinerary`；`detail-tabs` 只有 3 个；
  - 无 `actuals` 时渲染产物与「无实际列」一致；有 `actuals` 时费用表 8 列、导出/分享仍 7 列。
- **命令**：`cd apps/web && npm run typecheck && npx vitest run test/tripitinerary-filter.test.tsx test/trip-filter-linkage.test.tsx test/inline-edit-structure.test.tsx test/live-trip.test.tsx`

### T03（P0）地图与文案去技术化 + 地图/费用筛选一致性（宿主侧）

- **源文件** `apps/web/src/lib/mapAdapter.ts`、`apps/web/src/components/MapView.tsx`、`apps/web/src/components/SketchMap.tsx`
- **依赖**：T01（共享包 `costFilterDays` / `segmentMatchesFilter`）
- **要点**：§3.10 表中 6 处文案 + `mapBackendLabel()` 两档 + `MapFilter.cost_day_no` 参与收敛 + 去重复实现 + 空交集呈现空态。
- **验收点**：全站 + 导出 + 分享 grep 禁用词 0 命中；「地图」/「示意图」/「在线地图暂不可用，显示示意图」三句为全部地图可见文案；
  `map-fallback.test.tsx` 新断言通过；空交集时地图显示 `当前筛选下没有可画的地点`（不再显示全量）。
- **命令**：`cd apps/web && npx vitest run test/map-fallback.test.tsx test/map-retry.test.tsx test/qa-web/qa-map-fallback.test.tsx`
  + 手工 `grep -rn "凭证\|瓦片\|底图\|GCJ-02\|密钥\|免 key\|高德\|腾讯" apps/web/src` 复核（注释除外）

### T04（P0）全站响应式（逐页清单一遍过）

- **源文件** `apps/web/src/styles/global.css`、`ExpenseTab.tsx`、`TeamTab.tsx`、`AdminPage.tsx`、`LoginPage.tsx`、
  `PlanListPage.tsx`、`PlanFormPage.tsx`、`PlanProfilePage.tsx`、`ImportPage.tsx`、`DraftReviewPage.tsx`、
  `TemplatePage.tsx`、`SharePage.tsx`、`NotFoundPage.tsx`、`AppShell.tsx`、`components/PreviewPane.tsx`、
  `components/AiDrawer.tsx`、`components/PlaceDetailPanel.tsx`、`components/VersionSwitcher.tsx`
- **依赖**：T01（渲染器窄屏样式）；与 T02/T03 可并行（不重叠文件）
- **要点**：§6 表逐行落实；只换类名/断点，不改信息架构与文案口径；不新增断点、不引依赖。
- **验收点**：375/390/768/1024/1440 五档人工过一遍 §3.9 六条；机检：无残留内联固定 `gridTemplateColumns`、
  所有 `<table>` 外层有 `.ta-tablewrap`、断点集合 ⊆ {900,420}、主要按钮触控 ≥40×40。
- **命令**：`cd apps/web && npm run typecheck && npx vitest run test/app-e2e.test.tsx test/qa-web`（结构级断言）

### T05（P0）源数据/模板 + 测试、基线、跨仓与文档同步

- **源文件** `apps/web/src/lib/promptTemplate.ts`、仓外参考数据 `docs/2027春节云南行程规划.json`、
  `apps/web/test/*`（受影响用例）、`apps/web/test/render-baseline.test.ts`、`apps/web/src/test/__snapshots__/trip-render-reference.html`（脚本产物）、
  `packages/shared/test/**`、客户端仓 `src/test/cross-repo-visual.test.ts` + `scripts/verify-cross-repo.mjs`、`README.md`、`TODO.md`
- **依赖**：T01（必须在其后，否则基线会算旧字节）
- **要点（按序执行）**
  1. §7 数据写法 + 模板文案；
  2. 用例更新（清单见 §12）；
  3. 重生成基线：`cd packages/shared && npm run build` → `node packages/shared/scripts/render-baseline.mjs` →
     `cd apps/web && npx vite-node scripts/generate-render-baseline.ts` →
     `cd ../client && node scripts/verify-shared-render.mjs --write`；
  4. 同步常量：`apps/web/test/render-baseline.test.ts`（`BASELINE_SHA256`/`BASELINE_BYTES`）、
     `packages/shared/test/renderer/baseline-byte-identity.test.ts`（同上）、
     客户端仓 `src/test/cross-repo-visual.test.ts`（`BASELINE_SHA256`）与 `scripts/verify-cross-repo.mjs`（`EXPECTED_BASELINE_SHA256`）；
  5. 跨仓对拍：`cd client && npm run verify:cross-repo -- <平台仓根>`；
  6. 文档：`README.md`（Tab 收敛/`/live` 兼容/渲染器 1.2）、`TODO.md`（客户端仓 `applyRendererFilter` 的 `mode` 分支待其恢复开发时清理；
     附「响应式机检需真浏览器」登记）。
- **验收点**：三仓基线 sha256 一致；`qa-independent-verification` 读常量自动跟随；文档与行为无出入。
- **命令**：见上 + `cd apps/web && npm test` + `cd packages/shared && npm test && npm run check:runtime` + `cd apps/server && npm test`（未改服务端，作回归）

### 依赖图

```mermaid
graph LR
  T01[T01 共享包:投影+排版+运行时+费用机制] --> T02[T02 Web 宿主协议+行程整合+记一笔+实际列]
  T01 --> T03[T03 地图与文案去技术化]
  T01 --> T04[T04 全站响应式]
  T01 --> T05[T05 数据/模板+测试+基线+跨仓+文档]
  T02 --> T05
  T03 --> T05
  T04 --> T05
```

---

## 12. 测试与门禁计划

### 需更新（预期，属行为变化）

| 文件 | 改什么 |
|---|---|
| `apps/web/test/tripitinerary-filter.test.tsx` | 删「方式筛选」两条；改断言为「真实点击 chip → 卡片顺序为 早餐→上午→(交通/景点)→…」；补「编辑后筛选态不丢」 |
| `apps/web/test/trip-filter-linkage.test.tsx` | `segmentsForFilter` 断言保留（委托共享包）；`mode` 相关用例改为 `day_no`/`category`/`days` 组合；事件改在宿主元素上派发或改为真实点 chip |
| `apps/web/test/export-filter-linkage.test.ts`、`export-map-interactive.test.ts` | 删 `#typebar` 用法；改为 `#daybar` + `#costdaybar`/`#costtypebar`；新增「费用日期也收敛线段」断言 |
| `apps/web/test/trip-spot-linkage.test.tsx`、`share-linkage.test.tsx` | 同上（若引用 `#typebar`/图例） |
| `apps/web/test/live-trip.test.tsx` | 重写为 `useTripRecord` + `RecordOverlay`（节点小计三级、跳过/出行方式持久化、`C05` 门禁） |
| `apps/web/test/qa-web/qa-independent-verification.test.tsx` | QA-E「在路上」段改为行程子 tab 的时段排版断言 |
| `apps/web/test/qa-web/qa-same-source-render.test.tsx` | `toContain('不含任何密钥')` → 断言导出地图**不含**该行；`#typebar` 断言改 `#daybar`；补「导出产物不含实际记账列/字样」 |
| `apps/web/test/map-fallback.test.tsx` / `qa-web/qa-map-fallback.test.tsx` / `map-retry.test.tsx` | `mapBackendLabel()` → `'示意图'` / `'地图'`；`/在线底图加载失败/` → `/在线地图暂不可用/` |
| `apps/web/test/render-baseline.test.ts` | 常量重生成（不手改） |
| `apps/web/test/qa-web/*`（detail-tabs 相关 3 个） | 断言 3 个 Tab；默认落点 `/itinerary` |
| `packages/shared/test/renderer/renderer.test.ts` | G 组：日期筛选保留并改断言；方式筛选两条删除；新增排版顺序断言 |
| `packages/shared/test/renderer/stable-ids.test.ts` | 「点日期 chip 重画」保留；新增「嵌套 `.nodes` 不影响 `ol.slots > li` 锚点对齐」 |
| `packages/shared/test/renderer/production-bundle.test.ts` | 增「双实例」与「实际列注入」用例 |
| `packages/shared/test/renderer/export-selfcontained.test.ts` | 新增「内联名单齐全（`planDayNodes`/`costFilterDays`/`formatCents` 无 ReferenceError）」 |
| `packages/shared/test/renderer/baseline-byte-identity.test.ts` | 常量重生成 |
| `packages/shared/test/live/live.test.ts` | `planDayNodes` 归属/顺序/前缀命中/`extra` 用例 + §7 的仓内 fixture |
| `packages/shared/test/contract/fingerprint.test.ts` | `RENDERER_VERSION` → `'1.2'` |
| 客户端仓 `src/test/cross-repo-visual.test.ts` | 仅 `BASELINE_SHA256` 常量 |

### 需新增

| 文件 | 覆盖 |
|---|---|
| `apps/web/test/record-overlay.test.tsx` | 记一笔叠加层：筛选后仍可用、面板不丢输入、节点小计三级、与 inlineEdit 点击不冲突 |
| `apps/web/test/expense-actuals.test.ts` | `buildActualsColumn` 聚合（分/同名/防重复/空/无权限）+ 与渲染器输出的列值对拍 |
| `apps/web/test/cost-filter-consistency.test.tsx` | R10 的 11 条：4 格 / 明细 / 分类汇总 / 地图四处同源；空交集 0 与空态；组合筛选不互相覆盖 |
| `apps/web/test/qa-web/qa-map-copy.test.ts` | 禁用词表 grep（全站 + 导出 + 分享） |
| `apps/web/test/responsive-structure.test.ts` | 结构级：无内联固定栅格、表格均有 `.ta-tablewrap`、断点集合收敛 |

### 门禁命令（交付前跑一遍）

```bash
cd packages/shared && npm run build && npm test && npm run typecheck && npm run check:runtime
cd apps/web && npm run typecheck && npm test
cd apps/server && npm run typecheck && npm run lint && npm test   # 未改服务端，仅回归
cd ../client && npm run verify:cross-repo -- ../platform          # 跨仓基线对拍
```

---

## 13. 风险与待确认事项

| # | 事项 | 风险 | 推荐默认（本设计已按此写） |
|---|---|---|---|
| 1 | **Q7 结论**：不加显式时段字段，靠投影 + 数据写法 | 数据写法没写全时仍会落「当天其他」（表现为「顺序不对」），要靠模板约束 | 采纳本方案；`planDayNodes` 提供 `extra`，前端明确分组，**绝不猜测归属** |
| 2 | **`renderer_version` 1.1 → 1.2** | 与 PRD Non-Goals「不改骨架指纹」有文字张力；旧导出文件仍自洽（自身 declared 与复算一致），但「同一版本一个指纹」的口径会破 | 按 `contract/version.ts` 的既定判定规则 bump 到 1.2；`contract_version` 保持 1.0。若主理人坚持不 bump，需接受同版本双指纹 |
| 3 | **`<details>` 折叠与 `trip:focus-segment` 点击** | 点 `<summary>` 会冒泡成 `.mini` 点击 → 可能「展开折叠的同时把地图聚焦过去」 | 在运行时点击分派里对 `ev.target.closest('summary')` 提前 return（不进 `trip:focus-segment`） |
| 4 | **实际列的字样是否允许出现在导出 HTML 的 `<script>`** | 若渲染器内置文案，导出字节会含「实际记账」→ 文本级 grep 验收会红 | 已规避：列名与口径说明**由宿主注入**（`CostActualsColumn.header/note`），导出字节零出现 |
| 5 | **响应式无法在 jsdom 机检** | 只有人工五档过一遍，回归靠自觉 | 机检只做结构级断言 + §6 的人工清单；不引入 Playwright（新增依赖需单独评审） |
| 6 | **`.spots` 恒存在（空容器）作为 `+` 注入点** | 会多一个空 `div`（导出产物 +约 40 字节/天） | 采纳；替代方案（给 `inlineEdit.decorateCard` 换挂点）需要再引一个新类名，收益更低 |
| 7 | **客户端仓 `applyRendererFilter({mode})` 静默失效**（`#typebar` 已不存在） | 客户端暂停开发，属已知遗留 | 不改客户端源码（只改基线常量）；在平台仓 `TODO.md` 登记，待其恢复开发时清理 |

---

## 14. 附：为什么不是「在症状处打补丁」

自检（对应 `AGENTS.md` §8）：

- RC-1/RC-2/RC-3/RC-4 **不是**加开关或加特判，而是把运行时从「全局寻址 + 闭包内状态 + 3 份重复的筛选推导」
  改成「按宿主根寻址 + 可回放状态 + 共享包一份推导」。
- 「方式」筛选是**删除**（产品决定），连同 `useTripShell.modeFilter`、`renderLegend`、`DayFilter.mode` 一起清干净，不留死分支。
- 实际记账列没有在 Web 端另画一张表（否掉 PRD 的替代方案 B），而是给渲染器加一条**数据驱动的可选列**，
  机制在共享包、数据与文案在宿主 → 同源红线不破、零泄漏、无第二套实现。
- 新行程排版没有在 Web 端重画时间线，而是把「归属 + 顺序」抽成 `planDayNodes()` 一个实现，`buildLiveNodes` 与 `renderDayCards` 都消费它。
