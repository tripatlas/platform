/**
 * 行程执行投影（「今日」页的节点模型）—— **唯一实现**。
 * ---------------------------------------------------------------
 * 【为什么放在共享包】
 * Web 与 App 都要一个「按时间推进当前节点」的执行视图。如果各写一份：
 * - 节点顺序、时段映射、餐食归属会在两端漂移（改一边忘另一边）；
 * - 更严重的是它**会二次消费行程正文**（`day.slots` / `meals` / `segments` / `places`），
 *   而「行程正文的呈现权属于渲染器」是产品红线。
 *
 * 因此把「把 TripData 投影成可执行节点」这件事收进共享包：
 * 两端页面只消费 `LiveNode`（label + text），不再直接读行程正文字段；
 * 将来要改节点口径（例如把「景点」并入所在时段），只改这一处。
 *
 * 【它不是渲染器】这里不产出任何 HTML/CSS —— 只做**数据投影**。
 * 视觉仍由各端页面决定（App 用纯 CSS，Web 用 MUI）。
 */

import type { TripData } from '../types/index.js';

/** 节点类型。 */
export type LiveNodeKind = 'meal' | 'slot' | 'segment' | 'spot';

/** 一个可执行的行程节点。 */
export interface LiveNode {
  /** 稳定 key（两端都用它记住「当前节点」）。 */
  key: string;
  /** 第几天。 */
  day_no: number;
  /** 类型。 */
  kind: LiveNodeKind;
  /** 短标签（早餐 / 上午 / 飞机 / 景点）。 */
  label: string;
  /** 正文（来自行程内容，原样透传）。 */
  text: string;
  /** 快捷记账的默认分类（不记账的节点为 undefined）。 */
  category?: '餐饮' | '交通' | '门票' | '住宿' | '其他';
}

/** 时段顺序（与渲染器一致）。 */
const SLOT_ORDER = ['morning', 'afternoon', 'evening'] as const;

/** 时段中文。 */
const SLOT_LABELS: Readonly<Record<string, string>> = {
  morning: '上午',
  afternoon: '下午',
  evening: '晚上',
};

/** 餐食时段中文。 */
const MEAL_LABELS: Readonly<Record<string, string>> = {
  breakfast: '早餐',
  lunch: '午餐',
  dinner: '晚餐',
};

/** 交通方式中文。 */
const MODE_LABELS: Readonly<Record<string, string>> = {
  air: '飞机',
  road: '公路',
  city: '城际',
  walk: '步行',
  within: '市内',
};

/**
 * 把行程摊平成节点序列。
 *
 * 顺序：逐天 → 上午（含早餐）/ 下午（含午餐）/ 晚上（含晚餐）→ 当日交通段 → 当日景点。
 *
 * @param trip 行程数据
 * @returns 节点序列（行程为空时返回空数组）
 */
export function buildLiveNodes(trip: TripData): LiveNode[] {
  const nodes: LiveNode[] = [];
  const placeName = (key: string): string =>
    trip.places.find((place) => place.key === key)?.name ?? key;

  for (const day of trip.days) {
    const meals = (day.meal_ids ?? [])
      .map((id) => trip.meals[id])
      .filter((meal): meal is NonNullable<typeof meal> => Boolean(meal));

    for (const slotKey of SLOT_ORDER) {
      const mealOfSlot = meals.find(
        (meal) =>
          (slotKey === 'morning' && meal.slot === 'breakfast') ||
          (slotKey === 'afternoon' && meal.slot === 'lunch') ||
          (slotKey === 'evening' && meal.slot === 'dinner'),
      );
      if (mealOfSlot) {
        nodes.push({
          key: `d${day.day_no}-meal-${mealOfSlot.slot}`,
          day_no: day.day_no,
          kind: 'meal',
          label: MEAL_LABELS[mealOfSlot.slot] ?? mealOfSlot.slot,
          text: mealOfSlot.text,
          category: '餐饮',
        });
      }
      const text = day.slots[slotKey];
      if (text) {
        nodes.push({
          key: `d${day.day_no}-slot-${slotKey}`,
          day_no: day.day_no,
          kind: 'slot',
          label: SLOT_LABELS[slotKey] ?? slotKey,
          text,
        });
      }
    }

    for (const segment of trip.segments) {
      if (segment.day_no !== day.day_no) continue;
      nodes.push({
        key: `d${day.day_no}-seg-${segment.id}`,
        day_no: day.day_no,
        kind: 'segment',
        label: MODE_LABELS[segment.mode] ?? segment.mode,
        text: `${placeName(segment.from_key)} → ${placeName(segment.to_key)}${
          segment.how ? ` · ${segment.how}` : ''
        }`,
        category: '交通',
      });
    }

    for (const placeKey of day.place_keys) {
      nodes.push({
        key: `d${day.day_no}-spot-${placeKey}`,
        day_no: day.day_no,
        kind: 'spot',
        label: '景点',
        text: placeName(placeKey),
        category: '门票',
      });
    }
  }
  return nodes;
}

/**
 * 按小时推断当前时段（早餐 / 上午 / 午餐 / 下午 / 晚餐 / 晚上）。
 *
 * @param hour 0–23
 * @returns 时段键（与 `buildLiveNodes` 生成的 key 片段一致）
 */
export function slotOfHour(hour: number): string {
  if (hour < 9) return 'breakfast';
  if (hour < 12) return 'morning';
  if (hour < 14) return 'lunch';
  if (hour < 18) return 'afternoon';
  if (hour < 20) return 'dinner';
  return 'evening';
}

/** 两个 `YYYY-MM-DD` 相差的天数（首尾都算）。 */
export function dayOffset(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.round((b - a) / 86400000);
}

/**
 * 推断「此刻应该停在哪一个节点」。
 *
 * 规则：今天落在行程区间内 → 用今天对应的那一天；否则用第 1 天。
 * 再按小时落到具体时段；该时段没有节点则退到当天第一个时段 / 当天第一个节点。
 *
 * @param trip 行程数据
 * @param nodes 节点序列（`buildLiveNodes` 的产物）
 * @param now 当前时间（默认 `new Date()`，便于测试注入）
 * @returns 节点 key；没有节点时返回 null
 */
export function inferCurrentNodeKey(
  trip: TripData,
  nodes: readonly LiveNode[],
  now: Date = new Date(),
): string | null {
  if (nodes.length === 0) return null;

  const pad = (n: number): string => String(n).padStart(2, '0');
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

  let dayNo = trip.days[0]?.day_no ?? 1;
  const start = trip.meta.date_from;
  if (start) {
    const offset = dayOffset(start, today);
    if (offset >= 0 && offset < trip.days.length) dayNo = trip.days[offset]?.day_no ?? dayNo;
  }

  const slot = slotOfHour(now.getHours());
  const sameDay = nodes.filter((node) => node.day_no === dayNo);
  const hit =
    sameDay.find((node) => node.key.includes(slot)) ??
    sameDay.find((node) => node.kind === 'slot') ??
    sameDay[0];
  return hit?.key ?? nodes[0]?.key ?? null;
}
