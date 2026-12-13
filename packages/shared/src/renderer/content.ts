/**
 * 渲染内容函数（**唯一一份实现**）。
 * ---------------------------------------------------------------
 * 【同源渲染原则（推荐方案与理由 原则 1）】
 * 本文件是**唯一**的渲染实现：
 * - Node 端：`renderTripHtml()` 调用这些函数，产出静态 HTML（App 内 `dangerouslySetInnerHTML` 挂载）；
 * - 浏览器端：导出的 HTML 内联同一批函数的源码（`Function.prototype.toString()`），
 *   由运行时脚本在用户改动数据区 JSON 后**重新渲染**。
 * 两端跑的是**同一份代码**，因此"App 里看到的"必然等于"AI 侧预览的"。
 *
 * 【自包含约束】
 * 每个函数只能引用：自身参数、局部变量、以及下列"运行时作用域内声明"的自由变量：
 *   `escapeHtml` / `formatYuan` / `avgOf` / `perPerson` / `budgetItemAvg` /
 *   `summarizeBudget` / `filterBudgetItems`
 * 这些自由变量由 `../runtime.ts` 在浏览器端统一定义（值来自同一份真源）。
 */

import type {
  BudgetCategory,
  Place,
  Segment,
  SegmentMode,
  TripData,
} from '../types/index.js';
import { escapeHtml, formatYuan } from './format.js';
// 这三个函数在渲染器运行时脚本里以"自由变量"形式被内联（同一份实现），此处显式导入。
import { budgetItemAvg, filterBudgetItems, summarizeBudget } from '../budget/index.js';
import type { RenderContext } from './context.js';

/** 行程 Tab 的筛选条件。 */
export interface DayFilter {
  /** 只看某一天。 */
  day_no?: number;
  /** 只看某种交通方式。 */
  mode?: SegmentMode;
}

/** 费用 Tab 的筛选条件。 */
export interface CostFilter {
  /** 只看某一天。 */
  day_no?: number;
  /** 只看某个类别。 */
  category?: BudgetCategory;
}

/**
 * 建立 key → 地点 的索引。
 *
 * ⚠️ 本函数会被**内联**进导出 HTML 的运行时脚本（见 `../runtime.ts`），
 * 因此必须导出，且不得引用任何未内联的模块级标识符。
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
 * ⚠️ 本函数会被**内联**进导出 HTML 的运行时脚本（见 `../runtime.ts`），
 * 因此必须导出，且不得引用任何未内联的模块级标识符。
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
 * 渲染图例（交通方式配色说明）。
 */
