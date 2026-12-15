/**
 * 渲染内容函数（**唯一一份实现**）。
 * ---------------------------------------------------------------
 * 【同源渲染原则】
 * 本文件是**唯一**的渲染实现：
 * - Node 端：`renderTripHtml` 调用这些函数，产出静态 HTML（App 内 `dangerouslySetInnerHTML` 挂载）；
 * - 浏览器端：导出的 HTML 内联同一批函数的源码，由运行时脚本在用户改动数据区 JSON 后
 * **重新渲染**；Web 宿主（`TripSurface`）跑的是同一段脚本。
 * 两端跑的是**同一份代码**，因此"App 里看到的"必然等于"AI 侧预览的"。
 *
 * 【自包含约束】
 * 每个函数只能引用：自身参数、局部变量、以及运行时作用域内声明的自由变量
 * （`escapeHtml` / `formatYuan` / `assertIntegerAmount` / `avgOf` / `perPerson` /
 * `budgetItemAvg` / `summarizeBudget` / `summarizeBudgetByCategory` /
 * `filterBudgetItems` / `worldXY` + `../live` 的投影函数）。
 * 新增内联函数时**必须**同步 `runtimeProgram.ts` 的 `INLINE_RENDERERS`，
 * 否则浏览器端会 ReferenceError（回归用例见 `test/renderer/export-selfcontained.test.ts`）。
 *
 * 【日卡片排版】
 * 一天的正文按「早餐 → 上午 → 午餐 → 下午 → 晚餐 → 晚上」展开，交通段与景点
 * 插入它们所属的时段（归属由 `../live` 的 `planDayNodes` 判定，导出页、Web、App 共用）；
 * 判不出时段的落到「当天其他」。空时段不渲染。
 */

import type { BudgetCategory, Place, Segment, SegmentMode, TripData } from '../types/index.js';
import { escapeHtml, formatYuan } from './format.js';
// 金额展示口径只有 money 一份实现（`¥1,234` / `¥1,234.50`）。
import { formatCents } from '../money/index.js';
// 这三个函数在渲染器运行时脚本里以"自由变量"形式被内联（同一份实现），此处显式导入。
import { budgetItemAvg, filterBudgetItems, summarizeBudget } from '../budget/index.js';
// 节点投影与时段字典：导出 HTML 的运行时也会内联它们（见 runtimeProgram.ts）。
import {
  LIVE_OTHER_LABEL,
  LIVE_SLOT_LABELS,
  LIVE_SLOT_ORDER,
  planDayNodes,
  type LiveNode,
} from '../live/index.js';
import type { RenderContext } from './context.js';

/**
 * 行程子 Tab 的筛选条件。
 *
 * 【为什么没有 `mode`】需求明确「筛选栏去掉方式」，方式筛选连同图例一起去掉；
 * 留着字段只会让宿主以为还能按方式筛（点了没反应）。
 */
export interface DayFilter {
  /** 只看某一天。 */
  day_no?: number;
}

/** 费用 Tab 的筛选条件。 */
export interface CostFilter {
  /** 只看某一天。 */
  day_no?: number;
  /** 只看某个类别。 */
  category?: BudgetCategory;
}

/**
 * 费用明细「实际记账」列的数据（**宿主注入**）。
 *
 * 【为什么由宿主给，而不是渲染器自己取】
 * 实际支出是账单域（`Expense`，分），**不进 `TripData`**、不进分享 DTO。
 * 渲染器只能消费 `TripData`，因此这一列的数据走「宿主注入描述符 + 渲染器
 * 统一渲染机制」：列名与口径说明也由宿主提供 —— 导出 HTML / 分享页的宿主
 * 拿不到账单，自然连这些字样都不会出现在产物里。
 *
 * 【金额单位】全部是**分**（账单域单位）；渲染时经 `formatCents` 先换算再格式化，
 * 不做任何浮点中间运算。
 */
