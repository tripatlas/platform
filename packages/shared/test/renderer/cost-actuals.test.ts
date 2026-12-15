/**
 * 费用明细「实际记账」列：渲染器只做机制（列名 / 口径说明由宿主注入）。
 * 覆盖：金额按分展示、同名类别匹配、同日同类别防重复、合计口径、
 * 空交集 0 + 空态、分类汇总按筛选日期范围求和、无 actuals 时不渲染该列。
 */
import { describe, expect, it } from 'vitest';

import {
  buildRenderContext,
  renderCostColgroup,
  renderCostDetail,
  renderCostHead,
  renderCostOverviewMeta,
  renderCostTypeHead,
  renderCostTypeSummary,
  renderTripHtml,
  type CostActuals,
} from '../../src/renderer/index.js';
import { loadMigratedTrip } from '../helpers/fixture.js';

const ctx = buildRenderContext();
const baseTrip = loadMigratedTrip();
const day1 = baseTrip.days[0]!;
const day2 = baseTrip.days[1]!;

function makeActuals(overrides: Partial<CostActuals> = {}): CostActuals {
  return {
    header: '实际记账',
    note: '实际记账 = 已记账单金额（元），与上方预算估算并列展示、不可相加。',
    categories: ['住宿', '餐饮'],
    by_day: { [String(day1.day_no)]: 12345, [String(day2.day_no)]: 5000 },
    by_day_category: {
      [`${day1.day_no}|餐饮`]: 12345,
      [`${day2.day_no}|住宿`]: 5000,
    },
    ...overrides,
  };
}

/** 从 tbody HTML 中拆出每条 `<tr>`。 */
function rowsOf(html: string): string[] {
  return html.match(/<tr[\s\S]*?<\/tr>/g) ?? [];
}

describe('费用明细 · 实际记账列（渲染器机制）', () => {
  it('表头 / 列组：有 actuals 时追加宿主给的列名，没有时不出现', () => {
    const withActuals = renderCostHead(makeActuals());
    expect(withActuals).toContain('<th>实际记账</th>');
    expect(withActuals.indexOf('实际记账')).toBeGreaterThan(withActuals.indexOf('均价'));
    expect(withActuals.indexOf('实际记账')).toBeLessThan(withActuals.indexOf('情况说明'));
    expect(renderCostColgroup(makeActuals()).match(/<col /g)?.length).toBe(8);
    expect(renderCostColgroup().match(/<col /g)?.length).toBe(7);
    expect(renderCostHead()).not.toContain('实际记账');
    expect(renderCostTypeHead(makeActuals())).toContain('<th>实际记账</th>');
    expect(renderCostTypeHead()).not.toContain('实际记账');
  });

  it('日分组行 = 当天合计（分 → 元精确展示）；明细行同名类别显示实际金额', () => {
    const html = renderCostDetail(ctx, baseTrip, { day_no: day1.day_no }, makeActuals());
    const rows = rowsOf(html);
    const dayGrp = rows.find((row) => row.includes('class="daygrp"'))!;
    expect(dayGrp).toContain('当天实际 ¥123.45');
    expect(dayGrp).toContain('colspan="8"');
    const foodRow = rows.find(
      (row) => !row.includes('class="daygrp"') && !row.includes('class="sum"') && row.includes('餐饮'),
    )!;
    expect(foodRow).toContain('<td class="act">¥123.45</td>');
  });

  it('同日同类别多条预算行：实际金额只在第一行显示，其余「—」，概览合计不翻倍', () => {
    const trip = structuredClone(baseTrip);
    const food = trip.budget_items.find(
      (item) => item.day_no === day1.day_no && item.category === '餐饮',
    )!;
    trip.budget_items.push({ ...food, item: `${food.item}（第二项）` });
    const filter = { day_no: day1.day_no, category: '餐饮' };
    const actuals = makeActuals({ by_day: { [String(day1.day_no)]: 12345 } });
    const html = renderCostDetail(ctx, trip, filter, actuals);
    const rows = rowsOf(html);
    const dataRows = rows.filter((row) => !row.includes('class="daygrp"'));
    expect(dataRows.length).toBe(2);
    expect(dataRows[0]).toContain('<td class="act">¥123.45</td>');
    expect(dataRows[1]).toContain('<td class="act">—</td>');
    expect(html).not.toContain('class="sum"');
    const meta = renderCostOverviewMeta(ctx, trip, filter, actuals);
    expect(meta).toContain('当前筛选 <b>2</b> 项');
    expect(meta).toContain('实际记账合计 <b>¥123.45</b>');
  });

  it('无同名账单类别（机票 / 当地交通）：明细显示「—」，概览合计显示「—（无对应账单类别）」', () => {
    const filter = { day_no: day1.day_no, category: '机票' };
    const actuals = makeActuals();
    const html = renderCostDetail(ctx, baseTrip, filter, actuals);
    expect(html).not.toContain('¥0');
    const rows = rowsOf(html);
    const dataRow = rows.find((row) => !row.includes('class="daygrp"'))!;
    expect(dataRow).toContain('<td class="act">—</td>');
    const meta = renderCostOverviewMeta(ctx, baseTrip, filter, actuals);
    expect(meta).not.toContain('¥0');
    expect(meta).toContain('—（无对应账单类别）');
  });

  it('筛选交集为空：明细输出空态行，概览给出 0 项与 ¥0 合计', () => {
    const filter = { day_no: 99 };
    const html = renderCostDetail(ctx, baseTrip, filter, makeActuals());
    expect(html).toContain('当前筛选下没有费用条目');
    expect(html).not.toContain('<td class="act">');
    expect(html).not.toContain('¥123.45');
    const meta = renderCostOverviewMeta(ctx, baseTrip, filter, makeActuals());
    expect(meta).toContain('当前筛选 <b>0</b> 项');
    expect(meta).toContain('实际记账合计 <b>¥0</b>');
  });

  it('分类汇总：实际金额只在筛选日期范围内求和，不再重复合计行', () => {
    const html = renderCostTypeSummary(ctx, baseTrip, { day_no: day1.day_no }, makeActuals());
    const rows = rowsOf(html);
    const food = rows.find((row) => row.includes('<td>餐饮</td>'))!;
    const hotel = rows.find((row) => row.includes('<td>住宿</td>'))!;
    expect(food).toContain('<td class="act">¥123.45</td>');
    expect(hotel).toContain('<td class="act">—</td>');
    expect(html).not.toContain('class="sum"');
  });

  it('不注入 actuals 时（导出 / 分享）产物不出现列名与口径说明', () => {
    const exported = renderTripHtml(baseTrip);
    expect(exported).not.toContain('实际记账');
    expect(exported).not.toContain('已记账单金额');
    expect(exported).not.toContain('当天实际');
  });
});
