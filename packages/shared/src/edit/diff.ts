/**
 * 编辑摘要：`diffTripDays(before, after)`。
 * ---------------------------------------------------------------
 * 用途只有两个：**撤销前确认要撤什么**、**告诉用户这次改了哪几天**。
 * 所以这里刻意**不做**文本 diff 渲染（不产出 `<ins>/<del>`、不算字符级差异）——
 * 那种实现既贵又会被误当成「评审视图」，而真正的评审属于 M5 的草稿提案。
 *
 * 输出是按天的**结构摘要**：某天有没有变、变了几处、变在哪些部分。
 */

import { DAY_SLOT_KEYS, MEAL_SLOTS } from '../constants/enums.js';
import type { ItineraryDay, Segment, TripData } from '../types/index.js';

/** 某一天的「变化部位」。`exists` 表示这一天本身被新增 / 删除。 */
export type DayDiffField = 'exists' | 'title' | 'slots' | 'meals' | 'note' | 'places' | 'segments';

/** 单日摘要。 */
export interface DayDiff {
  /** 行程日。 */
  day_no: number;
  /** 是否有变化。 */
  changed: boolean;
  /** 变了几处（= `fields.length`）。 */
  changes: number;
  /** 变化的部位（顺序固定：exists → title → slots → meals → note → places → segments）。 */
  fields: DayDiffField[];
}

/** 整趟行程的编辑摘要。 */
export interface TripDaysDiff {
  /** 逐天摘要（按 `day_no` 升序，包含只在一边存在的天）。 */
  days: DayDiff[];
  /** 是否有任何一天发生变化。 */
  changed: boolean;
  /** 变化部位合计（跨天累加）。 */
  changes: number;
}

/**
 * 把某天的餐食收敛成 `slot → 文本`（与渲染器同口径：沿 `meal_ids` 走）。
 *
 * @param data 行程数据
 * @param day 行程日
 * @returns 餐次 → 文本（无餐食的餐次不出现）
 */
function mealTexts(data: TripData, day: ItineraryDay): Record<string, string> {
  const result: Record<string, string> = {};
  for (const mealId of day.meal_ids ?? []) {
    const meal = data.meals[mealId];
    if (meal && meal.day_no === day.day_no) result[meal.slot] = meal.text;
  }
  return result;
}

/**
 * 把某天的交通段序列化成可比较的稳定串（按 id 排序，字段全量）。
 *
 * @param data 行程数据
 * @param dayNo 行程日
 * @returns 稳定串（无段时为空串）
 */
function segmentSignature(data: TripData, dayNo: number): string {
  const rows = data.segments
    .filter((segment) => segment.day_no === dayNo)
    .map((segment: Segment) => [
      segment.id,
      segment.mode,
      segment.from_key,
      segment.to_key,
      segment.name,
      segment.how ?? '',
      segment.duration ?? '',
      segment.cost_text ?? '',
      segment.alert ?? '',
    ])
    .sort((left, right) => (left[0] ?? '').localeCompare(right[0] ?? ''));
  return JSON.stringify(rows);
}

/**
 * 比较同一天在两份数据里的差异。
 *
 * @param before 编辑前数据
 * @param after 编辑后数据
 * @param beforeDay 编辑前该天
 * @param afterDay 编辑后该天
 * @returns 变化部位列表（无变化时空数组）
 */
function compareDay(
  before: TripData,
  after: TripData,
  beforeDay: ItineraryDay,
  afterDay: ItineraryDay,
): DayDiffField[] {
  const fields: DayDiffField[] = [];

  if (beforeDay.title !== afterDay.title) fields.push('title');

  const slotsChanged = DAY_SLOT_KEYS.some(
    (key) => (beforeDay.slots[key] ?? '') !== (afterDay.slots[key] ?? ''),
  );
  if (slotsChanged) fields.push('slots');

  const beforeMeals = mealTexts(before, beforeDay);
  const afterMeals = mealTexts(after, afterDay);
  const mealsChanged = MEAL_SLOTS.some(
    (slot) => (beforeMeals[slot] ?? '') !== (afterMeals[slot] ?? ''),
  );
  if (mealsChanged) fields.push('meals');

  if ((beforeDay.note ?? '') !== (afterDay.note ?? '')) fields.push('note');

  const placesChanged =
    beforeDay.place_keys.length !== afterDay.place_keys.length ||
    beforeDay.place_keys.some((key, index) => key !== afterDay.place_keys[index]);
  if (placesChanged) fields.push('places');

  if (segmentSignature(before, beforeDay.day_no) !== segmentSignature(after, afterDay.day_no)) {
    fields.push('segments');
  }

  return fields;
}

/**
 * 对比两份行程数据的**逐天结构摘要**。
 *
 * @param before 编辑前数据
 * @param after 编辑后数据
 * @returns 摘要（`changes` 为跨天累加的变化部位数）
 */
export function diffTripDays(before: TripData, after: TripData): TripDaysDiff {
  const beforeDays = new Map(before.days.map((day) => [day.day_no, day] as const));
  const afterDays = new Map(after.days.map((day) => [day.day_no, day] as const));
  const dayNumbers = [...new Set([...beforeDays.keys(), ...afterDays.keys()])].sort(
    (left, right) => left - right,
  );

  const days: DayDiff[] = [];
  let changes = 0;

  for (const dayNo of dayNumbers) {
    const beforeDay = beforeDays.get(dayNo);
    const afterDay = afterDays.get(dayNo);

    let fields: DayDiffField[];
    if (!beforeDay || !afterDay) {
      // 这一天整体被新增或删除：只报一个部位，不用逐字段刷屏。
      fields = ['exists'];
    } else {
      fields = compareDay(before, after, beforeDay, afterDay);
    }

    changes += fields.length;
    days.push({ day_no: dayNo, changed: fields.length > 0, changes: fields.length, fields });
  }

  return { days, changed: changes > 0, changes };
}