export interface CostActuals {
  /** 列名（宿主提供，例如「实际记账」）。 */
  header: string;
  /** 表下的口径说明（宿主提供；空串则不渲染）。 */
  note: string;
  /** 账单里实际出现过的类别（同名精确匹配用；空数组 = 一条账单都没有）。 */
  categories: string[];
  /** 日（第几天）→ 当天全部账单合计（分，不按类别过滤）。 */
  by_day: Record<string, number>;
  /** `日|类别` → 该（日, 类别）的实际金额（分）。键形如 `"3|餐饮"`。 */
  by_day_category: Record<string, number>;
}

/**
 * 建立 key → 地点 的索引。
 *
 * ⚠️ 本函数会被**内联**进导出 HTML 的运行时脚本，因此必须导出，
 * 且不得引用任何未内联的模块级标识符。
 */
export function indexPlaces(data: TripData): Record<string, Place> {
  const map: Record<string, Place> = {};
  for (const place of data.places) {
    map[place.key] = place;
  }
  return map;
}

/**
 * 取某段交通对应的公交/班线明细。
 *
 * ⚠️ 本函数会被**内联**进导出 HTML 的运行时脚本，因此必须导出。
 */
export function transitOf(data: TripData, segment: Segment): string {
  const detail = data.transit_details[`${segment.day_no}|${segment.from_key}>${segment.to_key}`];
  if (!detail) return '';
  const parts: string[] = [];
  if (detail.line) parts.push(`<div class="line2"><b>线路/班次</b>：${escapeHtml(detail.line)}</div>`);
  if (detail.first_last) {
    parts.push(`<div class="time2"><b>首末班</b>：${escapeHtml(detail.first_last)}</div>`);
  }
  if (detail.ticket_channel) {
    parts.push(`<div class="buy2"><b>购票/预约</b>：${escapeHtml(detail.ticket_channel)}</div>`);
  }
  return parts.join('');
}

/**
 * 渲染总览 KPI 网格。
 */
export function renderKpis(ctx: RenderContext, data: TripData): string {
  const kpis = data.overview.kpis;
  if (kpis.length === 0) return '';
  return kpis
    .map((kpi) => {
      const hint = kpi.hint ? ` · ${escapeHtml(kpi.hint)}` : '';
      return `<div class="kpi"><b>${escapeHtml(kpi.value)}</b><span>${escapeHtml(kpi.label)}${hint}</span></div>`;
    })
    .join('');
}

/**
 * 渲染路线条（起点 → 各地 → 返回）。
 */
export function renderRouteBar(ctx: RenderContext, data: TripData): string {
  const nodes = data.overview.route;
  if (nodes.length === 0) return '';
  return nodes
    .map((node) => `<span class="rn rn-${node.kind}">${escapeHtml(node.name)}</span>`)
    .join('<i>→</i>');
}

/**
 * 渲染决策说明。
 */
export function renderDecisions(ctx: RenderContext, data: TripData): string {
  const decisions = data.overview.decisions;
  if (decisions.length === 0) return '';
  return `<ul class="decisions">${decisions
    .map((text) => `<li>${escapeHtml(text)}</li>`)
    .join('')}</ul>`;
}

/**
 * 渲染住宿分站卡。
 */
export function renderStayList(ctx: RenderContext, data: TripData): string {
  if (data.stays.length === 0) return '<p class="tiny">暂无住宿安排</p>';
  return data.stays
    .map((stay) => {
      const rows: string[] = [];
      if (stay.area) rows.push(`<div class="stayrow"><b>推荐片区</b><div>${escapeHtml(stay.area)}</div></div>`);
      if (stay.price_range) {
        rows.push(`<div class="stayrow"><b>参考价/晚</b><div>${escapeHtml(stay.price_range)}</div></div>`);
      }
      if (stay.reason) {
        rows.push(`<div class="stayrow"><b>选择理由</b><div>${escapeHtml(stay.reason)}</div></div>`);
      }
      if (stay.hotels && stay.hotels.length > 0) {
        rows.push(
          `<div class="stayrow"><b>参考住宿</b><div>${escapeHtml(stay.hotels.join('、'))}</div></div>`,
        );
      }
      return `<div class="staycard"><div class="stayhd">${escapeHtml(stay.city)} ${stay.nights} 晚</div>${rows.join('')}</div>`;
    })
    .join('');
}

/**
 * 渲染特别提醒列表。
 */
