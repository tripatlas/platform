/**
 * 渲染骨架（HTML 结构 + CSS）。
 * ---------------------------------------------------------------
 * 骨架是**受保护的 L2 层**：AI 只能改数据与样式令牌（CSS 变量），不能改骨架。
 * 骨架上的 `data-sk="<id>"` 标记是**骨架指纹**的计算依据（见 `../contract/fingerprint.ts`）：
 * 任何一个标记被删除/改名，导入时都会立刻被发现并降级到 通道。
 *
 * 【两种布局（`layout`）】
 * - `standalone`（默认）：独立打开的导出 HTML —— 左栏 + 右侧地图的桌面双栏；
 * - `embedded`：被 App / Web 页面嵌进一个定高容器 —— `#app` 改为填满父容器，
 * 隐藏渲染器自带的标题与「收起」按钮（宿主已经有页面标题与导航），
 * 地图退成圆角卡片，避免出现「两层导航 + 两条滚动条」。
 *
 * 【筛选栏只有「日期」】需求明确去掉「方式」筛选与图例块 —— 方式图例解释的是
 * 彩色走线，而走线配色在示意地图内部已有自己的小图例（`SketchMap`）。
 */

import type { TripData } from '../types/index.js';
import type { StyleTokenMap } from '../styles/tokens.js';
import { tokensToDeclarations } from '../styles/tokens.js';
import type { RenderContext } from './context.js';
import { renderMapSvg } from './mapSketch.js';
import {
  renderCostColgroup,
  renderCostDetail,
  renderCostHead,
  renderCostOverviewMeta,
  renderCostScope,
  renderCostSummary,
  renderCostTypeHead,
  renderCostTypeSummary,
  renderDayCards,
  renderDecisions,
  renderKpis,
  renderReminderList,
  renderRouteBar,
  renderStayList,
} from './content.js';
import { escapeHtml } from './format.js';

/** 渲染出的三个 Tab。 */
export type TabKey = 'trip' | 'cost' | 'stay';

/** 全部 Tab（默认顺序）。 */
export const ALL_TABS: readonly TabKey[] = ['trip', 'cost', 'stay'] as const;

/** 渲染布局：独立文档 / 页面内嵌。 */
export type RenderLayout = 'standalone' | 'embedded';

/**
 * 渲染器固定 CSS（L2 层，**不含** `:root` 令牌块）。
 *
 * 约定：
 * - 配色一律走 CSS 变量（L3 令牌层），AI 改变量即可换肤；
 * - Tab 切换用 **radio + CSS** 实现（无 JS 也能切），保证 React 挂载场景可用；
 * - 折叠态用 `body.collapsed`（同时提供 `:has(#collapse-toggle:checked)` 无 JS 兜底）；
 * - ≤900px 单列：地图变成顶部卡片、筛选吸顶、页面单层滚动；
 * - 表格窄屏不横向溢出：列宽百分比 + 项目/说明允许换行（不靠横向滚动条）。
 *
 * 该 CSS 属于**受保护的 L2 层**：AI 不得修改（指纹会立刻发现）。
 */
