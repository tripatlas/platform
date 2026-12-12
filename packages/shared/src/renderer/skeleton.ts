/**
 * 渲染骨架（HTML 结构 + CSS）。
 * ---------------------------------------------------------------
 * 骨架是**受保护的 L2 层**：AI 只能改数据与样式令牌（CSS 变量），不能改骨架。
 * 骨架上的 `data-sk="<id>"` 标记是**骨架指纹**的计算依据（见 `../contract/fingerprint.ts`）：
 * 任何一个标记被删除/改名，导入时都会立刻被发现并降级到 P2 通道。
 */

import type { TripData } from '../types/index.js';
import type { StyleTokenMap } from '../styles/tokens.js';
import { tokensToDeclarations } from '../styles/tokens.js';import type { RenderContext } from './context.js';
import {
  renderCostDetail,
  renderCostScope,
  renderCostSummary,
  renderCostTypeSummary,
  renderDayCards,
  renderDecisions,
  renderKpis,
  renderLegend,
  renderReminderList,
  renderRouteBar,
  renderStayList,
} from './content.js';
import { escapeHtml } from './format.js';

/** 渲染出的三个 Tab。 */
export type TabKey = 'trip' | 'cost' | 'stay';

/** 全部 Tab（默认顺序）。 */
export const ALL_TABS: readonly TabKey[] = ['trip', 'cost', 'stay'] as const;

/**
 * 渲染器固定 CSS（L2 层，**不含** `:root` 令牌块）。
 *
 * 约定：
 * - 配色一律走 CSS 变量（L3 令牌层），AI 改变量即可换肤；
 * - Tab 切换用 **radio + CSS** 实现（无 JS 也能切），保证 React 挂载场景可用；
 * - 折叠态用 `body.collapsed`（同时提供 `:has(#collapse-toggle:checked)` 无 JS 兜底）；
 * - ≤900px 竖向堆叠：侧栏在上、地图在下。
 *
 * 该 CSS 属于**受保护的 L2 层**：AI 不得修改（指纹会立刻发现）。
 */
