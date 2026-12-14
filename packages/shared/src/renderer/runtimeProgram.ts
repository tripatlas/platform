/**
 * 运行时脚本构建器（**构建期**调用，不要在浏览器里调用）。
 * ---------------------------------------------------------------
 * 本模块产出「运行时脚本」的完整源码，由 `scripts/gen-runtime-script.mjs`
 * 在构建期执行一次，把结果固化成 `runtimeScript.generated.ts` 里的字符串常量。
 *
 * 【为什么必须构建期生成，而不是运行时生成】
 * 运行时脚本里的渲染函数来自 `Function.prototype.toString()` —— 拿到的
 * 是**打包产物里的函数源码**。一旦经过压缩（Vite 生产构建 / esbuild minify），
 * 标识符会被改写：`renderDayCards` 变成 `sE`，它引用的 `escapeHtml` 变成 `d`，
 * 而脚本模板里写的仍是 `renderDayCards` / `escapeHtml` → 浏览器里直接
 * `ReferenceError`，整段运行时静默失效（筛选、看点、交通段、地图联动全哑）。
 * 这个故障在 dev 与 jsdom 测试里都不出现，只在**生产构建**里出现。
 *
 * 因此：源码里只保留「怎么生成」，产物里只保留「生成结果」。
 * 生成结果是普通字符串，压缩器动不到它。
 *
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
 * `summarizeBudget` `summarizeBudgetByCategory`（后者被前者调用且依赖 BUDGET_CATEGORIES）
 * `filterBudgetItems` `BUDGET_CATEGORIES`
 *
 * 【只内联运行时真正调用的函数】骨架渲染函数（renderKpis / renderStayList /
 * renderCostScope 等）由 Node 端 renderSkeleton 直接调用，浏览器运行时不重画它们；
 * 早先它们也在 INLINE_RENDERERS 里，等于往每个导出文件塞了一段永远不会执行的死代码。
 */

import { assertIntegerAmount, avgOf, perPerson } from '../money/index.js';
// summarizeBudgetByCategory 依赖它（类别固定顺序），因此必须继续注入运行时。
import { BUDGET_CATEGORIES } from '../constants/enums.js';
import {
  budgetItemAvg,
  filterBudgetItems,
  summarizeBudget,
  // summarizeBudget 内部会调用它：不是死代码，删掉会让导出 HTML 抛 ReferenceError。
  summarizeBudgetByCategory,
} from '../budget/index.js';
import { escapeHtml, formatYuan } from './format.js';
import { RUNTIME_CTX_PLACEHOLDER } from './runtimeCtx.js';
import {
  buildPlaceCard,
  indexPlaces,
  renderCostDetail,
  renderCostSummary,
  renderCostTypeSummary,
  renderDayCards,
  transitOf,
} from './content.js';
import { worldXY } from './mapSketch.js';

/**
 * 需要内联到浏览器运行时的**常量**（值来自 `../constants` 单一真源）。
 */
const INLINE_CONSTANTS: ReadonlyArray<{ name: string; value: unknown }> = [
  // BUDGET_CATEGORIES 被内联的 summarizeBudgetByCategory 使用（类别固定顺序）。
  { name: 'BUDGET_CATEGORIES', value: BUDGET_CATEGORIES },
  // 地图瓦片边长：`worldXY` 的自由变量，导出地图控制器与静态示意图共用同一口径。
  { name: 'TILE', value: 256 },
];

