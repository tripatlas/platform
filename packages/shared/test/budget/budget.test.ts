/**
 * A. 预算基线回归（真实参考数据断言）。
 * ---------------------------------------------------------------
 * 参考样例《2027 示例行程》的 38 条预算项：
 * 节俭 ¥17,540 / 舒适 ¥29,630 / 均价 ¥23,585 / 人均 ¥7,862（÷3）。
 */
import { describe, expect, it } from 'vitest';

import { summarizeBudget, summarizeBudgetByCategory } from '../../src/budget/index.js';
import { loadMigratedTrip } from '../helpers/fixture.js';

describe('A · 预算基线（38 条真实预算项）', () => {
  const trip = loadMigratedTrip();
  const summary = summarizeBudget(trip.budget_items, trip.meta.travelers);

  it('预算项共 38 条', () => {
    expect(trip.budget_items).toHaveLength(38);
    expect(summary.item_count).toBe(38);
  });

  it('合计：节俭 ¥17,540 / 舒适 ¥29,630 / 均价 ¥23,585 / 人均 ¥7,862（÷3）', () => {
    expect(summary.low).toBe(17540);
    expect(summary.high).toBe(29630);
    expect(summary.avg).toBe(23585);
    expect(summary.per_person).toBe(7862);
  });

  it('逐项均价之和与合计均价一致（口径自洽）', () => {
    expect(summary.avg_of_items).toBe(23585);
    expect(summary.avg).toBe(summary.avg_of_items);
  });

  it('分类别合计：机票 7800/11700、住宿 3200/7200、当地交通 1800/3200、门票 2040/3330、餐饮 2700/4200', () => {
    const byCategory = Object.fromEntries(
      summarizeBudgetByCategory(trip.budget_items).map((row) => [row.category, row]),
    );

    expect(byCategory['机票']).toMatchObject({ low: 7800, high: 11700, count: 3 });
    expect(byCategory['住宿']).toMatchObject({ low: 3200, high: 7200, count: 8 });
    expect(byCategory['当地交通']).toMatchObject({ low: 1800, high: 3200, count: 9 });
    expect(byCategory['门票']).toMatchObject({ low: 2040, high: 3330, count: 9 });
    expect(byCategory['餐饮']).toMatchObject({ low: 2700, high: 4200, count: 9 });

    // 分类别之和 === 总计
    const rows = Object.values(byCategory);
    expect(rows.reduce((acc, row) => acc + row.low, 0)).toBe(summary.low);
    expect(rows.reduce((acc, row) => acc + row.high, 0)).toBe(summary.high);
  });

  it('人均：节俭 ¥5,847 / 舒适 ¥9,877（与参考模板 KPI 一致）', () => {
    expect(Math.round(summary.low / 3)).toBe(5847);
    expect(Math.round(summary.high / 3)).toBe(9877);
  });

  it('住宿按整间计价（per_group），其余按人计价（per_person）', () => {
    const lodging = trip.budget_items.filter((item) => item.category === '住宿');
    const flight = trip.budget_items.filter((item) => item.category === '机票');
    expect(lodging.every((item) => item.count_basis === 'per_group')).toBe(true);
    expect(flight.every((item) => item.count_basis === 'per_person')).toBe(true);
  });
});