export function renderReminderList(ctx: RenderContext, data: TripData): string {
  if (data.reminders.length === 0) return '<p class="tiny">暂无特别提醒</p>';
  return `<ul class="tips">${data.reminders
    .map(
      (reminder) =>
        `<li><b>${escapeHtml(reminder.category)}：</b>${escapeHtml(reminder.content)}</li>`,
    )
    .join('')}</ul>`;
}

/**
 * 渲染一个景点 chip（`.spot[data-key]` 是地图联动与就地编辑的锚点）。
 *
 * ⚠️ 本函数会被**内联**进导出 HTML 的运行时脚本，因此必须导出。
 *
 * @param data 行程数据
 * @param key 地点 key
 */
export function spotHtml(data: TripData, key: string): string {
  const place = data.places.find((item) => item.key === key);
  const name = place ? place.name : key;
  const rating = data.ratings[key];
  if (!rating) {
    return `<span class="spot spot-link" data-key="${escapeHtml(key)}" role="button" tabindex="0">${escapeHtml(name)}</span>`;
  }
  const skipClass = rating.verdict === '可跳过' ? ' skip' : '';
  const score = rating.score ? `<i class="st">★${escapeHtml(rating.score)}</i>` : '';
  const verdict = rating.verdict ? `<i class="vd">${escapeHtml(rating.verdict)}</i>` : '';
  const title = [
    rating.score ? `口碑 ★${rating.score}` : '',
    rating.platform ?? '',
    rating.verdict ?? '',
    rating.duration ? `建议 ${rating.duration}` : '',
    rating.ticket ?? '',
    rating.evidence ?? '',
  ]
    .filter((part) => part !== '')
    .join('｜');
  return (
    `<span class="spot spot-link${skipClass}" data-key="${escapeHtml(key)}" role="button" tabindex="0" title="${escapeHtml(title)}">` +
    `${escapeHtml(name)}${score}${verdict}</span>`
  );
}

/**
 * 渲染一条交通段（`.mini[data-from][data-to]` 是地图联动与就地编辑的锚点）。
 *
 * `怎么坐 / 班线 / 提醒` 折进 `<details>`：长段默认收起，行高稳定（需求 1.7）。
 * 耗时与费用留在摘要行（扫一眼就知道这一趟多久、多少钱）。
 *
 * ⚠️ 本函数会被**内联**进导出 HTML 的运行时脚本，因此必须导出。
 *
 * @param ctx 渲染上下文
 * @param data 行程数据
 * @param segment 交通段
 */
export function segmentHtml(ctx: RenderContext, data: TripData, segment: Segment): string {
  const placeMap = indexPlaces(data);
  const from = placeMap[segment.from_key];
  const to = placeMap[segment.to_key];
  const fromName = from ? from.name : segment.from_key;
  const toName = to ? to.name : segment.to_key;
  const metaParts: string[] = [];
  if (segment.duration) metaParts.push(`耗时：${escapeHtml(segment.duration)}`);
  if (segment.cost_text) metaParts.push(`费用：${escapeHtml(segment.cost_text)}`);
  const how = segment.how ? `<div class="how2"><b>怎么坐</b>：${escapeHtml(segment.how)}</div>` : '';
  const alert = segment.alert
    ? `<div class="cny2"><b>特别提醒</b>：${escapeHtml(segment.alert)}</div>`
    : '';
  const more = how + transitOf(data, segment) + alert;
  return (
    `<div class="mini t-${segment.mode}" data-mode="${segment.mode}"` +
    ` data-segment-id="${escapeHtml(segment.id)}"` +
    ` data-from="${escapeHtml(segment.from_key)}" data-to="${escapeHtml(segment.to_key)}">` +
    `<div class="top"><span class="mini-mode">${escapeHtml(
      ctx.segmentModeLabels[segment.mode] ?? segment.mode,
    )}</span><span>${escapeHtml(fromName)} → ${escapeHtml(toName)}</span></div>` +
    `<div class="meta2">${metaParts.join(' ｜ ')}</div>` +
    (more === '' ? '' : `<details class="more2"><summary>怎么坐 / 提醒</summary>${more}</details>`) +
    `</div>`
  );
}

