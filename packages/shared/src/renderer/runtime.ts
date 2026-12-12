/**
 * 运行时脚本构建器。
 * ---------------------------------------------------------------
 * 导出的 HTML 里内联一段**运行时**脚本，负责：
 * 1. 把数据区 JSON 的最新内容**重新渲染**到三个 Tab 的容器里
 *    （调用的是 `../content.ts` 中**同一份**渲染函数，浏览器端与 Node 端共用）；
 * 2. 绑定日期 / 方式 / 费用类型的筛选交互；
 * 3. 维护 Tab 激活态与侧栏折叠态（`body.collapsed`）；
 * 4. 把地图所需的序列化数据以事件方式交给前端的 `MapView`（**不内嵌地图 SDK 逻辑**）。
 *
 * 【同源机制】
 * 运行时脚本里的渲染函数来自 `Function.prototype.toString()` —— 即
 * **编译后的 TypeScript 函数源码本身**。因此不存在"第二套模板"：
 * App 内渲染与导出 HTML 内渲染调用的是同一批函数。
 *
 * 为此，运行时作用域必须显式声明下列自由变量（它们都是**单一真源**）：
 * `escapeHtml` `formatYuan` `avgOf` `perPerson` `budgetItemAvg`
 * `summarizeBudget` `summarizeBudgetByCategory` `filterBudgetItems` `BUDGET_CATEGORIES`
 */

import { assertIntegerAmount, avgOf, perPerson } from '../money/index.js';
import {
  budgetItemAvg,
  filterBudgetItems,
  summarizeBudget,
  summarizeBudgetByCategory,
} from '../budget/index.js';
import { BUDGET_CATEGORIES } from '../constants/enums.js';
import { escapeHtml, formatYuan } from './format.js';
import type { RenderContext } from './context.js';
import {
  indexPlaces,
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
  transitOf,
} from './content.js';

/**
 * 需要内联到浏览器运行时的**常量**（值来自 `../constants` 单一真源）。
 */
const INLINE_CONSTANTS: ReadonlyArray<{ name: string; value: unknown }> = [
  { name: 'BUDGET_CATEGORIES', value: BUDGET_CATEGORIES },
];

/** 需要内联到浏览器运行时的渲染函数（顺序固定，保证产物确定性）。 */
const INLINE_RENDERERS = [
  // 被渲染函数直接依赖的模块级辅助函数，**必须一并内联**，
  // 否则导出的 HTML 在浏览器里会抛 ReferenceError（回归用例见 test/renderer/export-selfcontained.test.ts）
  indexPlaces,
  transitOf,
  renderLegend,
  renderKpis,
  renderRouteBar,
  renderDecisions,
  renderStayList,
  renderReminderList,
  renderDayCards,
  renderCostSummary,
  renderCostDetail,
  renderCostTypeSummary,
  renderCostScope,
] as const;

/** 需要内联的引擎函数（来自 money / budget —— 口径只有这一份实现）。 */
const INLINE_ENGINE = [
  escapeHtml,
  formatYuan,
  // 入参与**运算中间结果**的安全整数护栏是同一个函数（assertIntegerAmount），
  // 因此这里内联它一个就够 —— 不要另加私有 helper，
  // 否则导出的 HTML 在浏览器里会抛 ReferenceError
  // （回归用例见 test/renderer/export-selfcontained.test.ts）。
  assertIntegerAmount,
  avgOf,
  perPerson,
  budgetItemAvg,
  summarizeBudget,
  summarizeBudgetByCategory,
  filterBudgetItems,
] as const;


/**
 * 规范化内联函数的源码。
 *
 * 【为什么需要这一步】
 * `Function.prototype.toString()` 拿到的是**当前打包/编译产物**里的函数源码。
 * - 用 `tsc` 构建时（生产路径），函数体里引用的是普通标识符（如 `indexPlaces`），
 *   与运行时作用域里的 `var indexPlaces = ...` 天然对应 ✅；
 * - 但在 **Vitest / Vite 的 SSR 转换**下，模块导入会被改写成命名空间访问
 *   （如 `__vite_ssr_import_0__.indexPlaces`），直接内联到浏览器就会抛
 *   `ReferenceError: __vite_ssr_import_0__ is not defined` ❌。
 *
 * 因此这里把「打包器加的命名空间前缀」剥掉，恢复成裸标识符。
 * 只对**已知依赖名单**里的名字做替换，避免误伤字符串字面量里的点号。
 */
function normalizeInlinedSource(source: string, scopeNames: ReadonlySet<string>): string {
  return source.replace(
    /__vite_ssr_import_\d+__\.([A-Za-z_$][\w$]*)/g,
    (match, name: string) => (scopeNames.has(name) ? name : match),
  );
}

/**
 * 生成运行时脚本源码。
 *
 * @param ctx 渲染上下文（以 JSON 注入浏览器端）
 */