export function renderLegend(ctx: RenderContext): string {
  const items = ctx.segmentModeOrder
    .map(
      (mode) =>
        `<span class="lg"><i class="sw" style="background:var(--${mode})"></i>${escapeHtml(
          ctx.segmentModeLabels[mode],
        )}</span>`,
    )
    .join('');
  return items;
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
 * 渲染行程日卡片列表（行程 Tab 的主体）。
 */
export function renderDayCards(ctx: RenderContext, data: TripData, filter?: DayFilter): string {
  const placeMap = indexPlaces(data);
  const days = data.days.filter((day) => {
    if (filter !== undefined && filter.day_no !== undefined && day.day_no !== filter.day_no) {
      return false;
    }
    // 方式筛选同样要收敛「下面展示的具体行程」：没有该方式交通段的日子
    // 与这个筛选无关，继续列出来只会让人以为筛选没生效。
    if (filter !== undefined && filter.mode !== undefined) {
      return data.segments.some(
        (segment) => segment.day_no === day.day_no && segment.mode === filter.mode,
      );
    }
    return true;
  });
  if (days.length === 0) return '<p class="tiny">当前筛选下没有行程日</p>';

  const cards: string[] = [];
  for (const day of days) {
    const items: string[] = [];

    // 餐食与三段安排交错（早 → 上午 → 午 → 下午 → 晚 → 晚上）
    const mealBySlot: Record<string, string> = {};
    for (const mealId of day.meal_ids ?? []) {
      const meal = data.meals[mealId];
      if (meal) mealBySlot[meal.slot] = meal.text;
    }
    for (const slotKey of ctx.daySlotOrder) {
      const mealSlot = ctx.daySlotToMealSlot[slotKey];
      const mealText = mealSlot ? mealBySlot[mealSlot] : undefined;
      if (mealText && mealSlot) {
        items.push(
          `<li class="slot meal"><span class="mlab">${escapeHtml(
            ctx.mealSlotLabels[mealSlot] ?? mealSlot,
          )}</span><p>${escapeHtml(mealText)}</p></li>`,
        );
      }
      const text = day.slots[slotKey];
      if (text) {
        items.push(
          `<li class="slot"><span class="lab">${escapeHtml(
            ctx.daySlotLabels[slotKey] ?? slotKey,
          )}</span><p>${escapeHtml(text)}</p></li>`,
        );
      }
    }

    const spots = day.place_keys
      .map((key) => {
        const place = placeMap[key];
        const name = place ? place.name : key;
        const rating = data.ratings[key];
        if (!rating) {
          return `<span class="spot spot-link" data-key="${escapeHtml(place ? place.key : key)}" role="button" tabindex="0">${escapeHtml(name)}</span>`;
        }
        const skipClass = rating.verdict === '可跳过' ? ' skip' : '';
        const score = rating.score ? `<i class="st">★${escapeHtml(rating.score)}</i>` : '';
        const verdict = rating.verdict ? `<i class="vd">${escapeHtml(rating.verdict)}</i>` : '';
        return `<span class="spot spot-link${skipClass}" data-key="${escapeHtml(place ? place.key : key)}" role="button" tabindex="0" title="${escapeHtml(
          [
            rating.score ? `口碑 ★${rating.score}` : '',
            rating.platform ?? '',
            rating.verdict ?? '',
            rating.duration ? `建议 ${rating.duration}` : '',
            rating.ticket ?? '',
            rating.evidence ?? '',
          ]
            .filter((part) => part !== '')
            .join('｜'),
        )}">${escapeHtml(name)}${score}${verdict}</span>`;
      })
      .join('');

    const daySegments = data.segments.filter((segment) => {
      if (segment.day_no !== day.day_no) return false;
      if (filter === undefined || filter.mode === undefined) return true;
      return segment.mode === filter.mode;
    });

    let segHtml = '';
    if (daySegments.length > 0) {
      const minis = daySegments
        .map((segment) => {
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
          return (
            `<div class="mini t-${segment.mode}" data-mode="${segment.mode}"` +
            ` data-segment-id="${escapeHtml(segment.id)}"` +
            ` data-from="${escapeHtml(segment.from_key)}" data-to="${escapeHtml(segment.to_key)}">` +
            `<div class="top"><span class="mini-mode">${escapeHtml(
              ctx.segmentModeLabels[segment.mode] ?? segment.mode,
            )}</span><span>${escapeHtml(fromName)} → ${escapeHtml(toName)}</span></div>` +
            `<div class="meta2">${metaParts.join(' ｜ ')}</div>` +
            how +
            transitOf(data, segment) +
            alert +
            `</div>`
          );
        })
        .join('');
      segHtml =
        `<div class="daysegs"><div class="segfold">当日交通 ${daySegments.length} 段</div>` +
        `<div class="seglist open">${minis}</div></div>`;
    }

    const note = day.note ? `<div class="daynote">${escapeHtml(day.note)}</div>` : '';

    cards.push(
      `<article class="daycard" data-d="${day.day_no}">` +
        `<header class="dayhd"><span class="dbadge">D${day.day_no}</span><h2>${escapeHtml(
          day.title,
        )}</h2></header>` +
        `<ol class="slots">${items.join('')}</ol>` +
        note +
        `<footer class="dayfoot"><div class="footrow"><span class="footlab">看点</span>` +
        `<div class="spots">${spots}</div></div></footer>` +
        segHtml +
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
 * 渲染费用明细表体（按天分组）。
 */
export function renderCostDetail(ctx: RenderContext, data: TripData, filter?: CostFilter): string {
  const rows = filterBudgetItems(data.budget_items, {
    ...(filter?.day_no !== undefined ? { day_no: filter.day_no } : {}),
    ...(filter?.category !== undefined ? { category: filter.category } : {}),
  });
  const dayTitle: Record<number, string> = {};
  for (const day of data.days) dayTitle[day.day_no] = day.title;

  const html: string[] = [];
  let lastDay = -1;
  for (const row of rows) {
    if (row.day_no !== lastDay) {
      lastDay = row.day_no;
      const title = dayTitle[row.day_no] ?? '';
      const shortTitle = title.split(' · ')[0] ?? title;
      html.push(
        `<tr class="daygrp"><td colspan="7">D${row.day_no}${
          shortTitle ? ` · ${escapeHtml(shortTitle)}` : ''
        }</td></tr>`,
      );
    }
    html.push(
      `<tr><td>D${row.day_no}</td><td>${escapeHtml(row.category)}</td>` +
        `<td class="item">${escapeHtml(row.item)}</td>` +
        `<td>${formatYuan(row.low)}</td><td>${formatYuan(row.high)}</td>` +
        `<td>${formatYuan(budgetItemAvg(row))}</td>` +
        `<td class="note">${escapeHtml(row.note ?? '')}</td></tr>`,
    );
  }

  const summary = summarizeBudget(rows, data.meta.travelers);
  html.push(
    `<tr class="sum"><td colspan="3">当前筛选合计（${rows.length} 项）</td>` +
      `<td>${formatYuan(summary.low)}</td><td>${formatYuan(summary.high)}</td>` +
      `<td>${formatYuan(summary.avg)}</td>` +
      `<td class="note">人均 ${formatYuan(summary.per_person)}</td></tr>`,
  );
  return html.join('');
}

/**
 * 渲染分类汇总表体。
 */
export function renderCostTypeSummary(
  ctx: RenderContext,
  data: TripData,
  filter?: CostFilter,
): string {
  const rows = filterBudgetItems(data.budget_items, {
    ...(filter?.day_no !== undefined ? { day_no: filter.day_no } : {}),
    ...(filter?.category !== undefined ? { category: filter.category } : {}),
  });
  const summary = summarizeBudget(rows, data.meta.travelers);
  const html = summary.by_category
    .map(
      (row) =>
        `<tr><td>${escapeHtml(row.category)}</td><td>${formatYuan(row.low)}</td>` +
        `<td>${formatYuan(row.high)}</td><td>${formatYuan(row.avg)}</td></tr>`,
    )
    .join('');
  return (
    html +
    `<tr class="sum"><td>合计</td><td>${formatYuan(summary.low)}</td>` +
    `<td>${formatYuan(summary.high)}</td><td>${formatYuan(summary.avg)}</td></tr>`
  );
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
