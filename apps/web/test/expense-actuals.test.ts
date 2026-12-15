/**
 * 「实际记账」列数据通路（宿主侧）：分 → 渲染器 → 精确展示（无浮点中间值）。
 */
import { describe, expect, it } from 'vitest';
import {
  buildRenderContext,
  renderCostDetail,
  renderCostOverviewMeta,
  renderCostTypeSummary,
} from '@tripatlas/shared/renderer';
import type { Expense } from '@tripatlas/shared/types';

import {
  ACTUAL_COLUMN_HEADER,
  ACTUAL_COLUMN_NOTE,
  buildCostActuals,
  buildCostActualsForTrip,
} from '../src/lib/expenseActuals';
import { buildReferenceTrip } from '../src/data/referenceTrip';

function expense(
  id: string,
  amount: number,
  occurredOn: string,
  category: Expense['category'],
): Expense {
  return {
    id,
    occurred_on: occurredOn,
    phase_auto: true,
    category,
    payment_method: '未指定',
    payer_id: 'm1',
    amount,
    currency: 'CNY',
    unit_basis: 'per_group',
    split_mode: 'equal',
    participants: ['m1'],
    shares: { m1: amount },
  } as Expense;
}

describe('buildCostActuals / buildCostActualsForTrip', () => {
  it('null / undefined（未加载成功 / 无读取能力）→ 不提供列；空数组 → 列照常渲染但全「—」', () => {
    expect(buildCostActuals(null)).toBeNull();
    expect(buildCostActuals(undefined)).toBeNull();
    expect(buildCostActualsForTrip(buildReferenceTrip(), null)).toBeNull();

    const empty = buildCostActuals([])!;
    expect(empty).not.toBeNull();
    expect(empty.header).toBe(ACTUAL_COLUMN_HEADER);
    expect(empty.note).toBe(ACTUAL_COLUMN_NOTE);
    expect(empty.categories).toEqual([]);
    expect(empty.by_day).toEqual({});
    expect(empty.by_day_category).toEqual({});
  });

  it('账单按日期对齐到第几天，金额全程保持整数分（不做 ÷100 浮点）', () => {
    const days = [
      { day_no: 1, date: '2031-05-01' },
      { day_no: 2, date: '2031-05-02' },
    ];
    const actuals = buildCostActualsForTrip({ days }, [
      expense('e1', 5000, '2031-05-01', '餐饮'),
      expense('e2', 1250, '2031-05-01', '餐饮'),
      expense('e3', 8000, '2031-05-02', '住宿'),
      expense('e4', 999, '2031-06-01', '餐饮'), // 不在行程日期内 → 不归日
    ])!;

    expect(actuals.categories).toEqual(['住宿', '餐饮']);
    expect(actuals.by_day).toEqual({ '1': 6250, '2': 8000 });
    expect(actuals.by_day_category).toEqual({
      '1|餐饮': 6250,
      '2|住宿': 8000,
    });
    // 整数分：12345 就是 12345，不能变成 123
    expect(buildCostActuals([expense('e5', 12345, '2031-05-01', '餐饮')])!.by_day).toEqual({
      '2031-05-01': 12345,
    });
  });

  it('传给渲染器：分 → 元精确格式（¥123.45），同名类别才显示，合计与分类汇总同步', () => {
    const trip = buildReferenceTrip();
    const day1 = trip.days[0]!;
    const day2 = trip.days[1]!;
    const actuals = buildCostActualsForTrip(trip, [
      expense('e1', 12345, day1.date!, '餐饮'),
      expense('e2', 5000, day2.date!, '住宿'),
    ])!;
    const ctx = buildRenderContext();

    const detail = renderCostDetail(ctx, trip, { day_no: day1.day_no, category: '餐饮' }, actuals);
    expect(detail).toContain('<td class="act">¥123.45</td>');
    expect(detail).toContain('当天实际 ¥123.45');
    // 机票没有同名账单类别 → 概览合计不显示 ¥0，而是明确提示无对应类别
    const airMeta = renderCostOverviewMeta(ctx, trip, { day_no: day1.day_no, category: '机票' }, actuals);
    expect(airMeta).toContain('—（无对应账单类别）');
    const overview = renderCostOverviewMeta(ctx, trip, { day_no: day1.day_no }, actuals);
    expect(overview).toContain('¥123.45');

    const summary = renderCostTypeSummary(ctx, trip, { day_no: day1.day_no }, actuals);
    const foodRow = summary.match(/<tr><td>餐饮<\/td>[\s\S]*?<\/tr>/)?.[0] ?? '';
    expect(foodRow).toContain('¥123.45');
    const hotelRow = summary.match(/<tr><td>住宿<\/td>[\s\S]*?<\/tr>/)?.[0] ?? '';
    expect(hotelRow).toContain('<td class="act">—</td>');
  });
});