/**
 * 渲染一个节点（时段正文 / 交通段 / 景点）。
 *
 * 每个节点都带 `data-live-node`：宿主的「记一笔」叠加层按它挂按钮与小计，
 * 因此筛选重画后重新挂载即可自愈（不需要宿主自己维护节点列表）。
 *
 * ⚠️ 本函数会被**内联**进导出 HTML 的运行时脚本，因此必须导出。
 *
 * @param ctx 渲染上下文
 * @param data 行程数据
 * @param node 投影后的节点
 * @param hideLabel 时段标题已展示同一名称时隐藏节点重复标签
 */
export function renderLiveNode(
  ctx: RenderContext,
  data: TripData,
  node: LiveNode,
  hideLabel = false,
): string {
  const detail = node.detail ?? [];
  if (node.kind === 'spot') {
    const ref = node.ref ?? '';
    const placeKey = ref.indexOf('place:') === 0 ? ref.slice('place:'.length) : node.text;
    const more =
      detail.length === 0
        ? ''
        : `<details class="more2"><summary>详情</summary><ul class="livedetail">${detail
            .map((line) => `<li>${escapeHtml(line)}</li>`)
            .join('')}</ul></details>`;
    return (
      `<li class="livenode sub" data-live-node="${escapeHtml(node.key)}" data-kind="spot">` +
      `<div class="noderow">${spotHtml(data, placeKey)}${more}</div>` +
      `</li>`
    );
  }
  if (node.kind === 'segment') {
    const ref = node.ref ?? '';
    const segments = data.segments.filter((item) => `segment:${item.id}` === ref);
    const segment = segments.length > 0 ? segments[0] : undefined;
    return (
      `<li class="livenode sub" data-live-node="${escapeHtml(node.key)}" data-kind="segment">` +
      `<div class="noderow">${segment ? segmentHtml(ctx, data, segment) : escapeHtml(node.text)}</div>` +
      `</li>`
    );
  }
  const leadClass = node.kind === 'meal' ? 'lead meal' : 'lead';
  return (
    `<li class="livenode ${leadClass}" data-live-node="${escapeHtml(node.key)}" data-kind="${node.kind}">` +
    `<div class="noderow">` +
    (hideLabel ? '' : `<span class="nodelab">${escapeHtml(node.label)}</span>`) +
    `<div class="livebody"><p>${escapeHtml(node.text)}</p></div>` +
    `</div>` +
    (detail.length === 0
      ? ''
      : `<ul class="livedetail">${detail.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>`) +
    `</li>`
  );
}

/**
 * 把某天的节点按「时段分组」（空时段不出现；末组可能是「当天其他」）。
 *
 * ⚠️ 本函数会被**内联**进导出 HTML 的运行时脚本，因此必须导出。
 *
 * @param nodes 当天节点（`planDayNodes` 的产物）
 */
export function groupDayNodes(
  nodes: readonly LiveNode[],
): Array<{ slot: string; label: string; nodes: LiveNode[] }> {
  const groups: Array<{ slot: string; label: string; nodes: LiveNode[] }> = [];
  for (const slot of LIVE_SLOT_ORDER) {
    const items = nodes.filter((node) => node.slot === slot);
    if (items.length > 0) groups.push({ slot, label: LIVE_SLOT_LABELS[slot], nodes: items });
  }
  const loose = nodes.filter((node) => node.slot === undefined);
  if (loose.length > 0) groups.push({ slot: 'other', label: LIVE_OTHER_LABEL, nodes: loose });
  return groups;
}

/**
 * 渲染行程日卡片列表（行程子 Tab 的主体：时段 → 节点的时间顺序排版）。
 *
 * @param ctx 渲染上下文
 * @param data 行程数据
 * @param filter 日期筛选（只保留指定一天）
 */