export function renderSkeletonCss(tabs: readonly TabKey[] = ALL_TABS): string {
  const tabRules = tabs
    .map((tab) => {
      const key = tab === 'trip' ? 'trip' : tab === 'cost' ? 'cost' : 'stay';
      return (
        `#tab-${key}:checked~.panel[data-panel="${key}"]{display:block}\n` +
        `#tab-${key}:checked~.sidehead .tab[for="tab-${key}"]{color:var(--accent);background:var(--soft);box-shadow:inset 0 -2px 0 var(--accent)}`
      );
    })
    .join('\n');

  return `
*{box-sizing:border-box}
html,body{margin:0;padding:0;height:100%;font-family:-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;font-size:13px;color:var(--ink);background:var(--bg)}
#app{display:flex;height:100vh;width:100%}

/* 左侧栏与吸顶头部 */
#side{width:var(--side-width);flex:none;height:100vh;overflow-y:auto;background:var(--bg);border-right:1px solid var(--line);scrollbar-width:thin}
.sidehead{position:sticky;top:0;z-index:20;background:var(--card);padding:9px 42px 6px 18px;border-bottom:1px solid var(--line);box-shadow:0 2px 10px rgba(15,23,42,.05)}
#sidetoggle{position:absolute;top:8px;right:10px;z-index:2;border:1px solid var(--line);background:var(--card);color:var(--accent);font-size:11px;font-weight:700;border-radius:6px;padding:3px 8px;cursor:pointer;line-height:1.4;font-family:inherit}
#sidetoggle:hover{background:var(--soft);border-color:var(--accent-line)}
body.collapsed #side{width:var(--side-width-collapsed)}
body.collapsed .sidehead{padding:10px 4px;display:flex;flex-direction:column;align-items:center}
body.collapsed .sidehead>*:not(#sidetoggle){display:none}
body.collapsed #side>.panel[data-panel]{display:none}
body.collapsed #sidetoggle{position:static;writing-mode:vertical-rl;padding:10px 3px;letter-spacing:3px;border-radius:8px}
body:has(#collapse-toggle:checked) #side{width:var(--side-width-collapsed)}
body:has(#collapse-toggle:checked) #side>.panel[data-panel]{display:none}
h1{font-size:16px;margin:0 0 2px;font-weight:700;letter-spacing:.2px;line-height:1.3}
.sub{color:var(--sub);font-size:10px;margin:0;line-height:1.4;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:5px;margin:10px 0 4px}
.kpi{background:var(--soft);border-radius:7px;padding:5px 7px;min-width:0}
.kpi b{display:block;color:var(--accent);font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kpi span{display:block;font-size:9.5px;color:var(--body-ink);line-height:1.35;margin-top:1px}
.tabsrow{display:flex;align-items:center;gap:8px;border-bottom:1px solid var(--line);margin:0 0 6px}
.tabs{flex:1;min-width:0;display:flex;gap:3px;border-bottom:0;margin:0}
.tab{flex:1;border:0;border-radius:7px 7px 0 0;padding:5px 2px;background:transparent;color:var(--sub);font-size:12px;font-weight:600;white-space:nowrap;text-align:center;cursor:pointer}
.tab:hover{color:var(--accent);background:var(--bg)}
.tab.on{color:var(--accent);background:var(--soft);box-shadow:inset 0 -2px 0 var(--accent)}
.tabstate{position:absolute;width:0;height:0;opacity:0;pointer-events:none}
.frow{display:flex;align-items:center;gap:7px;margin-bottom:4px;flex-wrap:wrap}
.frow.hidden{display:none}
.flab{flex:none;width:26px;font-size:10px;color:var(--muted);font-weight:700}
.chips{display:flex;flex-wrap:wrap;gap:4px;flex:1;min-width:0;padding:1px 0}
.chips button{flex:none;padding:3px 9px;font-size:10.5px;border-radius:999px;border:1px solid var(--line);background:var(--card);color:var(--body-ink);cursor:pointer;font-family:inherit}
.chips button:hover{border-color:var(--accent);color:var(--accent)}
.chips button.on{background:var(--accent);border-color:var(--accent);color:var(--card)}
.legend{display:none;flex-wrap:wrap;gap:4px 9px;margin-top:5px}
.legend.on{display:flex}
.lg{font-size:10px;color:var(--sub);white-space:nowrap}
.sw{display:inline-block;width:12px;height:3px;vertical-align:middle;margin-right:4px;border-radius:2px}

/* 分区面板 */
.panel{display:none;padding:0 18px 40px}
${tabRules}
.secttl{font-size:13px;font-weight:700;margin:16px 0 9px;padding-left:9px;border-left:3px solid var(--accent);line-height:1.4}
.tiny{font-size:10.5px;color:var(--sub);line-height:1.65;margin:6px 2px 0}

/* 行程：路线概览 + 时间线卡片 */
.routecard{background:var(--card);border:1px solid var(--line);border-radius:11px;padding:11px 13px;margin:14px 0 4px}
.routebar{font-size:11.5px;color:var(--warn-ink);line-height:1.7;font-weight:600}
.routebar i{font-style:normal;color:var(--accent);margin:0 5px;font-weight:700}
.rn{color:var(--accent);font-weight:700}
.rn-home{color:var(--sub)}
.decisions{margin:7px 0 0;padding-left:18px;font-size:11px;color:var(--accent);line-height:1.75}
.daycard{background:var(--card);border:1px solid var(--line);border-radius:12px;margin-top:12px;padding:12px 14px}
.dayhd{display:flex;align-items:center;gap:9px;margin-bottom:7px}
.dbadge{flex:none;background:var(--accent);color:var(--card);border-radius:6px;padding:3px 8px;font-size:11px;font-weight:700}
.dayhd h2{font-size:13px;margin:0;font-weight:700;line-height:1.45}
.slots{list-style:none;margin:0;padding:0}
.slot{display:flex;gap:10px;font-size:11.5px;line-height:1.7;padding:5px 0}
.slot+.slot{border-top:1px dashed var(--line)}
.slot .lab{flex:none;width:30px;color:var(--accent);font-weight:700}
.slot p{margin:0;color:var(--body-ink);flex:1;min-width:0}
.slot.meal{background:var(--warn);border-radius:7px;padding:5px 7px;margin:4px 0}
.slot.meal p{color:var(--warn-ink)}
.slot .mlab{flex:none;width:30px;color:var(--city);font-weight:700;font-size:11px}
.daynote{margin-top:7px;padding:6px 8px;background:var(--soft);border-radius:7px;font-size:10.5px;color:var(--body-ink);line-height:1.6}
.dayfoot{margin-top:9px;padding-top:8px;border-top:1px dashed var(--line)}
.footrow{display:flex;gap:8px;font-size:11px;line-height:1.7;margin-top:3px}
.footlab{flex:none;width:30px;color:var(--muted);font-weight:700}
.footrow>div{flex:1;min-width:0;color:var(--body-ink)}
.spots{display:flex;flex-wrap:wrap;gap:4px}
.spot{font-size:10.5px;border:1px solid var(--soft-line);background:var(--soft);border-radius:6px;padding:1px 7px;color:var(--accent)}
.spot .st{font-style:normal;color:var(--city);font-size:9.5px;margin-left:3px;font-weight:700}
.spot .vd{font-style:normal;color:var(--sub);font-size:9.5px;margin-left:3px}
.spot.skip{color:var(--muted);border-color:var(--line);background:var(--bg)}
.spot.skip .st{color:var(--muted)}
.daysegs{margin-top:9px;padding-top:7px;border-top:1px dashed var(--line)}
.segfold{font-size:11px;font-weight:700;color:var(--accent);padding:1px 0}
.seglist{margin-top:6px}
.mini{--c:var(--city);display:block;background:var(--card);border:1px solid var(--line);border-left:3px solid var(--c);border-radius:8px;padding:6px 8px;margin-bottom:5px}
.mini .top{display:flex;align-items:center;gap:6px;font-size:10.5px;line-height:1.5;color:var(--ink);font-weight:600}
.mini .mini-mode{flex:none;font-size:9px;font-weight:700;color:var(--card);background:var(--c);border-radius:999px;padding:1px 6px}
.mini .meta2{font-size:10px;color:var(--sub);margin-top:3px;line-height:1.5}
.mini .how2{font-size:10px;color:var(--body-ink);margin-top:3px;line-height:1.55}
.mini .line2{font-size:10px;color:var(--body-ink);margin-top:3px;line-height:1.55}
.mini .line2 b,.mini .how2 b{color:var(--accent)}
.mini .time2{font-size:10px;color:var(--warn-ink);margin-top:3px;line-height:1.55}
.mini .time2 b{color:var(--city)}
.mini .buy2{font-size:10px;color:var(--accent);background:var(--soft);border-radius:5px;padding:3px 6px;margin-top:3px;line-height:1.55}
.mini .buy2 b{color:var(--accent)}
.mini .cny2{font-size:10px;color:var(--warn-ink);background:var(--warn);border-radius:5px;padding:3px 6px;margin-top:3px;line-height:1.55}
.t-air{--c:var(--air)}.t-road{--c:var(--road)}.t-city{--c:var(--city)}.t-walk{--c:var(--walk)}.t-within{--c:var(--within)}

/* 费用：侧栏内自适应、数字列对齐 */
.tablewrap{border:1px solid var(--line);border-radius:10px;background:var(--card);margin-bottom:8px;overflow:hidden}
table{border-collapse:collapse;width:100%;table-layout:fixed;font-size:10.5px;font-variant-numeric:tabular-nums}
th,td{padding:7px 6px;border-bottom:1px solid var(--line);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
thead th{background:var(--bg);color:var(--body-ink);font-weight:700;text-align:right}
th:first-child,td:first-child{text-align:left}
th:not(:first-child),td:not(:first-child){text-align:right}
tbody tr:last-child td{border-bottom:0}
tr.sum td{background:var(--warn);color:var(--warn-ink);font-weight:700}
tr.daygrp td{background:var(--soft);color:var(--accent);font-weight:700;font-size:10px;letter-spacing:.2px;text-align:left}
.scope{background:var(--warn);border:1px solid var(--warn-ink);border-radius:9px;padding:8px 10px;font-size:10.5px;color:var(--warn-ink);line-height:1.75;margin:12px 0 6px}
.costsum{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin:10px 0 4px}
.costsum>div{background:var(--soft);border-radius:8px;padding:7px 3px;text-align:center;min-width:0}
.costsum b{display:block;color:var(--accent);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.costsum span{display:block;font-size:9.5px;color:var(--body-ink);margin-top:2px}
.costtable{table-layout:fixed;font-size:9.5px}
.costtable th,.costtable td{padding:5px 4px}
.costtable td.item,.costtable td.note{white-space:normal;line-height:1.5;overflow-wrap:anywhere}
.costtable td.note{text-align:left;color:var(--body-ink)}

/* 总览与提醒 */
.staycard{background:var(--card);border:1px solid var(--line);border-radius:11px;padding:10px 12px;margin-bottom:8px}
.stayhd{font-size:12.5px;font-weight:700;color:var(--accent);margin-bottom:6px}
.stayrow{display:flex;gap:8px;font-size:11px;line-height:1.7;margin-top:3px}
.stayrow>b{flex:none;width:64px;color:var(--muted);font-weight:700}
.stayrow>div{flex:1;min-width:0;color:var(--body-ink)}
.tips{margin:0;padding-left:18px;font-size:11px;color:var(--body-ink);line-height:1.8}
.tips b{color:var(--accent)}

/* 地图容器（仅占位 + 序列化数据，SDK 由前端注入） */
#map{flex:1;height:100vh;background:var(--bg);position:relative;overflow:hidden}
.maphint{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);font-size:12px;color:var(--muted);text-align:center;line-height:1.8;padding:0 20px}

/* 窄屏：≤900px 竖向堆叠 */
@media (max-width:900px){
  #app{flex-direction:column;height:auto;min-height:100vh}
  #side{width:100%;height:auto;max-height:none;border-right:0;border-bottom:1px solid var(--line)}
  body.collapsed #side,body:has(#collapse-toggle:checked) #side{width:100%}
  body.collapsed .sidehead>*:not(#sidetoggle){display:flex}
  #map{height:56vh;flex:none}
}
`.trim();
}