/** 需要内联到浏览器运行时的渲染函数（顺序固定，保证产物确定性）。 */
const INLINE_RENDERERS = [
  // 地图点击看板文案（App 与导出 HTML 共用同一份内容实现）。
  buildPlaceCard,
  // 被渲染函数直接依赖的模块级辅助函数，**必须一并内联**，
  // 否则导出的 HTML 在浏览器里会抛 ReferenceError（回归用例见 test/renderer/export-selfcontained.test.ts）
  indexPlaces,
  transitOf,
  renderDayCards,
  renderCostSummary,
  renderCostDetail,
  renderCostTypeSummary,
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
  // 导出 HTML 的交互地图：瓦片选级 / 落点投影必须与静态示意图同一份实现。
  worldXY,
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
 * 生成运行时脚本源码（不含上下文，上下文处留占位符）。
 *
 * @returns 完整运行时脚本（可直接内联进 `<script>`）
 */
export function buildRuntimeScriptFromSource(): string {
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

  declarations.push(`var CTX = ${RUNTIME_CTX_PLACEHOLDER};`);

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

var state = { day: 0, mode: '', cday: 0, ctype: '', spot: '' };

function emit(name, detail) {
  try { document.dispatchEvent(new CustomEvent(name, { detail: detail })); } catch (e) {}
}

function setText(id, html) {
  var el = document.getElementById(id);
  if (el) el.innerHTML = html;
}

/* 看点与地图联动：看点 chip 是渲染器内容的一部分，地图是宿主接管的，
   因此这里只负责把「点了哪个地点」以事件交出去；导出 HTML 由本脚本自己消费。 */
function markSpot(key) {
  var spots = document.querySelectorAll('#daylist .spot[data-key]');
  for (var i = 0; i < spots.length; i += 1) {
    spots[i].classList.toggle('on', String(spots[i].getAttribute('data-key')) === String(key));
  }
}

/* 两类筛选合成一个完整态发给地图：行程域（day_no / mode）与费用域（cost_day_no / category）
   各自独立携带，地图按交集收敛，谁后改谁生效的旧规则废除。 */
function mapFilterState() {
  return {
    day_no: state.day || undefined,
    mode: state.mode || undefined,
    cost_day_no: state.cday || undefined,
    category: state.ctype || undefined
  };
}

function applyTripFilter() {
  setText('daylist', renderDayCards(CTX, data, {
    day_no: state.day || undefined,
    mode: state.mode || undefined
  }));
  markSpot(state.spot);
  emit('trip:filter', mapFilterState());
}

function applyCostFilter() {
  var filter = { day_no: state.cday || undefined, category: state.ctype || undefined };
  setText('costsum', renderCostSummary(CTX, data, filter));
  setText('costdetail', renderCostDetail(CTX, data, filter));
  setText('costtypesum', renderCostTypeSummary(CTX, data, filter));
  emit('trip:filter', mapFilterState());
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
    var spotEl = el.closest ? el.closest('.spot[data-key]') : null;
    if (spotEl) {
      var spotKey = spotEl.getAttribute('data-key');
      state.spot = state.spot === spotKey ? '' : spotKey;
      markSpot(state.spot);
      emit('trip:focus', { place_key: state.spot });
      return;
    }
    /* 当日交通段也是地图入口：把起终点交给宿主聚焦（还原参考设计的 focusSegment）。 */
    var segEl = el.closest ? el.closest('.mini[data-from][data-to]') : null;
    if (segEl) {
      state.spot = '';
      markSpot('');
      emit('trip:focus-segment', {
        segment_id: segEl.getAttribute('data-segment-id') || '',
        from_key: segEl.getAttribute('data-from') || '',
        to_key: segEl.getAttribute('data-to') || ''
      });
      return;
    }
    var v;
    if ((v = el.getAttribute('data-day')) !== null) {
      state.day = parseInt(v, 10) || 0;
      state.spot = '';
      markChip('daybar', 'data-day', state.day);
      applyTripFilter();
      emit('trip:focus', { place_key: '' });
      return;
    }
    if ((v = el.getAttribute('data-mode')) !== null) {
      state.mode = v;
      state.spot = '';
      markChip('typebar', 'data-mode', state.mode);
      applyTripFilter();
      emit('trip:focus', { place_key: '' });
      return;
    }
    if ((v = el.getAttribute('data-cday')) !== null) {
      state.cday = parseInt(v, 10) || 0;
      state.spot = '';
      markSpot('');
      markChip('costdaybar', 'data-cday', state.cday);
      applyCostFilter();
      emit('trip:focus', { place_key: '' });
      return;
    }
    if ((v = el.getAttribute('data-ctype')) !== null) {
      state.ctype = v;
      state.spot = '';
      markSpot('');
      markChip('costtypebar', 'data-ctype', state.ctype);
      applyCostFilter();
      emit('trip:focus', { place_key: '' });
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

/* ── 导出 HTML 地图：公开瓦片 + 拖拽 / 缩放 ─────────────────────
 * 静态 SVG 是不执行 JS 时的降级底图；脚本跑起来后换成真实瓦片平面，
 * 滚轮 / 双击 / 按钮缩放，拖拽平移，始终不需要任何地图 key。 */
function tileUrl(x, y, z) {
  var host = 'webrd0' + (((x + y) % 4) + 1) + '.is.autonavi.com';
  return 'https://' + host + '/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x=' + x + '&y=' + y + '&z=' + z;
}

function initInteractiveMap(mapData) {
  var mapEl = document.getElementById('map');
  var appEl = document.getElementById('app');
  if (!mapEl || !appEl) return;
  // App / Web / 分享页的 #map 由宿主 MapView 接管；只有独立打开的导出文件升级。
  if (appEl.getAttribute('data-layout') === 'embedded') return;
  var stages = mapEl.querySelectorAll ? mapEl.querySelectorAll('.mpsvg__stage') : [];
  var stage = stages && stages[0];
  if (!stage || typeof stage.querySelector !== 'function') return;

  if (!mapData.places || mapData.places.length === 0) return;
  var places = [];
  var i;
  for (i = 0; i < mapData.places.length; i += 1) {
    var place = mapData.places[i];
    if (typeof place.lat === 'number' && typeof place.lng === 'number') places.push(place);
  }
  if (places.length === 0) return;

  var view = document.createElement('div');
  view.className = 'mpsvg__view';
  var tileBox = document.createElement('div');
  tileBox.className = 'mpsvg__tiles';
  var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'mpsvg__overlay');
  // 覆盖层的静态 CSS 是 pointer-events:none（不挡拖拽）；这里改为可点，
  // 落点/路段点击才收得到。事件仍冒泡到 view，拖拽 / 滚轮照常工作。
  svg.style.pointerEvents = 'auto';
  view.appendChild(tileBox);
  view.appendChild(svg);
  stage.innerHTML = '';
  stage.appendChild(view);

  var tools = document.createElement('div');
  tools.className = 'mpsvg__zoom';
  var zin = document.createElement('button');
  zin.type = 'button';
  zin.textContent = '＋';
  zin.title = '放大';
  var zout = document.createElement('button');
  zout.type = 'button';
  zout.textContent = '－';
  zout.title = '缩小';
  var zreset = document.createElement('button');
  zreset.type = 'button';
  zreset.textContent = '⟲';
  zreset.title = '回到全程视野';
  tools.appendChild(zin);
  tools.appendChild(zout);
  tools.appendChild(zreset);
  stage.appendChild(tools);

  var MINZ = 3;
  var MAXZ = 17;
  var state = { z: 4, cx: 0, cy: 0 };
  var w = stage.clientWidth || 800;
  var h = stage.clientHeight || 600;
  var visiblePlaces = places;
  var visibleSegments = mapData.segments || [];
  var activeSegmentId = '';

  /* 地图点击看板：还原参考设计的 InfoWindow（地点描述 / 吃什么 / 口碑 / 攻略链接）。
     内容全部来自数据区同一份 TripData，不在地图里另写一套。 */
  var popup = document.createElement('div');
  popup.className = 'mpsvg__popup';
  popup.style.cssText = 'position:absolute;left:12px;bottom:56px;z-index:5;max-width:280px;' +
    'padding:8px 10px;border-radius:10px;border:1px solid #cbd5e1;background:#fff;' +
    'box-shadow:0 4px 16px rgba(15,23,42,.18);font:12px/1.6 sans-serif;color:#334155';
  popup.hidden = true;
  view.appendChild(popup);

  function hideInfo() {
    popup.hidden = true;
    popup.innerHTML = '';
  }

  function showInfo(key) {
    // 文案来自共享渲染器 buildPlaceCard —— 与 App 内看板同一份内容实现。
    var card = buildPlaceCard(data, key);
    if (!card || !card.title) return;
    while (popup.firstChild) popup.removeChild(popup.firstChild);
    var head = document.createElement('div');
    head.style.cssText = 'display:flex;align-items:center;gap:8px';
    var title = document.createElement('b');
    title.style.cssText = 'flex:1';
    title.textContent = card.title;
    var close = document.createElement('button');
    close.type = 'button';
    close.title = '关闭';
    close.setAttribute('data-close-info', '1');
    close.style.cssText = 'border:0;background:transparent;color:#64748b;cursor:pointer';
    close.textContent = '✕';
    head.appendChild(title);
    head.appendChild(close);
    popup.appendChild(head);
    for (var r = 0; r < card.lines.length; r += 1) {
      var row = document.createElement('div');
      row.style.cssText = 'margin-top:5px;white-space:normal;word-break:break-word';
      row.textContent = card.lines[r];
      popup.appendChild(row);
    }
    if (card.link) {
      var linkBox = document.createElement('div');
      linkBox.style.cssText = 'margin-top:5px';
      var link = document.createElement('a');
      link.href = card.link.href;
      link.target = '_blank';
      link.rel = 'noopener';
      link.style.color = '#0f766e';
      link.textContent = card.link.label;
      linkBox.appendChild(link);
      popup.appendChild(linkBox);
    }
    popup.hidden = false;
  }

  function boundsAt(z) {
    var minX = Infinity;
    var minY = Infinity;
    var maxX = -Infinity;
    var maxY = -Infinity;
    var source = visiblePlaces.length > 0 ? visiblePlaces : places;
    for (var k = 0; k < source.length; k += 1) {
      var pt = worldXY(source[k].lng, source[k].lat, z);
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }
    return { minX: minX, minY: minY, maxX: maxX, maxY: maxY };
  }

  function fit() {
    w = stage.clientWidth || w;
    h = stage.clientHeight || h;
    var z = MAXZ;
    var box = boundsAt(z);
    while (z > MINZ && (box.maxX - box.minX > w * 0.88 || box.maxY - box.minY > h * 0.88)) {
      z -= 1;
      box = boundsAt(z);
    }
    if (box.maxX - box.minX < 1e-6 && box.maxY - box.minY < 1e-6) {
      z = 12;
      box = boundsAt(z);
    }
    state.z = z;
    state.cx = (box.minX + box.maxX) / 2;
    state.cy = (box.minY + box.maxY) / 2;
    render();
  }

  function addSvg(name, attrs) {
    var node = document.createElementNS('http://www.w3.org/2000/svg', name);
    var key;
    for (key in attrs) {
      if (Object.prototype.hasOwnProperty.call(attrs, key)) node.setAttribute(key, attrs[key]);
    }
    return node;
  }

  function render() {
    var z = state.z;
    var n = Math.pow(2, z);
    var left = state.cx - w / 2;
    var top = state.cy - h / 2;
    var tx0 = Math.floor(left / TILE);
    var tx1 = Math.floor((left + w) / TILE);
    var ty0 = Math.max(0, Math.floor(top / TILE));
    var ty1 = Math.min(n - 1, Math.floor((top + h) / TILE));
    var html = '';
    var count = 0;
    var ty;
    var tx;
    for (ty = ty0; ty <= ty1 && count < 80; ty += 1) {
      for (tx = tx0; tx <= tx1 && count < 80; tx += 1) {
        var wrapped = ((tx % n) + n) % n;
        html += '<img alt="" src="' + tileUrl(wrapped, ty, z) + '" style="left:' +
          (tx * TILE - left) + 'px;top:' + (ty * TILE - top) +
          'px" referrerpolicy="no-referrer">';
        count += 1;
      }
    }
    tileBox.innerHTML = html;

    while (svg.firstChild) svg.removeChild(svg.firstChild);
    svg.setAttribute('viewBox', '0 0 ' + w + ' ' + h);

    var segs = visibleSegments;
    for (var s = 0; s < segs.length; s += 1) {
      var seg = segs[s];
      if (!seg.from || !seg.to) continue;
      if (typeof seg.from.lat !== 'number' || typeof seg.from.lng !== 'number') continue;
      if (typeof seg.to.lat !== 'number' || typeof seg.to.lng !== 'number') continue;
      var a = worldXY(seg.from.lng, seg.from.lat, z);
      var b = worldXY(seg.to.lng, seg.to.lat, z);
      var active = activeSegmentId && seg.id === activeSegmentId;
      svg.appendChild(
        addSvg('line', {
          x1: a.x - left,
          y1: a.y - top,
          x2: b.x - left,
          y2: b.y - top,
          stroke: active ? '#dc2626' : (mapData.mode_colors[seg.mode] || '#64748b'),
          'stroke-width': active ? '8' : '3',
          'stroke-linecap': 'round',
          opacity: '0.85'
        })
      );
      // 透明粗线是点击热区：3px 的细线在触屏上几乎点不中。
      svg.appendChild(
        addSvg('line', {
          x1: a.x - left,
          y1: a.y - top,
          x2: b.x - left,
          y2: b.y - top,
          stroke: 'transparent',
          'stroke-width': '14',
          'data-segment-id': seg.id || '',
          style: 'cursor:pointer'
        })
      );
    }

    var placed = [];
    for (var p = 0; p < visiblePlaces.length; p += 1) {
      var point = visiblePlaces[p];
      var pos = worldXY(point.lng, point.lat, z);
      var x = pos.x - left;
      var y = pos.y - top;
      if (x < -40 || x > w + 40 || y < -40 || y > h + 40) continue;
      var dot = addSvg('circle', {
        cx: x, cy: y, r: 5, fill: '#0f766e', stroke: '#fff', 'stroke-width': 2,
        'data-key': point.key, style: 'cursor:pointer'
      });
      var title = addSvg('title', {});
      title.textContent = point.name;
      dot.appendChild(title);
      svg.appendChild(dot);

      var tw = Math.min(180, String(point.name).length * 11 + 8);
      var flip = x > w - tw - 20;
      var lx = flip ? x - 8 : x + 8;
      var box = { x1: flip ? lx - tw : lx, y1: y - 11, x2: flip ? lx : lx + tw, y2: y + 5 };
      var clash = false;
      for (var c = 0; c < placed.length; c += 1) {
        var other = placed[c];
        if (!(box.x2 < other.x1 || box.x1 > other.x2 || box.y2 < other.y1 || box.y1 > other.y2)) {
          clash = true;
          break;
        }
      }
      if (clash) continue;
      placed.push(box);
      var text = addSvg('text', {
        x: lx, y: y + 4, 'text-anchor': flip ? 'end' : 'start', 'class': 'mpsvg__lb'
      });
      text.textContent = point.name;
      svg.appendChild(text);
    }
  }

  function zoomAt(delta, px, py) {
    var oldZ = state.z;
    var nextZ = Math.max(MINZ, Math.min(MAXZ, oldZ + delta));
    if (nextZ === oldZ) return;
    var scale = Math.pow(2, nextZ - oldZ);
    var worldX = (state.cx - w / 2 + px) * scale;
    var worldY = (state.cy - h / 2 + py) * scale;
    state.z = nextZ;
    state.cx = worldX - px + w / 2;
    state.cy = worldY - py + h / 2;
    render();
  }

  zin.addEventListener('click', function () { zoomAt(1, w / 2, h / 2); });
  zout.addEventListener('click', function () { zoomAt(-1, w / 2, h / 2); });
  zreset.addEventListener('click', function () {
    if (activeSpot) {
      applySpotFocus('');
      return;
    }
    activeSegmentId = '';
    hideInfo();
    fit();
  });

  view.addEventListener('wheel', function (ev) {
    ev.preventDefault();
    var rect = view.getBoundingClientRect();
    zoomAt(ev.deltaY < 0 ? 1 : -1, ev.clientX - rect.left, ev.clientY - rect.top);
  }, { passive: false });

  var drag = null;
  view.addEventListener('pointerdown', function (ev) {
    if (ev.button !== undefined && ev.button !== 0) return;
    drag = { id: ev.pointerId, x: ev.clientX, y: ev.clientY };
    try { view.setPointerCapture(ev.pointerId); } catch (e) {}
    view.classList.add('dragging');
  });
  view.addEventListener('pointermove', function (ev) {
    if (!drag || (drag.id !== undefined && ev.pointerId !== drag.id)) return;
    var dx = ev.clientX - drag.x;
    var dy = ev.clientY - drag.y;
    drag.x = ev.clientX;
    drag.y = ev.clientY;
    state.cx -= dx;
    state.cy -= dy;
    render();
  });
  function endDrag() {
    drag = null;
    view.classList.remove('dragging');
  }
  view.addEventListener('pointerup', endDrag);
  view.addEventListener('pointercancel', endDrag);
  view.addEventListener('pointerleave', function () { if (drag) endDrag(); });
  view.addEventListener('dblclick', function (ev) {
    var rect = view.getBoundingClientRect();
    zoomAt(1, ev.clientX - rect.left, ev.clientY - rect.top);
  });

  /* 点击落点 → 看板；点击路段 → 高亮并聚焦（参考设计里的 click 看板 / focusSegment）。 */
  svg.addEventListener('click', function (ev) {
    var el = ev.target;
    if (!el || !el.getAttribute) return;
    var segNode = el.getAttribute('data-segment-id') !== null
      ? el
      : (el.closest ? el.closest('[data-segment-id]') : null);
    if (segNode) {
      activeSegmentId = segNode.getAttribute('data-segment-id') || '';
      hideInfo();
      render();
      return;
    }
    var dotNode = el.getAttribute('data-key') !== null
      ? el
      : (el.closest ? el.closest('[data-key]') : null);
    if (dotNode) {
      activeSegmentId = '';
      showInfo(dotNode.getAttribute('data-key') || '');
      render();
    }
  });
  popup.addEventListener('click', function (ev) {
    var el = ev.target;
    if (el && el.getAttribute && el.getAttribute('data-close-info') !== null) hideInfo();
  });

  var resizeTimer = null;
  window.addEventListener('resize', function () {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      w = stage.clientWidth || w;
      h = stage.clientHeight || h;
      render();
    }, 120);
  });

  /* 费用页「类型」也参与地图收敛：类型本身没有坐标，能落到地图的是
     「哪些天的预算里有这个类型」——用这些天的地点与交通段，而不是整张地图。 */
  function daysOfCategory(category) {
    var days = {};
    if (!category || !data || !data.budget_items) return days;
    for (var i = 0; i < data.budget_items.length; i += 1) {
      var item = data.budget_items[i];
      if (item.category === category) days[item.day_no] = true;
    }
    return days;
  }

  function placeKeysOfDays(days) {
    var keys = {};
    if (!data || !data.days) return keys;
    for (var i = 0; i < data.days.length; i += 1) {
      if (!days[data.days[i].day_no]) continue;
      var dayKeys = data.days[i].place_keys || [];
      for (var k = 0; k < dayKeys.length; k += 1) keys[dayKeys[k]] = true;
    }
    return keys;
  }

  var lastFilter = {};
  var activeSpot = '';

  // 行程筛选与地图联动：日期 / 方式收敛线段，日期还会并入当天「去过但不在段端点」的地点。
  // 行程域（day_no / mode）与费用域（cost_day_no / category）同时生效，取交集。
  function applyMapFilter(detail) {
    lastFilter = detail || {};
    activeSegmentId = '';
    hideInfo();
    var dayNo = typeof lastFilter.day_no === 'number' ? lastFilter.day_no : 0;
    var mode = typeof lastFilter.mode === 'string' ? lastFilter.mode : '';
    var category = typeof lastFilter.category === 'string' ? lastFilter.category : '';
    var costDay = typeof lastFilter.cost_day_no === 'number' ? lastFilter.cost_day_no : 0;
    if (!dayNo && !mode && !category && !costDay) {
      visiblePlaces = places;
      visibleSegments = mapData.segments || [];
      fit();
      return;
    }
    var categoryDays = daysOfCategory(category);
    if (costDay) {
      // 费用日期与费用类型取交集：类型里没有这一天 → 交集为空。
      if (category && !categoryDays[costDay]) {
        categoryDays = {};
      } else {
        var only = {};
        only[costDay] = true;
        categoryDays = only;
      }
    }
    var segs = mapData.segments || [];
    visibleSegments = [];
    var keys = {};
    for (var s = 0; s < segs.length; s += 1) {
      var seg = segs[s];
      if (dayNo && seg.day_no !== dayNo) continue;
      if (mode && seg.mode !== mode) continue;
      if (category && !categoryDays[seg.day_no]) continue;
      visibleSegments.push(seg);
      keys[seg.from_key] = true;
      keys[seg.to_key] = true;
    }
    if (dayNo) {
      var day = null;
      for (var d = 0; d < (data.days || []).length; d += 1) {
        if (data.days[d].day_no === dayNo) day = data.days[d];
      }
      if (day) {
        var dayKeys = day.place_keys || [];
        for (var dk = 0; dk < dayKeys.length; dk += 1) keys[dayKeys[dk]] = true;
      }
    }
    if (category) {
      var catKeys = placeKeysOfDays(categoryDays);
      for (var ck in catKeys) {
        if (Object.prototype.hasOwnProperty.call(catKeys, ck)) keys[ck] = true;
      }
    }
    visiblePlaces = [];
    for (var p = 0; p < places.length; p += 1) {
      if (keys[places[p].key]) visiblePlaces.push(places[p]);
    }
    if (visiblePlaces.length === 0) visiblePlaces = places;
    fit();
  }

  /* 点「看点」→ 地图收到这一个地点 + 与它直接相连的段。
     再点一次同一看点（place_key 为空）→ 回到当前筛选的视野。 */
  function applySpotFocus(key) {
    activeSpot = key || '';
    if (!activeSpot) {
      hideInfo();
      applyMapFilter(lastFilter);
      return;
    }
    activeSegmentId = '';
    showInfo(activeSpot);
    var focusPlace = null;
    var i;
    for (i = 0; i < places.length; i += 1) {
      if (places[i].key === activeSpot) focusPlace = places[i];
    }
    if (!focusPlace) return;
    var keys = {};
    keys[activeSpot] = true;
    visibleSegments = [];
    var segs = mapData.segments || [];
    for (i = 0; i < segs.length; i += 1) {
      if (segs[i].from_key === activeSpot || segs[i].to_key === activeSpot) {
        visibleSegments.push(segs[i]);
        keys[segs[i].from_key] = true;
        keys[segs[i].to_key] = true;
      }
    }
    visiblePlaces = [];
    for (i = 0; i < places.length; i += 1) {
      if (keys[places[i].key]) visiblePlaces.push(places[i]);
    }
    var point = worldXY(focusPlace.lng, focusPlace.lat, 13);
    state.z = 13;
    state.cx = point.x;
    state.cy = point.y;
    render();
  }

  /* 当日交通卡点击：段两端同时留在视野，并高亮这一段。 */
  function applySegmentFocus(detail) {
    var from = detail && detail.from_key;
    var to = detail && detail.to_key;
    if (!from || !to) {
      activeSegmentId = '';
      applyMapFilter(lastFilter);
      return;
    }
    activeSpot = '';
    hideInfo();
    activeSegmentId = (detail && detail.segment_id) || '';
    var keys = {};
    keys[from] = true;
    keys[to] = true;
    var segs = mapData.segments || [];
    var pts = [];
    visibleSegments = [];
    for (var s = 0; s < segs.length; s += 1) {
      var seg = segs[s];
      if (seg.from_key === from && seg.to_key === to) {
        visibleSegments.push(seg);
        if (seg.from && seg.to) pts.push(seg.from, seg.to);
      }
    }
    visiblePlaces = [];
    for (var p = 0; p < places.length; p += 1) {
      if (keys[places[p].key]) visiblePlaces.push(places[p]);
    }
    if (pts.length > 0) {
      var pa = worldXY(pts[0].lng, pts[0].lat, 12);
      var pb = worldXY(pts[1].lng, pts[1].lat, 12);
      state.z = 12;
      state.cx = (pa.x + pb.x) / 2;
      state.cy = (pa.y + pb.y) / 2;
    }
    render();
  }

  document.addEventListener('trip:filter', function (ev) {
    if (activeSpot) activeSpot = '';
    applyMapFilter((ev && ev.detail) || {});
  });
  document.addEventListener('trip:focus', function (ev) {
    applySpotFocus((ev && ev.detail && ev.detail.place_key) || '');
  });
  document.addEventListener('trip:focus-segment', function (ev) {
    applySegmentFocus((ev && ev.detail) || {});
  });

  fit();
}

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
  initInteractiveMap(mapData);
}
})();`;
}