export function renderDayCards(ctx: RenderContext, data: TripData, filter?: DayFilter): string {
  const days = data.days.filter((day) => {
    if (filter !== undefined && filter.day_no !== undefined && day.day_no !== filter.day_no) {
      return false;
    }
    return true;
  });
  if (days.length === 0) return '<p class="tiny">当前筛选下没有行程日</p>';

  const cards: string[] = [];
  for (const day of days) {
    const nodes = planDayNodes(data, day);
    const groups = groupDayNodes(nodes);
    const groupHtml = groups
      .map((group) => {
        const items = group.nodes
          .map((node) => {
            const hideLabel =
              node.kind !== 'spot' && node.kind !== 'segment' && node.label === group.label;
            return renderLiveNode(ctx, data, node, hideLabel);
          })
          .join('');
        return (
          `<li class="livegrp" data-live-group="${escapeHtml(group.slot)}">` +
          `<div class="livegrphead"><span class="lab">${escapeHtml(group.label)}</span>` +
          `<span class="grpsum" data-live-group-sum="${escapeHtml(group.slot)}"></span></div>` +
          `<ul class="livenodes">${items}</ul>` +
          `</li>`
        );
      })
      .join('');
    const note = day.note ? `<div class="daynote">${escapeHtml(day.note)}</div>` : '';
    cards.push(
      `<article class="daycard" data-d="${day.day_no}">` +
        `<header class="dayhd"><span class="dbadge">D${day.day_no}</span><h2>${escapeHtml(
          day.title,
        )}</h2></header>` +
        `<ol class="slots">${groupHtml}</ol>` +
        note +
        `<footer class="dayfoot"><span class="daysum" data-live-day-sum></span></footer>` +
        `</article>`,
    );
  }
  return cards.join('');
}

/** 地图点击看板的展示模型（字段名刻意中性，宿主只负责摆放，不重画内容）。 */
export interface PlaceCard {
  title: string;
  lines: string[];
  link?: { label: string; href: string };
}

/**
 * 构建地图点击看板的内容（**唯一一份实现**）。
 *
 * 导出 HTML 的运行时与 App 内的 MapView 都消费这个函数的结果：
 * 前者生成 InfoWindow，后者以纯文本节点摆放，宿主不直接读行程正文字段。
 *
 * @param data 行程数据（唯一真源）
 * @param key 地点 key
 */
export function buildPlaceCard(data: TripData, key: string): PlaceCard {
  const place = data.places.find((item) => item.key === key);
  if (!place) return { title: '', lines: [] };
  const info = data.place_infos[key];
  const rating = data.ratings[key];
  const lines: string[] = [];
  const ratingParts: string[] = [];
  if (rating?.score) ratingParts.push(`口碑 ★${rating.score}`);
  if (rating?.verdict) ratingParts.push(rating.verdict);
  if (rating?.duration) ratingParts.push(`建议 ${rating.duration}`);
  if (ratingParts.length > 0) lines.push(ratingParts.join(' · '));
  if (info?.desc) lines.push(info.desc);
  if (info?.food) lines.push(`吃什么：${info.food}`);
  if (info?.ticket_note) lines.push(`票务：${info.ticket_note}`);
  return {
    title: place.name,
    lines,
    ...(info?.guide_url ? { link: { label: '详细攻略 ↗', href: info.guide_url } } : {}),
  };
}

/**
 * 渲染费用汇总（4 个格子：节俭合计 / 舒适合计 / 预计均价 / 人均）。
 */
export function renderCostSummary(ctx: RenderContext, data: TripData, filter?: CostFilter): string {
  const rows = filterBudgetItems(data.budget_items, {
    ...(filter?.day_no !== undefined ? { day_no: filter.day_no } : {}),
    ...(filter?.category !== undefined ? { category: filter.category } : {}),
  });
  const summary = summarizeBudget(rows, data.meta.travelers);
  const cells: Array<[string, string]> = [
    [formatYuan(summary.low), '节俭合计'],
    [formatYuan(summary.high), '舒适合计'],
    [formatYuan(summary.avg), '预计均价'],
    [formatYuan(summary.per_person), `人均（÷${summary.travelers}）`],
  ];
  return cells
    .map(([value, label]) => `<div><b>${escapeHtml(value)}</b><span>${escapeHtml(label)}</span></div>`)
    .join('');
}