export function renderSkeletonCss(tabs: readonly TabKey[] = ALL_TABS): string {
  const tabRules = tabs
    .map((tab) => {
      const key = tab === 'trip' ? 'trip' : tab === 'cost' ? 'cost' : 'stay';
      return (
        `#tab-${key}:checked~.panel[data-panel="${key}"]{display:block}\n` +
        `#tab-${key}:checked~.sidehead .tab[for="tab-${key}"]{color:var(--accent);background:var(--card);box-shadow:var(--shadow-sm)}`
      );
    })
    .join('\n');

  return `
/* ══════════ 基础 ══════════ */
*{box-sizing:border-box}
html,body{margin:0;padding:0;height:100%;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;font-size:14px;line-height:1.6;color:var(--ink);background:var(--bg);-webkit-font-smoothing:antialiased;-webkit-text-size-adjust:100%}
#app{display:flex;height:100vh;width:100%;background:var(--bg)}

/* ══════════ 左栏 ══════════ */
#side{width:var(--side-width);flex:none;height:100vh;overflow-y:auto;overscroll-behavior:contain;background:var(--bg);border-right:1px solid var(--line);scrollbar-width:thin;scrollbar-color:#cbd5e1 transparent}
#side::-webkit-scrollbar{width:10px}
#side::-webkit-scrollbar-thumb{background:#cbd5e1;border-radius:6px;border:3px solid var(--bg)}
#side::-webkit-scrollbar-track{background:transparent}

/* 吸顶头部：标题 + 分段 Tab + 日期筛选 */
.sidehead{position:sticky;top:var(--trip-sticky-top,0px);z-index:20;background:var(--card);padding:14px 18px 10px;border-bottom:1px solid var(--line);box-shadow:var(--shadow-sm)}
#sidetoggle{position:absolute;top:14px;right:14px;z-index:2;display:inline-flex;align-items:center;gap:4px;border:1px solid var(--line);background:var(--card);color:var(--sub);font-size:12px;font-weight:600;border-radius:999px;padding:4px 10px;cursor:pointer;line-height:1.4;font-family:inherit;transition:background .16s,border-color .16s,color .16s}
#sidetoggle:hover{background:var(--soft);border-color:var(--accent-line);color:var(--accent)}
body.collapsed #side{width:var(--side-width-collapsed)}
body.collapsed .sidehead{padding:10px 4px;display:flex;flex-direction:column;align-items:center;box-shadow:none}
body.collapsed .sidehead>*:not(#sidetoggle){display:none}
body.collapsed #side>.panel[data-panel]{display:none}
body.collapsed #sidetoggle{position:static;writing-mode:vertical-rl;padding:10px 4px;letter-spacing:3px;border-radius:10px}
body:has(#collapse-toggle:checked) #side{width:var(--side-width-collapsed)}
body:has(#collapse-toggle:checked) #side>.panel[data-panel]{display:none}

h1{font-size:19px;margin:0 0 4px;font-weight:700;letter-spacing:-.01em;line-height:1.35;padding-right:80px}
.tripsub{color:var(--sub);font-size:12px;margin:0 0 12px;line-height:1.65;padding-right:80px}

/* Tab：分段控件（segmented control）—— 一眼看出是「子视图切换」而不是第二层导航 */
.tabsrow{display:flex;align-items:center;gap:8px;margin:0 0 10px}
.tabs{flex:1;min-width:0;display:flex;gap:2px;padding:3px;background:var(--bg);border:1px solid var(--line);border-radius:12px}
.tab{flex:1;min-width:0;border:0;border-radius:9px;padding:6px 6px;background:transparent;color:var(--sub);font-size:13px;font-weight:600;white-space:nowrap;text-align:center;cursor:pointer;line-height:1.35;font-family:inherit;transition:background .16s ease,color .16s ease,box-shadow .16s ease}
.tab:hover{color:var(--ink)}
.tab.on{color:var(--accent);background:var(--card);box-shadow:var(--shadow-sm)}
.tabstate{position:absolute;width:0;height:0;opacity:0;pointer-events:none}

/* 筛选 chip */
.frow{display:flex;align-items:flex-start;gap:8px;margin-bottom:6px}
.frow.hidden{display:none}
.flab{flex:none;width:28px;font-size:11px;color:var(--muted);font-weight:700;line-height:27px;letter-spacing:.04em}
.chips{display:flex;flex-wrap:wrap;gap:6px;flex:1;min-width:0}
/* 【字重固定 600，选中态只换底色】选中时再改 font-weight 会让 chip 变宽/变窄，
   一排能塞下的个数随之变化（「选全部时第一排到 D6，选 D1 就变成 D7」）——
   整行重排、位置跳动，用户会点错。所以所有 chip 同一字重，靠底色区分选中。 */
.chips button{flex:none;padding:4px 10px;font-size:12px;line-height:1.5;border-radius:999px;border:1px solid var(--line);background:var(--card);color:var(--body-ink);cursor:pointer;font-family:inherit;font-weight:600;transition:background .16s,border-color .16s,color .16s}
.chips button:hover{border-color:var(--accent-line);background:var(--soft);color:var(--accent)}
.chips button.on{background:var(--accent);border-color:var(--accent);color:#fff}
/* 宽屏下日期条单行横滑（避免第 9、10 天单独掉到第二行） */
@media (min-width:769px){
  #daybar{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none;padding-bottom:2px}
  #daybar::-webkit-scrollbar{display:none}
}

/* ══════════ 面板 ══════════ */
.panel{display:none;padding:4px 18px 56px}
${tabRules}
.secttl{display:flex;align-items:center;gap:8px;font-size:14px;font-weight:700;margin:20px 0 10px;letter-spacing:-.01em}
.secttl::before{content:"";flex:none;width:3px;height:14px;border-radius:2px;background:var(--accent)}
.tiny{font-size:11.5px;color:var(--sub);line-height:1.7;margin:8px 2px 0}

/* ══════════ 行程：路线概览 + 日卡片（时段 → 节点） ══════════ */
.routecard{background:var(--card);border:1px solid var(--line);border-radius:var(--radius-lg);padding:14px 16px;margin:14px 0 4px;box-shadow:var(--shadow-sm)}
.routecard:empty{display:none}
.routebar{font-size:13px;color:var(--warn-ink);line-height:1.85;font-weight:600}
.routebar i{font-style:normal;color:var(--accent);margin:0 6px;font-weight:700}
.rn{color:var(--accent);font-weight:700}
.rn-home{color:var(--sub)}
.decisions{list-style:decimal;margin:12px 0 0;padding-left:18px;font-size:12.5px;color:var(--body-ink);line-height:1.8}
.decisions li{padding:8px 10px;background:var(--soft);border-radius:10px}
.decisions li+li{margin-top:6px}
.decisions li::marker{color:var(--accent);font-weight:700}
.daycard{background:var(--card);border:1px solid var(--line);border-radius:var(--radius-lg);margin-top:12px;padding:16px 18px;box-shadow:var(--shadow-sm)}
.dayhd{display:flex;align-items:center;gap:10px;margin-bottom:10px}
.dbadge{flex:none;background:var(--accent);color:#fff;border-radius:8px;padding:4px 10px;font-size:12px;font-weight:700;letter-spacing:.02em;line-height:1.4}
.dayhd h2{font-size:15px;margin:0;font-weight:700;line-height:1.5;letter-spacing:-.01em;min-width:0;overflow-wrap:anywhere}
.slots{list-style:none;margin:0;padding:0}
.livegrp{padding:2px 0 4px}
.livegrp+.livegrp{border-top:1px dashed var(--line);margin-top:6px;padding-top:8px}
.livegrphead{display:flex;align-items:center;gap:8px;min-height:22px}
.livegrphead .lab{flex:none;width:34px;color:var(--accent);font-weight:700;font-size:12px;line-height:1.9;white-space:nowrap}
.livegrphead .grpsum{flex:1;min-width:0;font-size:11.5px;color:var(--sub);text-align:right;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.livenodes{list-style:none;margin:0;padding:0}
.livenode{font-size:13px;line-height:1.8;padding:6px 0}
.livenode+.livenode{border-top:1px dashed var(--line)}
.noderow{display:flex;align-items:flex-start;gap:8px;min-width:0}
.livenode.sub .noderow{padding-left:40px;align-items:flex-start}
.nodebody{flex:1;min-width:0;display:flex;flex-direction:column;align-items:flex-start;gap:4px}
.nodelab{flex:none;min-width:34px;font-size:11.5px;font-weight:700;color:var(--muted);line-height:1.95;white-space:nowrap}
.livebody{flex:1;min-width:0}
.livenode p{margin:0;color:var(--body-ink);overflow-wrap:anywhere}
.livenode.meal .livebody p{color:var(--warn-ink)}
.livenode.meal .nodelab{color:var(--city)}
.livenode.meal .livebody{background:var(--warn);border-radius:10px;padding:4px 10px}
.livedetail{list-style:none;margin:4px 0 0;padding:0 0 0 42px;font-size:11.5px;color:var(--sub);line-height:1.7}
.nodebody .livedetail{padding-left:0;margin-top:2px}
.livedetail li{overflow-wrap:anywhere}
.daynote{margin-top:10px;padding:10px 12px;background:var(--soft);border-radius:10px;font-size:12px;color:var(--body-ink);line-height:1.75}
.dayfoot{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:10px;padding-top:8px;border-top:1px dashed var(--line)}
.daysum{flex:1;min-width:0;font-size:12px;color:var(--sub);line-height:1.8}
.spot{display:inline-block;max-width:100%;font-size:12.5px;font-weight:600;line-height:1.55;border:1px solid var(--line);background:var(--soft);border-radius:10px;padding:6px 10px;color:var(--ink);white-space:normal;overflow-wrap:anywhere}
.spot-link{cursor:pointer}
.spot-link:hover,.spot-link:focus-visible{border-color:var(--accent);outline:none}
.spot.on{border-color:var(--accent);background:var(--warn);color:var(--warn-ink)}
.spot .st{font-style:normal;color:var(--city);font-size:11px;margin-left:6px;font-weight:700;white-space:nowrap}
.spot .vd{font-style:normal;color:var(--sub);font-size:11px;margin-left:6px;white-space:nowrap}
.spot.skip{color:var(--muted);border-color:var(--line);background:var(--bg)}
.spot.skip .st{color:var(--muted)}
.mini{--c:var(--city);display:block;flex:1;min-width:0;background:var(--card);border:1px solid var(--line);border-left:3px solid var(--c);border-radius:10px;padding:8px 10px}
.mini .top{display:flex;align-items:center;flex-wrap:wrap;gap:6px;font-size:12px;line-height:1.55;color:var(--ink);font-weight:600;min-width:0}
.mini .top>span:last-child{min-width:0;overflow-wrap:anywhere}
.mini .mini-mode{flex:none;font-size:10.5px;font-weight:700;color:#fff;background:var(--c);border-radius:999px;padding:1px 7px;white-space:nowrap}
.mini .meta2{font-size:11.5px;color:var(--sub);margin-top:2px;line-height:1.6}
.mini .how2,.mini .line2,.mini .time2,.mini .buy2,.mini .cny2{overflow-wrap:anywhere}
.mini .how2,.mini .line2{font-size:11.5px;color:var(--body-ink);margin-top:4px;line-height:1.7}
.mini .line2 b,.mini .how2 b{color:var(--accent)}
.mini .time2{font-size:11.5px;color:var(--warn-ink);margin-top:4px;line-height:1.7}
.mini .time2 b{color:var(--city)}
.mini .buy2{font-size:11.5px;color:var(--accent);background:var(--soft);border-radius:6px;padding:4px 8px;margin-top:4px;line-height:1.65}
.mini .buy2 b{color:var(--accent)}
.mini .cny2{font-size:11.5px;color:var(--warn-ink);background:var(--warn);border-radius:6px;padding:4px 8px;margin-top:4px;line-height:1.65}
.t-air{--c:var(--air)}.t-road{--c:var(--road)}.t-city{--c:var(--city)}.t-walk{--c:var(--walk)}.t-within{--c:var(--within)}
details.more2{margin-top:4px}
details.more2>summary{font-size:11.5px;color:var(--accent);cursor:pointer;list-style:none;outline:none}
details.more2>summary::-webkit-details-marker{display:none}
details.more2>summary::before{content:"▸ ";font-size:11px}
details.more2[open]>summary::before{content:"▾ "}

/* ══════════ 费用：自适应 + 数字列对齐 ══════════ */
.tablewrap{border:1px solid var(--line);border-radius:12px;background:var(--card);margin-bottom:10px;overflow:hidden}
table{border-collapse:collapse;width:100%;table-layout:fixed;font-size:11.5px;font-variant-numeric:tabular-nums}
th,td{padding:8px 6px;border-bottom:1px solid var(--line);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
thead th{background:var(--bg);color:var(--sub);font-weight:700;text-align:right;font-size:11px;letter-spacing:.02em}
th:first-child,td:first-child{text-align:left}
th:not(:first-child),td:not(:first-child){text-align:right}
tbody tr:last-child td{border-bottom:0}
tr.sum td{background:var(--warn);color:var(--warn-ink);font-weight:700}
tr.daygrp td{background:var(--soft);color:var(--accent);font-weight:700;font-size:11px;letter-spacing:.02em;text-align:left}
tr.empty td{color:var(--sub);text-align:left}
td.act{color:var(--accent);font-weight:700}
.scope{background:var(--warn);border:1px solid #fed7aa;border-radius:12px;padding:10px 12px;font-size:12px;color:var(--warn-ink);line-height:1.8;margin:12px 0 8px}
.costsum{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:10px 0 4px}
.costsum>div{background:var(--soft);border-radius:10px;padding:10px 4px;text-align:center;min-width:0}
.costsum b{display:block;color:var(--accent);font-size:14px;font-weight:700;line-height:1.4;white-space:normal;overflow-wrap:anywhere}
.costsum span{display:block;font-size:11.5px;color:var(--body-ink);margin-top:3px;line-height:1.5}
.costtable{table-layout:fixed;font-size:11px}
.costtable th,.costtable td{padding:6px 4px}
.costtable td.item,.costtable td.note{white-space:normal;line-height:1.55;overflow-wrap:anywhere}
.costtable td.note{text-align:left;color:var(--body-ink)}

/* 费用与总览面板：与行程日卡保持同一套卡片层级与留白 */
.sidehead .frow{margin-top:6px}
.sidehead .frow:last-child{margin-bottom:0}
.ovcard{background:var(--card);border:1px solid var(--line);border-radius:14px;box-shadow:var(--shadow-sm);padding:14px;margin:12px 0 4px}
.ovcard>.secttl{margin:0 0 10px}
.ovmeta{display:flex;align-items:center;justify-content:space-between;gap:6px 12px;flex-wrap:wrap;font-size:12px;color:var(--sub);line-height:1.6;margin-bottom:10px}
.ovmeta b{color:var(--accent);font-weight:700}
#costsum.costsum{gap:8px;margin:0}
#costsum.costsum>div{background:var(--soft);border:1px solid transparent;border-radius:10px;padding:10px 6px;box-shadow:none}
#costsum.costsum b{font-size:15px}
.ovcard .scope{margin:10px 0 0;padding:8px 10px;border:1px solid var(--line);border-radius:10px;background:var(--soft);color:var(--sub);font-size:11.5px;line-height:1.7}
.ovcard .scope b{color:var(--ink)}
#costactualnote .tiny{margin:6px 2px 0}
#costpanel>.secttl{margin:22px 0 10px}
#costpanel>.tablewrap{background:var(--card);border:1px solid var(--line);border-radius:14px;box-shadow:var(--shadow-sm);overflow-x:auto;-webkit-overflow-scrolling:touch}
#costpanel table.costtable{min-width:640px;table-layout:fixed;font-size:12px}
#costpanel .costtable th,#costpanel .costtable td{white-space:normal;overflow:visible;text-overflow:clip;vertical-align:top;padding:9px 6px;line-height:1.6;overflow-wrap:anywhere}
#costpanel .costtable th{color:var(--sub);font-weight:700}
#costpanel .costtable td.item,#costpanel .costtable td.note{white-space:normal}

/* 总览与提醒 */
.kpis{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin:0}
.kpis:empty{display:none}
.kpi{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:10px 12px;box-shadow:var(--shadow-sm);min-width:0}
.kpi b{display:block;color:var(--accent);font-size:14px;font-weight:700;line-height:1.45;white-space:normal;overflow-wrap:anywhere}
.kpi span{display:block;font-size:11.5px;color:var(--body-ink);line-height:1.55;margin-top:3px;overflow-wrap:anywhere}
.kpis+.routecard{margin-top:12px}
#staypanel .routecard{padding:16px;margin:12px 0 4px}
#staypanel #staylist .staycard{padding:14px 16px;border-radius:14px}
.staycard{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px;margin-bottom:10px;box-shadow:var(--shadow-sm)}
.stayhd{font-size:13px;font-weight:700;color:var(--accent);margin-bottom:8px}
.stayrow{display:flex;gap:10px;font-size:12.5px;line-height:1.75;margin-top:4px}
.stayrow>b{flex:none;width:66px;color:var(--muted);font-weight:700;font-size:12px}
.stayrow>div{flex:1;min-width:0;color:var(--body-ink);overflow-wrap:anywhere}
#reminderlist{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px 14px;box-shadow:var(--shadow-sm);margin-bottom:10px}
#reminderlist .tips{list-style:none;margin:0;padding:0;display:grid;gap:8px}
#reminderlist .tips li{padding:10px 12px;background:var(--soft);border-radius:10px}
#reminderlist .tips li+li{margin-top:0}
.tips{margin:0;padding-left:20px;font-size:12.5px;color:var(--body-ink);line-height:1.8}
.tips li+li{margin-top:4px}
.tips b{color:var(--accent)}

/* ══════════ 地图容器（仅占位 + 序列化数据，SDK 由宿主注入） ══════════ */
#map{flex:1;height:100vh;min-width:0;background:var(--bg);position:relative;overflow:hidden}
.maphint{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);font-size:12.5px;color:var(--muted);text-align:center;line-height:1.9;padding:0 24px}
/* 导出行程地图（内联 SVG + 公开栅格瓦片，零外网依赖也能看点位与连线） */
.mpsvg{position:absolute;inset:0;display:flex;flex-direction:column;background:var(--bg)}
.mpsvg__stage{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;overflow:hidden;position:relative}
.mpsvg__canvas{max-width:100%;max-height:100%;width:auto;height:auto}
.mpsvg__view{position:absolute;inset:0;overflow:hidden;background:#eef2f5;cursor:grab;touch-action:none;user-select:none}
.mpsvg__view.dragging{cursor:grabbing}
.mpsvg__tiles{position:absolute;inset:0}
.mpsvg__tiles img{position:absolute;width:256px;height:256px;pointer-events:none;-webkit-user-drag:none;user-select:none}
.mpsvg__overlay{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.mpsvg__zoom{position:absolute;right:14px;bottom:14px;z-index:3;display:flex;flex-direction:column;gap:6px}
.mpsvg__zoom button{width:34px;height:34px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:var(--accent);font-size:17px;font-weight:700;line-height:1;cursor:pointer;box-shadow:var(--shadow-sm);font-family:inherit}
.mpsvg__zoom button:hover{background:var(--soft);border-color:var(--accent-line)}
.mpsvg__head{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:10px 14px 4px;font-size:11.5px;color:var(--sub)}
.mpsvg__lgs{margin-left:auto;display:flex;align-items:center;gap:10px}
.mpsvg__lg{display:inline-flex;align-items:center;gap:4px;white-space:nowrap}
.mpsvg__lg i{width:14px;height:4px;border-radius:2px;display:inline-block}
.mpsvg__canvas{flex:1;width:100%;min-height:0}
.mpsvg__lb{font-size:11px;fill:var(--sub);paint-order:stroke;stroke:var(--bg);stroke-width:3px;stroke-linejoin:round}

/* ══════════ 嵌入模式：填满宿主容器，导航归属宿主 ══════════ */
#app[data-layout="embedded"]{height:100%;min-height:0}
#app[data-layout="embedded"] #side{width:min(520px,52%);height:100%;border-right:1px solid var(--line);background:var(--bg)}
#app[data-layout="embedded"] .sidehead{padding:10px 14px 8px}
#app[data-layout="embedded"] h1,#app[data-layout="embedded"] .tripsub,#app[data-layout="embedded"] #sidetoggle{display:none}
#app[data-layout="embedded"] .panel{padding:4px 14px 40px}
#app[data-layout="embedded"] #map{height:auto;margin:14px 14px 14px 0;border:1px solid var(--line);border-radius:var(--radius-lg);background:var(--card);box-shadow:var(--shadow-sm)}

/* 嵌入侧栏（≤520px）与手机：费用表改为逐条卡片，避免 8 列挤在一起或横向截断 */
#app[data-layout="embedded"] #costpanel .tablewrap{overflow:visible;border:0;border-radius:0;background:transparent;box-shadow:none;margin-bottom:0}
#app[data-layout="embedded"] #costpanel table.costtable{display:block;width:100%;min-width:0;table-layout:auto;font-size:12px}
#app[data-layout="embedded"] #costpanel .costtable colgroup,
#app[data-layout="embedded"] #costpanel .costtable thead{display:none}
#app[data-layout="embedded"] #costpanel .costtable tbody{display:block}
#app[data-layout="embedded"] #costdetail tr.daygrp{display:block;margin:12px 0 6px;padding:0;border:0;background:transparent}
#app[data-layout="embedded"] #costdetail tr.daygrp td{display:block;padding:6px 10px;border:0;border-radius:8px;background:var(--soft);color:var(--accent);font-weight:700;font-size:12px;line-height:1.6;text-align:left;white-space:normal}
#app[data-layout="embedded"] #costdetail tr:not(.daygrp):not(.sum):not(.empty),
#app[data-layout="embedded"] #costtypesum tr:not(.sum):not(.empty){display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 12px;margin:0 0 8px;padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:var(--card);box-shadow:var(--shadow-sm)}
#app[data-layout="embedded"] #costdetail tr:not(.daygrp):not(.sum):not(.empty) td,
#app[data-layout="embedded"] #costtypesum tr:not(.sum):not(.empty) td{display:flex;align-items:baseline;justify-content:space-between;gap:8px;min-width:0;padding:0;border:0;background:transparent;color:var(--body-ink);font-size:12px;line-height:1.65;text-align:right;white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:anywhere}
#app[data-layout="embedded"] #costdetail tr:not(.daygrp):not(.sum):not(.empty) td::before,
#app[data-layout="embedded"] #costtypesum tr:not(.sum):not(.empty) td::before{flex:none;color:var(--muted);font-size:11px;font-weight:700}
#app[data-layout="embedded"] #costdetail tr:not(.daygrp):not(.sum):not(.empty) td.item,
#app[data-layout="embedded"] #costdetail tr:not(.daygrp):not(.sum):not(.empty) td.note{grid-column:1 / -1;justify-content:flex-start;text-align:left}
#app[data-layout="embedded"] #costdetail tr:not(.daygrp):not(.sum):not(.empty) td.item{color:var(--ink);font-weight:700}
#app[data-layout="embedded"] #costdetail tr:not(.daygrp):not(.sum):not(.empty) td.note{color:var(--sub);font-size:11.5px}
#app[data-layout="embedded"] #costdetail tr:not(.daygrp):not(.sum):not(.empty) td:nth-child(1)::before{content:"日期"}
#app[data-layout="embedded"] #costdetail tr:not(.daygrp):not(.sum):not(.empty) td:nth-child(2)::before{content:"类型"}
#app[data-layout="embedded"] #costdetail tr:not(.daygrp):not(.sum):not(.empty) td.item::before{content:"项目"}
#app[data-layout="embedded"] #costdetail tr:not(.daygrp):not(.sum):not(.empty) td:nth-child(4)::before{content:"节俭"}
#app[data-layout="embedded"] #costdetail tr:not(.daygrp):not(.sum):not(.empty) td:nth-child(5)::before{content:"舒适"}
#app[data-layout="embedded"] #costdetail tr:not(.daygrp):not(.sum):not(.empty) td:nth-child(6)::before{content:"均价"}
#app[data-layout="embedded"] #costdetail tr:not(.daygrp):not(.sum):not(.empty) td.act::before{content:"实际"}
#app[data-layout="embedded"] #costdetail tr:not(.daygrp):not(.sum):not(.empty) td.note::before{content:"说明"}
#app[data-layout="embedded"] #costtypesum tr:not(.sum):not(.empty) td:nth-child(1)::before{content:"类型";color:var(--accent)}
#app[data-layout="embedded"] #costtypesum tr:not(.sum):not(.empty) td:nth-child(2)::before{content:"节俭"}
#app[data-layout="embedded"] #costtypesum tr:not(.sum):not(.empty) td:nth-child(3)::before{content:"舒适"}
#app[data-layout="embedded"] #costtypesum tr:not(.sum):not(.empty) td:nth-child(4)::before{content:"均价"}
#app[data-layout="embedded"] #costtypesum tr:not(.sum):not(.empty) td.act::before{content:"实际"}
#app[data-layout="embedded"] #costdetail tr.sum,
#app[data-layout="embedded"] #costtypesum tr.sum{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 12px;margin:10px 0 4px;padding:10px 12px;border:0;border-radius:12px;background:var(--warn);color:var(--warn-ink)}
#app[data-layout="embedded"] #costdetail tr.sum td,
#app[data-layout="embedded"] #costtypesum tr.sum td{display:flex;align-items:baseline;justify-content:space-between;gap:8px;min-width:0;padding:0;border:0;background:transparent;color:inherit;font-size:12px;font-weight:700;line-height:1.65;text-align:right;white-space:normal;overflow:visible;overflow-wrap:anywhere}
#app[data-layout="embedded"] #costdetail tr.sum td::before,
#app[data-layout="embedded"] #costtypesum tr.sum td::before{flex:none;color:var(--warn-ink);font-size:11px;font-weight:700;opacity:.78}
#app[data-layout="embedded"] #costdetail tr.sum td:first-child,
#app[data-layout="embedded"] #costtypesum tr.sum td:first-child{grid-column:1 / -1;justify-content:flex-start;font-size:12px}
#app[data-layout="embedded"] #costdetail tr.sum td.note{grid-column:1 / -1;justify-content:flex-start;text-align:left;font-weight:600}
#app[data-layout="embedded"] #costdetail tr.sum td:nth-child(2)::before,
#app[data-layout="embedded"] #costtypesum tr.sum td:nth-child(2)::before{content:"节俭"}
#app[data-layout="embedded"] #costdetail tr.sum td:nth-child(3)::before,
#app[data-layout="embedded"] #costtypesum tr.sum td:nth-child(3)::before{content:"舒适"}
#app[data-layout="embedded"] #costdetail tr.sum td:nth-child(4)::before,
#app[data-layout="embedded"] #costtypesum tr.sum td:nth-child(4)::before{content:"均价"}
#app[data-layout="embedded"] #costdetail tr.sum td.act::before,
#app[data-layout="embedded"] #costtypesum tr.sum td.act::before{content:"实际"}
#app[data-layout="embedded"] #costdetail tr.sum td.note::before{content:""}
#app[data-layout="embedded"] #costdetail tr.empty,
#app[data-layout="embedded"] #costtypesum tr.empty{display:block;margin:0 0 8px;padding:12px;border:1px dashed var(--line);border-radius:12px;background:var(--card)}
#app[data-layout="embedded"] #costdetail tr.empty td,
#app[data-layout="embedded"] #costtypesum tr.empty td{display:block;padding:0;border:0;color:var(--sub);font-size:12px;text-align:left;white-space:normal}
#app[data-layout="embedded"] .kpis,
#app[data-layout="embedded"] #costsum.costsum{grid-template-columns:repeat(2,minmax(0,1fr))}

/* ══════════ 窄屏（≤900px）：单列 + 地图顶部卡片 + 单层滚动 ══════════ */
@media (max-width:768px){
  #app,#app[data-layout="embedded"]{flex-direction:column;height:auto;min-height:0}
  #side,#app[data-layout="embedded"] #side{width:100%;height:auto;overflow:visible;border-right:0;border-bottom:0}
  #map{order:-1;flex:none;width:auto;height:220px;margin:12px 12px 0;border:1px solid var(--line);border-radius:var(--radius-lg);background:var(--card);box-shadow:var(--shadow-sm)}
  #app[data-layout="embedded"] #map{height:200px;margin:0 0 12px}
  .sidehead,#app[data-layout="embedded"] .sidehead{padding:12px 14px 10px}
  #sidetoggle{display:none}
  body.collapsed #side,body:has(#collapse-toggle:checked) #side{width:100%}
  body.collapsed .sidehead>*:not(#sidetoggle){display:flex}
  .panel,#app[data-layout="embedded"] .panel{padding:4px 14px 32px}
  h1{font-size:17px;padding-right:0}
  .tripsub{padding-right:0;margin-bottom:10px}
  .kpis,.costsum{grid-template-columns:repeat(2,1fr)}
  .daycard{padding:14px}
  .livenode{font-size:12.5px}
  .livenode.sub .noderow{padding-left:10px}
  .livedetail{padding-left:10px}
  .tablewrap{overflow-x:auto;-webkit-overflow-scrolling:touch}
  .costtable{font-size:11px}
}

@media (max-width:420px){
  .tabs{border-radius:10px}
  .tab{font-size:12px;padding:5px 4px}
  .chips button{font-size:11.5px;padding:3px 9px}
  .dayhd h2{font-size:14px}
  .livegrphead .lab,.nodelab{font-size:11.5px}
  .dayfoot{gap:6px}
  .costsum b,.kpi b{font-size:13px}
  .costtable{font-size:10.5px}
  .costtable th,.costtable td{padding:5px 3px}
  .daycard{padding:12px}
}

@media (prefers-reduced-motion:reduce){
  *{transition:none!important;animation:none!important}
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
  /** 渲染布局（默认独立文档）。 */
  layout?: RenderLayout;
}

/**
 * 渲染骨架 HTML（`<div id="app">…</div>`）。
 *
 * @param ctx 渲染上下文
 * @param data 行程数据（用于填充标题与静态内容）
 * @param options Tab / 布局选项
 */
export function renderSkeleton(
  ctx: RenderContext,
  data: TripData,
  options: SkeletonOptions,
): string {
  const tabs = options.tabs;
  const layout: RenderLayout = options.layout ?? 'standalone';
  const hasTrip = tabs.includes('trip');
  const hasCost = tabs.includes('cost');
  const hasStay = tabs.includes('stay');

  const dayChips = [
    `<button type="button" class="chip on" data-day="0">全部日期</button>`,
    ...data.days.map(
      (day) => `<button type="button" class="chip" data-day="${day.day_no}">D${day.day_no}</button>`,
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

  /**
   * 筛选统一放在**吸顶头部**（Tab 下方）：行程只有日期，费用有日期与类型。
   * 切换 Tab 时由运行时切换对应的筛选行，滚动时始终够得着。
   */
  const tripFilters =
    `<div class="frow" id="dayfrow"><span class="flab">日期</span><div class="chips" id="daybar">${dayChips}</div></div>`;
  const costFilterHidden = hasTrip ? ' hidden' : '';
  const costFilters =
    `<div class="frow${costFilterHidden}" id="costdayfrow"><span class="flab">日期</span><div class="chips" id="costdaybar">${costDayChips}</div></div>` +
    `<div class="frow${costFilterHidden}" id="costtypefrow"><span class="flab">类型</span><div class="chips" id="costtypebar">${costTypeChips}</div></div>`;

  const panels: string[] = [];

  if (hasTrip) {
    panels.push(
      `<section class="panel" data-panel="trip" data-sk="panel-trip">` +
        `<div id="daylist" data-sk="daylist">${renderDayCards(ctx, data)}</div>` +
        `</section>`,
    );
  }

  if (hasCost) {
    panels.push(
      `<section class="panel" id="costpanel" data-panel="cost" data-sk="panel-cost">` +
        `<section class="ovcard" data-testid="cost-overview">` +
        `<div class="secttl">费用概览</div>` +
        `<div class="ovmeta" id="costoverviewmeta">${renderCostOverviewMeta(ctx, data)}</div>` +
        `<div class="costsum" id="costsum" data-sk="costsum">${renderCostSummary(ctx, data)}</div>` +
        `<div class="scope" id="costscope">${renderCostScope(ctx, data)}</div>` +
        `<div id="costactualnote"></div>` +
        `</section>` +
        `<div class="secttl">费用明细</div>` +
        `<div class="tablewrap"><table class="costtable">` +
        `<colgroup id="costcols">${renderCostColgroup()}</colgroup>` +
        `<thead id="costhead">${renderCostHead()}</thead>` +
        `<tbody id="costdetail" data-sk="costdetail">${renderCostDetail(ctx, data)}</tbody>` +
        `</table></div>` +
        `<div class="secttl">分类汇总</div>` +
        `<div class="tablewrap"><table class="costtable">` +
        `<thead id="costtypehead">${renderCostTypeHead()}</thead>` +
        `<tbody id="costtypesum" data-sk="costtypesum">${renderCostTypeSummary(ctx, data)}</tbody>` +
        `</table></div>` +
        `</section>`,
    );
  }

  if (hasStay) {
    panels.push(
      `<section class="panel" id="staypanel" data-panel="stay" data-sk="panel-stay">` +
        `<div class="secttl">行程总览</div>` +
        `<div class="kpis" id="kpis" data-sk="kpis">${renderKpis(ctx, data)}</div>` +
        `<div class="routecard">` +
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
    `<div id="app" data-sk="app" data-layout="${layout}">` +
    `<aside id="side" data-sk="side">` +
    stateInputs.join('') +
    `<div class="sidehead" data-sk="sidehead">` +
    `<button id="sidetoggle" type="button" data-sk="sidetoggle" title="收起侧边栏" aria-label="收起或展开侧边栏">▾ 收起</button>` +
    `<h1>${escapeHtml(data.title)}</h1>` +
    `<p class="tripsub">${escapeHtml(data.subtitle)}</p>` +
    `<div class="tabsrow" data-sk="tabs"><div class="tabs" role="tablist">${tabLabels.join('')}</div></div>` +
    (hasTrip ? tripFilters : '') +
    (hasCost ? costFilters : '') +
    `</div>` +
    panels.join('') +
    `</aside>` +
    `<div id="map" data-sk="map">${renderMapSvg(data)}</div>` +
    `</div>`
  );
}
