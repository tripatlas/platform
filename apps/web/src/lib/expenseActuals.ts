/**
 * 费用明细「实际记账」列的数据准备（**宿主侧**唯一实现）。
 * ---------------------------------------------------------------
 * 【数据边界】
 * 预算估算 `BudgetItem`（元，行程域，进 TripData / 导出 / 分享）与实际支出
 * `Expense`（分，记账域，不进 TripData / 不进分享 DTO）是两个隔离域，
 * **永不相加、永不加权平均**。这一列只是把两者**并列展示**在同一张表里。
 *
 * 【为什么由宿主准备、渲染器只做机制】
 * 渲染器只消费 TripData，拿不到账单；导出 HTML / 分享页的宿主也拿不到账单。
 * 因此数据走「宿主注入描述符 + 渲染器统一渲染」：列名「实际记账」与口径说明
 * 也在本文件里，导出 / 分享产物里连这些字样都不出现。
 *
 * 【金额单位】账单是「分」，全程保持整数分；展示交给渲染器的 `formatCents`
 * 先换算再格式化，宿主侧不做 `÷100` 之类的浮点中间运算。
 *
 * 【匹配口径（D4）】只做**同名类别精确匹配**（餐饮 / 门票 / 住宿 ↔ 账单同名类别）；
 * `机票`、`当地交通` 在账单域没有同名类别 → 显示「—」，不猜映射。
 */
import type { CostActuals } from '@tripatlas/shared/renderer';
import type { Expense } from '@tripatlas/shared/types';

/** 列名（表头）。**必须**带「记账」二字，避免被读成预算。 */
export const ACTUAL_COLUMN_HEADER = '实际记账';

/** 表下的口径说明（一次性解释「这一列不是预算」）。 */
export const ACTUAL_COLUMN_NOTE =
  '实际记账 = 已记账单金额（元），与上方预算估算并列展示、不可相加。';

/** 取一条账单的整数分金额（脏数据按 0 计，不产生浮点中间值）。 */
function amountCents(expense: Expense): number {
  const value = expense.amount;
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : 0;
}

/**
 * 把账单集合整理成渲染器要的描述符（按日期 `occurred_on` 聚合）。
 *
 * @param expenses 服务端按角色裁剪后的账单集合（能看到哪些账单，就看到哪些实际金额）
 * @returns 描述符；`null` 表示「本宿主不提供实际数据」（未加载完 / 读取失败 / 无权读取）
 */
export function buildCostActuals(
  expenses: readonly Expense[] | null | undefined,
): CostActuals | null {
  if (!expenses) return null;
  const categories: string[] = [];
  /** 日期 → 当天全部账单合计（分）。 */
  const byDate: Record<string, number> = {};
  /** `日期|类别` → 该日该类别合计（分）。 */
  const byDateCategory: Record<string, number> = {};

  for (const expense of expenses) {
    const category = expense.category;
    if (category && categories.indexOf(category) < 0) categories.push(category);
    const dateKey = expense.occurred_on ?? '';
    if (!dateKey) continue;
    const amount = amountCents(expense);
    byDate[dateKey] = (byDate[dateKey] ?? 0) + amount;
    if (category) {
      const unitKey = `${dateKey}|${category}`;
      byDateCategory[unitKey] = (byDateCategory[unitKey] ?? 0) + amount;
    }
  }

  return {
    header: ACTUAL_COLUMN_HEADER,
    note: ACTUAL_COLUMN_NOTE,
    categories: categories.sort(),
    // 这里的键仍是日期；`buildCostActualsForTrip` 会再映射成第几天。
    by_day: byDate,
    by_day_category: byDateCategory,
  };
}

/**
 * 把「按日期聚合」换算成「按第几天聚合」。
 *
 * 【为什么需要单独一步】账单带 `occurred_on`（日期），预算是 `day_no`（第几天）。
 * 费用明细的分组行按 `day_no` 分组，日分组行要显示「当天实际合计」，
 * 因此必须先用行程日的日期把两边对齐；对不上号（不在行程区间内的账单）不强行归日。
 *
 * @param data 行程数据（提供 day_no ↔ date）
 * @param expenses 账单集合
 * @returns 描述符；`null` = 不提供实际数据
 */
export function buildCostActualsForTrip(
  data: { days: ReadonlyArray<{ day_no: number; date?: string }> } | null | undefined,
  expenses: readonly Expense[] | null | undefined,
): CostActuals | null {
  const base = buildCostActuals(expenses);
  if (!base) return null;
  const days = data?.days ?? [];
  if (days.length === 0) return base;

  const dayNoByDate: Record<string, number> = {};
  for (const day of days) {
    if (day.date) dayNoByDate[day.date] = day.day_no;
  }

  const byDay: Record<string, number> = {};
  for (const [dateKey, cents] of Object.entries(base.by_day)) {
    const dayNo = dayNoByDate[dateKey];
    if (dayNo === undefined) continue;
    const key = String(dayNo);
    byDay[key] = (byDay[key] ?? 0) + cents;
  }

  const byDayCategory: Record<string, number> = {};
  for (const [dateAndCategory, cents] of Object.entries(base.by_day_category)) {
    const splitAt = dateAndCategory.lastIndexOf('|');
    if (splitAt < 0) continue;
    const dateKey = dateAndCategory.slice(0, splitAt);
    const category = dateAndCategory.slice(splitAt + 1);
    const dayNo = dayNoByDate[dateKey];
    if (dayNo === undefined) continue;
    const key = `${dayNo}|${category}`;
    byDayCategory[key] = (byDayCategory[key] ?? 0) + cents;
  }

  return { ...base, by_day: byDay, by_day_category: byDayCategory };
}