/**
 * 当前筛选下的日期集合（费用筛选「日期 ∩ 类型」的唯一推导实现）。
 *
 * 【为什么收进渲染器】筛选 chip 在渲染器里（导出 HTML 与 Web 共用），
 * 地图（宿主）需要同一套「哪些天还在筛选里」——各写一份必然漂移：
 * 明细是三行、地图却画五天的路段。
 *
 * @param data 行程数据
 * @param filter 费用筛选（日期 / 类型，取交集）
 * @returns 命中的行程日（顺序按 `data.days`）
 */
export function costFilterDays(data: TripData, filter?: CostFilter): number[] {
  const rows = filterBudgetItems(data.budget_items, {
    ...(filter?.day_no !== undefined ? { day_no: filter.day_no } : {}),
    ...(filter?.category !== undefined ? { category: filter.category } : {}),
  });
  const hit: Record<string, boolean> = {};
  for (const row of rows) hit[String(row.day_no)] = true;
  const out: number[] = [];
  for (const day of data.days) {
    if (hit[String(day.day_no)]) out.push(day.day_no);
  }
  return out;
}

/**
 * 预算累计行的当前筛选实际金额（分）；无同名类别时返回 `undefined`。
 *
 * ⚠️ 本函数会被**内联**进导出 HTML 的运行时脚本，因此必须导出。
 *
 * @param actuals 宿主注入的实际数据
 * @param dayNo 行程日
 * @param category 预算类别
 */
export function actualOfUnit(actuals: CostActuals, dayNo: number, category: string): number | undefined {
  if (actuals.categories.indexOf(category) < 0) return undefined;
  const value = actuals.by_day_category[`${dayNo}|${category}`];
  return value === undefined ? undefined : value;
}

/**
 * 某类别在给定日期范围内的实际金额（分）；没有同名类别或范围内没有账单 → `undefined`。
 *
 * @param actuals 宿主注入的实际数据
 * @param days 日期范围（第几天）
 * @param category 预算类别
 */
export function actualOfCategoryInDays(
  actuals: CostActuals,
  days: readonly number[],
  category: string,
): number | undefined {
  if (actuals.categories.indexOf(category) < 0) return undefined;
  let sum = 0;
  let hit = false;
  for (const dayNo of days) {
    const value = actuals.by_day_category[`${dayNo}|${category}`];
    if (value === undefined) continue;
    hit = true;
    sum += value;
  }
  return hit ? sum : undefined;
}

/**
 * 合计行「实际记账」单元格的文案（明细 / 分类汇总共用同一套口径）。
 *
 * @param actuals 实际数据
 * @param rowCount 当前筛选下可见预算行数（0 = 空交集）
 * @param matched 是否有同名类别命中
 * @param sum 已累计的实际金额（分）
 * @param filterCategory 当前选中的费用类型（空串/undefined = 全部）
 */
export function actualTotalText(
  actuals: CostActuals,
  rowCount: number,
  matched: boolean,
  sum: number,
  filterCategory?: string,
): string {
  if (rowCount === 0) return formatCents(0);
  if (filterCategory && actuals.categories.indexOf(filterCategory) < 0) {
    // 一条账单都没有时按「无实际数据」显示「—」；有账单但类别对不上
    // （机票 / 当地交通）明确写出原因，避免 ¥0 被误读成「没花钱」。
    return actuals.categories.length === 0 ? '—' : '—（无对应账单类别）';
  }
  return matched ? formatCents(sum) : '—';
}

/**
 * 表头行（列数随是否有实际数据变化）。
 *
 * @param actuals 实际数据（缺省 → 不渲染该列）
 */
export function renderCostHead(actuals?: CostActuals): string {
  const head = actuals ? `<th>${escapeHtml(actuals.header)}</th>` : '';
  return (
    `<tr><th>日期</th><th>类型</th><th>费用项目</th><th>节俭</th><th>舒适</th><th>均价</th>` +
    `${head}<th>情况说明</th></tr>`
  );
}

/**
 * `colgroup`（列宽百分比；有实际列时把「情况说明」让出一份）。
 *
 * @param actuals 实际数据（缺省 → 6 列）
 */
