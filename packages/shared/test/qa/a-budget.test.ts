/**
 * QA · A. 预算基线（回归基线断言 平台仓根 README 的「回归基线」章节的「节俭合计」条目 … 平台仓根 README 的「回归基线」章节的「分类别 low/high」条目）
 * ---------------------------------------------------------------
 * 期望值来源：**全部**取自产品基线的「预算与费用基线」，与回归基线断言
 * 平台仓根 README 的「回归基线」章节的「节俭合计」条目 / 平台仓根 README 的「回归基线」章节的「舒适合计」条目 / 平台仓根 README 的「回归基线」章节的「预计均价」条目 / 平台仓根 README 的「回归基线」章节的「人均」条目 / 平台仓根 README 的「回归基线」章节的「分类别 low/high」条目 逐条对应。
 * 基线数值同时记录在仓库根 README 的「回归基线」章节，供独立核对。
 *
 * 口径要点：
 * - 预算域用**整数元**；
 * - 均价 = (low + high) / 2，**恰为 .5 时取偶**（round half to even）；
 * - 人均 = 均价 ÷ 出行人数（3 人），同样 .5 取偶；
 * - 住宿按 1 间房整间计价，不随人数翻倍；机票/门票/餐饮/当地交通按 3 人计。
 */
import { describe, expect, it } from 'vitest';

import { summarizeBudget, summarizeBudgetByCategory, budgetItemAvg } from '../../src/budget/index.js';
import { avgOf, perPerson } from '../../src/money/index.js';
import { referenceTrip } from './helpers.js';

const trip = referenceTrip();
const summary = summarizeBudget(trip.budget_items, trip.meta.travelers);
const byCategory = Object.fromEntries(
  summarizeBudgetByCategory(trip.budget_items).map((row) => [row.category, row]),
);

describe('QA-A · 预算总量基线（C.2）', () => {
  it('预算项共 38 条（C.1：COST = 38，每天 × 5 分类）', () => {
    expect(trip.budget_items).toHaveLength(38);
    expect(summary.item_count).toBe(38);
  });

  it('节俭合计 = ¥17,540（C.2「节俭合计」）', () => {
    expect(summary.low).toBe(17540);
  });

  it('舒适合计 = ¥29,630（C.2「舒适合计」）', () => {
    expect(summary.high).toBe(29630);
  });

  it('预计均价 = ¥23,585（C.2：(17540+29630)/2 = 23585，恰为 .5 取偶）', () => {
    expect(summary.avg).toBe(23585);
    // 独立复算：均价就是 (low+high)/2，且 .5 取偶
    expect(summary.avg).toBe(avgOf(17540, 29630));
    expect((17540 + 29630) / 2).toBe(23585);
  });

  it('人均 = ¥7,862（C.2：(17540+29630)/6 = 7861.67 → 7862）', () => {
    expect(summary.per_person).toBe(7862);
    // 独立复算：均价 ÷ 3 人，.5 取偶
    expect(summary.per_person).toBe(perPerson(23585, 3));
    expect(perPerson(47170, 6)).toBe(7862);
  });

  it('人均口径的分母是出行人数 3（C.2「人均（÷ 3 人）」）', () => {
    expect(trip.meta.travelers).toBe(3);
    expect(summary.travelers).toBe(3);
  });
});

describe('QA-A · 分类别合计（C.2 表）', () => {
  const expected: Array<[string, number, number]> = [
    ['机票', 7800, 11700],
    ['住宿', 3200, 7200],
    ['当地交通', 1800, 3200],
    ['门票', 2040, 3330],
    ['餐饮', 2700, 4200],
  ];

  for (const [category, low, high] of expected) {
    it(`${category}：节俭 ${low} / 舒适 ${high}`, () => {
      const row = byCategory[category];
      expect(row).toBeDefined();
      expect(row?.low).toBe(low);
      expect(row?.high).toBe(high);
    });
  }

  it('5 个类别之和 === 总额（C.2 合计行：17,540 / 29,630）', () => {
    const rows = Object.values(byCategory);
    expect(rows.reduce((acc, row) => acc + row.low, 0)).toBe(17540);
    expect(rows.reduce((acc, row) => acc + row.high, 0)).toBe(29630);
  });

  it('类别顺序固定为 机票 → 住宿 → 当地交通 → 门票 → 餐饮（预算估算项 BudgetItem 枚举顺序）', () => {
    expect(summarizeBudgetByCategory(trip.budget_items).map((row) => row.category)).toEqual([
      '机票',
      '住宿',
      '当地交通',
      '门票',
      '餐饮',
    ]);
  });
});

describe('QA-A · 口径不变量（计量口径与「翻倍」规则 / C.2「住宿按 1 间房整间计价」）', () => {
  it('住宿为 per_group（整间房，不随人数翻倍），其余四类为 per_person', () => {
    const lodging = trip.budget_items.filter((item) => item.category === '住宿');
    const others = trip.budget_items.filter((item) => item.category !== '住宿');
    expect(lodging.length).toBeGreaterThan(0);
    expect(lodging.every((item) => item.count_basis === 'per_group')).toBe(true);
    expect(others.every((item) => item.count_basis === 'per_person')).toBe(true);
  });

  it('汇总阶段不得二次乘人数：低/高合计 == 逐项直接求和', () => {
    const low = trip.budget_items.reduce((acc, item) => acc + item.low, 0);
    const high = trip.budget_items.reduce((acc, item) => acc + item.high, 0);
    expect(summary.low).toBe(low);
    expect(summary.high).toBe(high);
  });

  it('单项均价按 .5 取偶（预算估算项 BudgetItem + 平台仓根 README 的「回归基线」章节的「最小行程导入判定与均价取偶」条目：low=100,high=101 → 100）', () => {
    expect(budgetItemAvg({ day_no: 1, category: '门票', item: 'x', low: 100, high: 101 })).toBe(100);
    expect(budgetItemAvg({ day_no: 1, category: '门票', item: 'x', low: 101, high: 102 })).toBe(102);
  });

  it('每个预算项都满足 low ≤ high（AI 产出质量不可控时的容错与校验策略 数值合法性维度）', () => {
    for (const item of trip.budget_items) {
      expect(item.low).toBeGreaterThanOrEqual(0);
      expect(item.high).toBeGreaterThanOrEqual(item.low);
      expect(Number.isInteger(item.low)).toBe(true);
      expect(Number.isInteger(item.high)).toBe(true);
    }
  });
});