export function buildRuntimeScript(ctx: RenderContext): string {
  const declarations: string[] = [];

  // 自由变量：常量数组用 JSON 注入（值来自 ../constants 单一真源）。
  for (const constant of INLINE_CONSTANTS) {
    declarations.push(`var ${constant.name} = ${JSON.stringify(constant.value)};`);
  }

  const dependencies = [...INLINE_ENGINE, ...INLINE_RENDERERS];
  // 运行时作用域里声明的所有名字（函数 + 常量），用于把打包器的命名空间前缀还原成裸标识符。
  const scopeNames = new Set<string>([...dependencies.map((fn) => fn.name), ...INLINE_CONSTANTS.map((c) => c.name)]);

  for (const fn of dependencies) {
    declarations.push(`var ${fn.name} = ${normalizeInlinedSource(fn.toString(), scopeNames)};`);
  }

  declarations.push(`var CTX = ${JSON.stringify(ctx)};`);

  return `(function(){
"use strict";
${declarations.join('\n')}

var dataEl = document.getElementById('trip-data');
var data = null;
try {
  var payload = dataEl ? JSON.parse(dataEl.textContent) : null;
  // 数据区载荷为 {trip, phases}；兼容直接是 TripData 的旧写法。
  data = payload && payload.trip ? payload.trip : payload;
} catch (e) { data = null; }
if (!data) return;

var state = { day: 0, mode: '', cday: 0, ctype: '' };

function emit(name, detail) {
  try { document.dispatchEvent(new CustomEvent(name, { detail: detail })); } catch (e) {}
}

function setText(id, html) {
  var el = document.getElementById(id);
  if (el) el.innerHTML = html;
}

function applyTripFilter() {
  setText('daylist', renderDayCards(CTX, data, {
    day_no: state.day || undefined,
    mode: state.mode || undefined
  }));
  emit('trip:filter', { day_no: state.day || undefined, mode: state.mode || undefined });
}

function applyCostFilter() {
  var filter = { day_no: state.cday || undefined, category: state.ctype || undefined };
  setText('costsum', renderCostSummary(CTX, data, filter));
  setText('costdetail', renderCostDetail(CTX, data, filter));
  setText('costtypesum', renderCostTypeSummary(CTX, data, filter));
  emit('trip:filter', filter);
}

function markChip(container, attr, value) {
  var box = document.getElementById(container);
  if (!box) return;
  var buttons = box.querySelectorAll('button');
  for (var i = 0; i < buttons.length; i += 1) {
    var raw = buttons[i].getAttribute(attr);
    buttons[i].classList.toggle('on', String(raw) === String(value));
  }
}

var app = document.getElementById('app');
if (app) {
  app.addEventListener('click', function (ev) {
    var el = ev.target;
    if (!el || !el.getAttribute) return;
    var v;
    if ((v = el.getAttribute('data-day')) !== null) {
      state.day = parseInt(v, 10) || 0;
      markChip('daybar', 'data-day', state.day);
      applyTripFilter();
      return;
    }
    if ((v = el.getAttribute('data-mode')) !== null) {
      state.mode = v;
      markChip('typebar', 'data-mode', state.mode);
      applyTripFilter();
      return;
    }
    if ((v = el.getAttribute('data-cday')) !== null) {
      state.cday = parseInt(v, 10) || 0;
      markChip('costdaybar', 'data-cday', state.cday);
      applyCostFilter();
      return;
    }
    if ((v = el.getAttribute('data-ctype')) !== null) {
      state.ctype = v;
      markChip('costtypebar', 'data-ctype', state.ctype);
      applyCostFilter();
    }
  });
}

['tab-trip', 'tab-cost', 'tab-stay'].forEach(function (id) {
  var el = document.getElementById(id);
  if (!el) return;
  el.addEventListener('change', function () {
    var labels = document.querySelectorAll('.tab');
    for (var i = 0; i < labels.length; i += 1) {
      labels[i].classList.toggle('on', labels[i].getAttribute('for') === id);
    }
    var isTrip = id === 'tab-trip';
    var df = document.getElementById('dayfrow');
    if (df) df.classList.toggle('hidden', !isTrip);
    var tf = document.getElementById('typefrow');
    if (tf) tf.classList.toggle('hidden', !isTrip);
    var lg = document.getElementById('legend');
    if (lg) lg.classList.toggle('on', isTrip);
    emit('trip:tab', { tab: id.replace('tab-', '') });
  });
});

var toggle = document.getElementById('sidetoggle');
var collapseBox = document.getElementById('collapse-toggle');
function syncCollapsed(collapsed) {
  document.body.classList.toggle('collapsed', collapsed);
  if (collapseBox) collapseBox.checked = collapsed;
  if (toggle) toggle.textContent = collapsed ? '▸ 展开' : '▾ 收起';
  try { window.dispatchEvent(new Event('resize')); } catch (e) {}
}
if (toggle) {
  toggle.addEventListener('click', function () {
    syncCollapsed(!document.body.classList.contains('collapsed'));
  });
}
if (collapseBox) {
  collapseBox.addEventListener('change', function () {
    syncCollapsed(collapseBox.checked);
  });
}

/* 首次渲染：用数据区 JSON 覆盖静态内容 —— AI 改了数据区，页面打开即见效果 */
applyTripFilter();
applyCostFilter();

var mapData = null;
try {
  var mapEl = document.getElementById('trip-map-data');
  mapData = mapEl ? JSON.parse(mapEl.textContent) : null;
} catch (e) {
  mapData = null;
}
if (mapData) {
  try { window.__TRIP_MAP_DATA__ = mapData; } catch (e) {}
  emit('trip:map-data', mapData);
}
})();`;
}