export function renderCostColgroup(actuals?: CostActuals): string {
  // 只产出 `<col>`：外层 `<colgroup id="costcols">` 属于骨架；
  // 运行时替换的是 `#costcols` 的 innerHTML，再包一层 `<colgroup>` 会被浏览器丢掉。
  return actuals
    ? `<col style="width:8%"><col style="width:11%"><col style="width:20%"><col style="width:8%"><col style="width:8%"><col style="width:8%"><col style="width:9%"><col style="width:28%">`
    : `<col style="width:9%"><col style="width:12%"><col style="width:21%"><col style="width:9%"><col style="width:9%"><col style="width:9%"><col style="width:31%">`;
}

/**
 * 表下口径说明（**文案由宿主提供**）。
 *
 * @param actuals 实际数据（缺省 → 空串）
 */
export function renderCostActualNote(actuals?: CostActuals): string {
  if (!actuals || actuals.note === '') return '';
  return `<p class="tiny" data-testid="cost-actual-note">${escapeHtml(actuals.note)}</p>`;
}

/**
 * 渲染费用明细表体（按天分组）。
 *
 * @param ctx 渲染上下文
 * @param data 行程数据
 * @param filter 日期 / 类型筛选（取交集）
 * @param actuals 宿主注入的实际记账数据（缺省 → 不渲染该列，导出/分享走这条路）
 */
export function renderCostDetail(
  ctx: RenderContext,
  data: TripData,
  filter?: CostFilter,
  actuals?: CostActuals,
): string {
  const rows = filterBudgetItems(data.budget_items, {
    ...(filter?.day_no !== undefined ? { day_no: filter.day_no } : {}),
    ...(filter?.category !== undefined ? { category: filter.category } : {}),
  });
  const dayTitle: Record<number, string> = {};
  for (const day of data.days) dayTitle[day.day_no] = day.title;

  const cols = actuals ? 8 : 7;
  const html: string[] = [];
  let lastDay = -1;
  /** 已经出现过实际金额的（日, 类别）—— 同一组只有第一行显示，避免重复计入。 */
  const shownUnit: Record<string, boolean> = {};
  /** 当前筛选范围内的实际合计（分）= 可见明细里各（日, 类别）实际金额之和。 */
  let actualSum = 0;
  let actualMatched = false;
  for (const row of rows) {
    if (row.day_no !== lastDay) {
      lastDay = row.day_no;
      const title = dayTitle[row.day_no] ?? '';
      const shortTitle = title.split(' · ')[0] ?? title;
      let dayCell = '';
      if (actuals) {
        const dayTotal = actuals.by_day[String(row.day_no)];
        dayCell = ` · 当天实际 ${dayTotal === undefined ? '—' : formatCents(dayTotal)}`;
      }
      html.push(
        `<tr class="daygrp"><td colspan="${cols}">D${row.day_no}${
          shortTitle ? ` · ${escapeHtml(shortTitle)}` : ''
        }${dayCell}</td></tr>`,
      );
    }
    let actualCell = '';
    if (actuals) {
      const unitKey = `${row.day_no}|${row.category}`;
      const value = actualOfUnit(actuals, row.day_no, row.category);
      if (shownUnit[unitKey] === true || value === undefined) {
        actualCell = `<td class="act">—</td>`;
      } else {
        shownUnit[unitKey] = true;
        actualMatched = true;
        actualSum += value;
        actualCell = `<td class="act">${formatCents(value)}</td>`;
      }
    }
    html.push(
      `<tr><td>D${row.day_no}</td><td>${escapeHtml(row.category)}</td>` +
        `<td class="item">${escapeHtml(row.item)}</td>` +
        `<td>${formatYuan(row.low)}</td><td>${formatYuan(row.high)}</td>` +
        `<td>${formatYuan(budgetItemAvg(row))}</td>` +
        actualCell +
        `<td class="note">${escapeHtml(row.note ?? '')}</td></tr>`,
    );
  }

  if (rows.length === 0) {
    html.push(
      `<tr class="empty"><td colspan="${cols}">当前筛选下没有费用条目</td></tr>`,
    );
  }

  const summary = summarizeBudget(rows, data.meta.travelers);
  let totalCell = '';
  if (actuals) {
    totalCell = `<td class="act">${actualTotalText(
      actuals,
      rows.length,
      actualMatched,
      actualSum,
      filter?.category,
    )}</td>`;
  }
  html.push(
    `<tr class="sum"><td colspan="3">当前筛选合计（${rows.length} 项）</td>` +
      `<td>${formatYuan(summary.low)}</td><td>${formatYuan(summary.high)}</td>` +
      `<td>${formatYuan(summary.avg)}</td>` +
      totalCell +
      `<td class="note">人均 ${formatYuan(summary.per_person)}</td></tr>`,
  );
  return html.join('');
}