/**
 * 渲染样式令牌表（L3 层，**AI 唯一可改**）。
 *
 * 单独成块（`<style id="trip-tokens">`）有两个好处：
 * 1. 物理隔离"可改区"与"受保护区"，AI 改令牌不会碰到渲染器 CSS；
 * 2. 骨架指纹只覆盖 L2 CSS，**令牌改动不会改变指纹**（改配色是允许的行为）。
 */
export function renderTokensCss(overrides?: StyleTokenMap): string {
  return `:root{${tokensToDeclarations(overrides)}}`;
}

/** 骨架渲染选项。 */
export interface SkeletonOptions {
  /** 需要渲染的 Tab（默认全部）。 */
  tabs: readonly TabKey[];
}

/**
 * 渲染骨架 HTML（`<div id="app">…</div>`）。
 *
 * @param ctx 渲染上下文
 * @param data 行程数据（用于填充标题与静态内容）
 * @param options Tab 选项
 */
export function renderSkeleton(
  ctx: RenderContext,
  data: TripData,
  options: SkeletonOptions,
): string {
  const tabs = options.tabs;
  const hasTrip = tabs.includes('trip');
  const hasCost = tabs.includes('cost');
  const hasStay = tabs.includes('stay');

  const dayChips = [
    `<button type="button" class="chip on" data-day="0">全部日期</button>`,
    ...data.days.map(
      (day) => `<button type="button" class="chip" data-day="${day.day_no}">D${day.day_no}</button>`,
    ),
  ].join('');

  const modeChips = [
    `<button type="button" class="chip on" data-mode="">全部方式</button>`,
    ...ctx.segmentModeOrder.map(
      (mode) =>
        `<button type="button" class="chip" data-mode="${mode}">${escapeHtml(
          ctx.segmentModeLabels[mode] ?? mode,
        )}</button>`,
    ),
  ].join('');

  const costDayChips = [
    `<button type="button" class="chip on" data-cday="0">全部</button>`,
    ...data.days.map(
      (day) => `<button type="button" class="chip" data-cday="${day.day_no}">D${day.day_no}</button>`,
    ),
  ].join('');

  const costTypeChips = [
    `<button type="button" class="chip on" data-ctype="">全部类型</button>`,
    ...ctx.budgetCategories.map(
      (category) =>
        `<button type="button" class="chip" data-ctype="${escapeHtml(category)}">${escapeHtml(
          category,
        )}</button>`,
    ),
  ].join('');

  const tabLabels: string[] = [];
  if (hasTrip) tabLabels.push(`<label class="tab on" for="tab-trip" data-sk="tab-trip">${escapeHtml(ctx.tabLabels.trip)}</label>`);
  if (hasCost) tabLabels.push(`<label class="tab" for="tab-cost" data-sk="tab-cost">${escapeHtml(ctx.tabLabels.cost)}</label>`);
  if (hasStay) tabLabels.push(`<label class="tab" for="tab-stay" data-sk="tab-stay">${escapeHtml(ctx.tabLabels.stay)}</label>`);

  const stateInputs: string[] = [];
  if (hasTrip) stateInputs.push(`<input class="tabstate" type="radio" name="trip-tab" id="tab-trip" checked>`);
  if (hasCost) stateInputs.push(`<input class="tabstate" type="radio" name="trip-tab" id="tab-cost">`);
  if (hasStay) stateInputs.push(`<input class="tabstate" type="radio" name="trip-tab" id="tab-stay">`);
  stateInputs.push(`<input class="tabstate" type="checkbox" id="collapse-toggle">`);

  const panels: string[] = [];

  if (hasTrip) {
    panels.push(
      `<section class="panel" data-panel="trip" data-sk="panel-trip">` +
        `<div class="frow" id="dayfrow"><span class="flab">日期</span><div class="chips" id="daybar">${dayChips}</div></div>` +
        `<div class="frow" id="typefrow"><span class="flab">方式</span><div class="chips" id="typebar">${modeChips}</div></div>` +
        `<div class="legend on" id="legend">${renderLegend(ctx)}</div>` +
        `<div id="daylist" data-sk="daylist">${renderDayCards(ctx, data)}</div>` +
        `</section>`,
    );
  }

  if (hasCost) {
    panels.push(
      `<section class="panel" data-panel="cost" data-sk="panel-cost">` +
        `<div class="scope" id="costscope">${renderCostScope(ctx, data)}</div>` +
        `<div class="frow" id="costdayfrow"><span class="flab">费用日期</span><div class="chips" id="costdaybar">${costDayChips}</div></div>` +
        `<div class="frow" id="costtypefrow"><span class="flab">费用类型</span><div class="chips" id="costtypebar">${costTypeChips}</div></div>` +
        `<p class="tiny">以上筛选只作用于费用页，与顶部行程筛选互不影响。均价 = (节俭 + 舒适) / 2，四舍五入（.5 取偶）。</p>` +
        `<div class="costsum" id="costsum" data-sk="costsum">${renderCostSummary(ctx, data)}</div>` +
        `<div class="secttl">费用明细</div>` +
        `<div class="tablewrap"><table class="costtable">` +
        `<colgroup><col style="width:9%"><col style="width:12%"><col style="width:21%"><col style="width:9%"><col style="width:9%"><col style="width:9%"><col style="width:31%"></colgroup>` +
        `<thead><tr><th>日期</th><th>类型</th><th>费用项目</th><th>节俭</th><th>舒适</th><th>均价</th><th>情况说明</th></tr></thead>` +
        `<tbody id="costdetail" data-sk="costdetail">${renderCostDetail(ctx, data)}</tbody>` +
        `</table></div>` +
        `<div class="secttl">分类汇总</div>` +
        `<div class="tablewrap"><table class="costtable">` +
        `<thead><tr><th>类型</th><th>节俭合计</th><th>舒适合计</th><th>预计均价</th></tr></thead>` +
        `<tbody id="costtypesum" data-sk="costtypesum">${renderCostTypeSummary(ctx, data)}</tbody>` +
        `</table></div>` +
        `</section>`,
    );
  }

  if (hasStay) {
    panels.push(
      `<section class="panel" data-panel="stay" data-sk="panel-stay">` +
        `<div class="secttl">行程总览</div>` +
        `<div class="routecard">` +
        `<div class="kpis" id="kpis" data-sk="kpis">${renderKpis(ctx, data)}</div>` +
        `<div class="routebar" id="routebar" data-sk="routebar">${renderRouteBar(ctx, data)}</div>` +
        `${renderDecisions(ctx, data)}` +
        `</div>` +
        `<div class="secttl">住宿安排</div>` +
        `<div id="staylist" data-sk="staylist">${renderStayList(ctx, data)}</div>` +
        `<div class="secttl">特别提醒</div>` +
        `<div id="reminderlist" data-sk="reminderlist">${renderReminderList(ctx, data)}</div>` +
        `</section>`,
    );
  }

  return (
    `<div id="app" data-sk="app">` +
    `<aside id="side" data-sk="side">` +
    stateInputs.join('') +
    `<div class="sidehead" data-sk="sidehead">` +
    `<button id="sidetoggle" type="button" data-sk="sidetoggle" title="收起侧边栏" aria-label="收起或展开侧边栏">▾ 收起</button>` +
    `<h1>${escapeHtml(data.title)}</h1>` +
    `<p class="sub">${escapeHtml(data.subtitle)}</p>` +
    `<div class="tabsrow" data-sk="tabs"><div class="tabs" role="tablist">${tabLabels.join('')}</div></div>` +
    `</div>` +
    panels.join('') +
    `</aside>` +
    `<div id="map" data-sk="map"><div class="maphint">地图区域由前端 MapView 注入高德地图 SDK 后渲染<br>坐标系统：GCJ-02</div></div>` +
    `</div>`
  );
}