/**
 * 渲染分类汇总表体。
 *
 * @param ctx 渲染上下文
 * @param data 行程数据
 * @param filter 日期 / 类型筛选
 * @param actuals 宿主注入的实际记账数据（缺省 → 不渲染该列）
 */
export function renderCostTypeSummary(
  ctx: RenderContext,
  data: TripData,
  filter?: CostFilter,
  actuals?: CostActuals,
): string {
  const rows = filterBudgetItems(data.budget_items, {
    ...(filter?.day_no !== undefined ? { day_no: filter.day_no } : {}),
    ...(filter?.category !== undefined ? { category: filter.category } : {}),
  });
  const summary = summarizeBudget(rows, data.meta.travelers);
  const scopeDays = costFilterDays(data, filter);
  let categorySum = 0;
  let categoryMatched = false;
  const html = summary.by_category
    .map((row) => {
      let actualCell = '';
      if (actuals) {
        const value = actualOfCategoryInDays(actuals, scopeDays, row.category);
        if (value !== undefined) {
          categoryMatched = true;
          categorySum += value;
        }
        actualCell = `<td class="act">${value === undefined ? '—' : formatCents(value)}</td>`;
      }
      return (
        `<tr><td>${escapeHtml(row.category)}</td><td>${formatYuan(row.low)}</td>` +
        `<td>${formatYuan(row.high)}</td><td>${formatYuan(row.avg)}</td>${actualCell}</tr>`
      );
    })
    .join('');
  let totalCell = '';
  if (actuals) {
    totalCell = `<td class="act">${actualTotalText(
      actuals,
      rows.length,
      categoryMatched,
      categorySum,
      filter?.category,
    )}</td>`;
  }
  return (
    html +
    `<tr class="sum"><td>合计</td><td>${formatYuan(summary.low)}</td>` +
    `<td>${formatYuan(summary.high)}</td><td>${formatYuan(summary.avg)}</td>${totalCell}</tr>`
  );
}

/**
 * 分类汇总表的表头行。
 *
 * @param actuals 实际数据（缺省 → 不渲染该列）
 */
export function renderCostTypeHead(actuals?: CostActuals): string {
  const head = actuals ? `<th>${escapeHtml(actuals.header)}</th>` : '';
  return `<tr><th>类型</th><th>节俭合计</th><th>舒适合计</th><th>预计均价</th>${head}</tr>`;
}

/**
 * 渲染"计费口径"说明条（费用 Tab 顶部）。
 */
export function renderCostScope(ctx: RenderContext, data: TripData): string {
  const travelers = data.meta.travelers;
  return (
    `计费口径：共 <b>${travelers} 人</b>；机票 / 门票 / 餐饮 / 当地交通按 ${travelers} 人计；` +
    `住宿按整间计价（<b>不随人数翻倍</b>）。此处为<b>预算估算</b>，非实际支出。`
  );
}

/**
 * 筛选条件是否保留某段交通（地图与降级示意图共用同一套口径）。
 *
 * @param segment 交通段
 * @param filter 筛选条件
 */
export function segmentMatchesFilter(
  segment: { day_no: number; mode: SegmentMode | string },
  filter: { day_no?: number; mode?: string; days?: number[] } | null | undefined,
): boolean {
  if (!filter) return true;
  const byDay = typeof filter.day_no === 'number' && filter.day_no > 0;
  const byMode = typeof filter.mode === 'string' && filter.mode !== '';
  const hasDays = Array.isArray(filter.days);
  if (!byDay && !byMode && !hasDays) return true;
  if (byDay && segment.day_no !== filter.day_no) return false;
  if (byMode && segment.mode !== filter.mode) return false;
  if (hasDays) {
    const days = filter.days ?? [];
    if (days.indexOf(segment.day_no) < 0) return false;
  }
  return true;
}
