/**
 * 行程执行投影（「在路上」看板的节点模型）—— **唯一实现**。
 * ---------------------------------------------------------------
 * 【为什么放在共享包】
 * Web 与 App 都要一个「按时间推进当前节点」的执行视图。如果各写一份：
 * - 节点顺序、时段映射、餐食归属会在两端漂移（改一边忘另一边）；
 * - 更严重的是它**会二次消费行程正文**（`day.slots` / `meals` / `segments` / `places`），
 *   而「行程正文的呈现权属于渲染器」是产品红线。
 *
 * 因此把「把 TripData 投影成可执行节点」这件事收进共享包：
 * 两端页面只消费 `LiveNode`，不再直接读行程正文字段。
 *
 * 【它不是渲染器】这里不产出任何 HTML/CSS —— 只做**数据投影**。
 * 视觉仍由各端页面决定（App 用纯 CSS，Web 用 MUI）。
 *
 * 【节点顺序 = 当天的时间顺序】
 * 交通段与景点在数据结构里**没有时间字段**（`Segment` 只有 `day_no`，
 * `ItineraryDay.place_keys` 只保证「当天集合」），因此只能从「当天三段安排」的
 * 文字里推断归属：名称在「上午 / 下午 / 晚上」哪一段被提到，就落到那一段之后。
 * 早期实现把交通段、景点整块追加到当天末尾，结果是「上午就飞走了，
 * 交通却排在晚上之后」—— 现在改为按提及位置插入；推断不出来的才落到当天末尾
 * （`slot` 为 `undefined`，页面显示为「当天其他安排」）。
 */

import type { PlaceRating, SegmentMode, TripData } from '../types/index.js';

/** 节点类型。 */
export type LiveNodeKind = 'meal' | 'slot' | 'segment' | 'spot';

/**
 * 时段键（**时间线顺序**）。
 *
 * 与 `ItineraryDay.slots` 的键不同：这里多出三餐（`breakfast` / `lunch` / `dinner`），
 * 因为餐食在时间线上排在对应时段之前（早餐 → 上午 → 午餐 → 下午 → 晚餐 → 晚上）。
 */
export type LiveSlot = 'breakfast' | 'morning' | 'lunch' | 'afternoon' | 'dinner' | 'evening';

/** 时段顺序（时间线渲染顺序，两端共用）。 */
export const LIVE_SLOT_ORDER: readonly LiveSlot[] = [
  'breakfast',
  'morning',
  'lunch',
  'afternoon',
  'dinner',
  'evening',
];

/** 时段中文。 */
const SLOT_LABELS: Readonly<Record<LiveSlot, string>> = {
  breakfast: '早餐',
  morning: '上午',
  lunch: '午餐',
  afternoon: '下午',
  dinner: '晚餐',
  evening: '晚上',
};

/** 交通方式中文（节点短标签）。 */
const MODE_LABELS: Readonly<Record<string, string>> = {
  air: '飞机',
  road: '公路',
  city: '城际',
  walk: '步行',
  within: '市内',
};

/**
 * 交通节点可选的出行方式（执行页直接渲染成 chip）。
 *
 * 【为什么按 `mode` 给候选，而不是一份通用清单】
 * 「去机场」和「市区两公里」的合理选项完全不同：给飞机段列「地铁/公交」是噪音，
 * 给步行段列「高铁」更荒谬。候选按交通方式收窄，`按行程` / `其他` 永远在最后。
 */
const MODE_OPTIONS: Readonly<Record<SegmentMode, readonly string[]>> = {
  air: ['飞机', '机场大巴', '打车', '按行程', '其他'],
  road: ['自驾', '包车', '大巴', '打车', '按行程', '其他'],
  // 城际段的两头往往还在市内（「小区 → 机场」就属于这一类），
  // 所以地铁 / 公交必须留在候选里 —— 用户去机场真的会坐地铁。
  city: ['高铁', '动车', '地铁', '公交', '大巴', '包车', '打车', '按行程', '其他'],
  walk: ['步行', '打车', '按行程', '其他'],
  within: ['地铁', '公交', '打车', '步行', '包车', '按行程', '其他'],
};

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
  /** 归属时段（`undefined` = 当天时段外补充项）。 */
  slot?: LiveSlot;
  /** 快捷记账的默认分类（不记账的节点为 undefined）。 */
  category?: '餐饮' | '交通' | '门票' | '住宿' | '其他';
  /** 明细行（交通：怎么坐 / 耗时 / 费用 / 提醒；景点：评分 / 取舍 / 门票）。 */
  detail?: string[];
  /** 交通节点的候选出行方式（非交通节点为 undefined）。 */
  modes?: string[];
}

/** 名称清洗：去掉括号补充（「告庄西双景（住宿）」→「告庄西双景」）。 */
function stripBracket(name: string): string {
  return name.replace(/[（(][^）)]*[）)]/g, '').trim();
}

/**
 * 生成用于「在哪一段被提到」判断的候选片段。
 *
 * 【为什么不是直接 `text.includes(name)`】
 * 行程正文里写的是口语短名（「黄花机场」「嘎洒机场」「植物园」），
 * 地点字典里是正式全名（「长沙黄花国际机场 T1/T2」「中科院西双版纳热带植物园」），
 * 全名几乎永远不会被完整包含。这里取「名称的所有后缀」，
 * 用**最长命中后缀**打分：短名越长越可信，避免「机场」「市场」这种通用词乱配。
 *
 * @param name 地点名
 * @returns 长度 ≥2 的后缀片段（按长度降序）
 */
function nameFragments(name: string): string[] {
  const base = stripBracket(name).replace(/\s+/g, '');
  const out: string[] = [];
  for (let start = 0; start < base.length - 1; start += 1) {
    out.push(base.slice(start));
  }
  return out.sort((a, b) => b.length - a.length);
}

/**
 * 某段文字对某名称的匹配分（最长命中后缀长度，未命中为 0）。
 *
 * @param text 时段正文
 * @param fragments 名称候选片段
 */
function mentionScore(text: string, fragments: readonly string[]): number {
  if (!text) return 0;
  for (const fragment of fragments) {
    if (fragment.length >= 2 && text.includes(fragment)) return fragment.length;
  }
  return 0;
}

/** 交通段明细的引用键（与 `trip.transit_details` 的键口径一致）。 */
function transitRef(dayNo: number, fromKey: string, toKey: string): string {
  return `${dayNo}|${fromKey}>${toKey}`;
}

/**
 * 选出「最可能归属」的时段。
 *
 * 打分规则：把名称候选片段在该时段正文里的最长命中长度累加，
 * 取得分最高且 >0 的时段；并列取更早的时段（行程通常先发生）。
 *
 * @param slots 当天三段正文
 * @param fragmentGroups 若干名称的候选片段
 * @returns 时段键；都没命中返回 null
 */
function bestSlot(
  slots: Readonly<Record<'morning' | 'afternoon' | 'evening', string>>,
  fragmentGroups: ReadonlyArray<readonly string[]>,
): LiveSlot | null {
  let best: LiveSlot | null = null;
  let bestScore = 0;
  for (const slot of ['morning', 'afternoon', 'evening'] as const) {
    const text = slots[slot] ?? '';
    let score = 0;
    for (const fragments of fragmentGroups) score += mentionScore(text, fragments);
    if (score > bestScore) {
      bestScore = score;
      best = slot;
    }
  }
  return best;
}

/**
 * 景点的明细行（评分 / 取舍 / 建议时长 / 门票 / 开放与着装提示）。
 *
 * @param trip 行程数据
 * @param placeKey 地点 key
 * @returns 明细行（没有可展示内容时返回空数组）
 */
function detailOfPlace(trip: TripData, placeKey: string): string[] {
  const place = trip.places.find((item) => item.key === placeKey);
  const rating: PlaceRating | undefined = trip.ratings[placeKey];
  const info = trip.place_infos[placeKey];
  const lines: string[] = [];
  if (rating?.score) lines.push(`评分 ${rating.score}`);
  if (rating?.verdict) lines.push(rating.verdict);
  if (rating?.duration) lines.push(`建议 ${rating.duration}`);
  if (rating?.ticket) lines.push(`门票 ${rating.ticket}`);
  if (rating?.evidence) lines.push(rating.evidence);
  if (rating?.risk_flag) lines.push(`注意 ${rating.risk_flag}`);
  if (place?.open_note) lines.push(`开放 ${place.open_note}`);
  if (info?.ticket_note) lines.push(`票务 ${info.ticket_note}`);
  if (info?.dress_note) lines.push(`着装 ${info.dress_note}`);
  return lines;
}

/**
 * 把行程摊平成节点序列（**按当天时间顺序**）。
 *
 * 顺序：逐天 → 早餐 / 上午 / 午餐 / 下午 / 晚餐 / 晚上；
 * 交通段与景点按「在哪个时段的正文里被提到」插到该时段之后，
 * 推断不出来的落到当天末尾（`slot` 为 `undefined`）。
 *
 * @param trip 行程数据
 * @returns 节点序列（行程为空时返回空数组）
 */
export function buildLiveNodes(trip: TripData): LiveNode[] {
  const nodes: LiveNode[] = [];

  const placeOf = (key: string): { name: string; fragments: string[] } => {
    const place = trip.places.find((item) => item.key === key);
    const name = place?.name ?? key;
    return { name, fragments: nameFragments(name) };
  };

  for (const day of trip.days) {
    /** 每个时段的节点桶（按 `LIVE_SLOT_ORDER` 顺序）。 */
    const buckets = new Map<LiveSlot, LiveNode[]>();
    for (const slot of LIVE_SLOT_ORDER) buckets.set(slot, []);
    const tail: LiveNode[] = [];

    const meals = (day.meal_ids ?? [])
      .map((id) => trip.meals[id])
      .filter((meal): meal is NonNullable<typeof meal> => Boolean(meal));

    /* ── 1. 三餐与三段安排 ─────────────────────────────── */
    const mealSlots: ReadonlyArray<readonly ['breakfast' | 'lunch' | 'dinner', LiveSlot]> = [
      ['breakfast', 'breakfast'],
      ['lunch', 'lunch'],
      ['dinner', 'dinner'],
    ];
    for (const [mealSlot, liveSlot] of mealSlots) {
      const meal = meals.find((item) => item.slot === mealSlot);
      if (!meal) continue;
      buckets.get(liveSlot)?.push({
        key: `d${day.day_no}-meal-${mealSlot}`,
        day_no: day.day_no,
        kind: 'meal',
        label: SLOT_LABELS[liveSlot],
        text: meal.text,
        slot: liveSlot,
        category: '餐饮',
      });
    }
    for (const slotKey of ['morning', 'afternoon', 'evening'] as const) {
      const text = day.slots[slotKey];
      if (!text) continue;
      buckets.get(slotKey)?.push({
        key: `d${day.day_no}-slot-${slotKey}`,
        day_no: day.day_no,
        kind: 'slot',
        label: SLOT_LABELS[slotKey],
        text,
        slot: slotKey,
      });
    }

    /* ── 2. 交通段：按「在哪个时段被提到」插入 ─────────── */
    for (const segment of trip.segments) {
      if (segment.day_no !== day.day_no) continue;
      const from = placeOf(segment.from_key);
      const to = placeOf(segment.to_key);
      const detail = [segment.how, segment.duration, segment.cost_text, segment.alert].filter(
        (item): item is string => Boolean(item && item.trim()),
      );
      const transit =
        trip.transit_details[transitRef(day.day_no, segment.from_key, segment.to_key)];
      if (transit?.line) detail.push(`班线 ${transit.line}`);
      if (transit?.first_last) detail.push(`首末班 ${transit.first_last}`);
      if (transit?.ticket_channel) detail.push(`购票 ${transit.ticket_channel}`);

      const node: LiveNode = {
        key: `d${day.day_no}-seg-${segment.id}`,
        day_no: day.day_no,
        kind: 'segment',
        label: MODE_LABELS[segment.mode] ?? segment.mode,
        text: `${from.name} → ${to.name}${segment.how ? ` · ${segment.how}` : ''}`,
        category: '交通',
        modes: [...(MODE_OPTIONS[segment.mode] ?? MODE_OPTIONS.within)],
        ...(detail.length > 0 ? { detail } : {}),
      };
      const slot = bestSlot(day.slots, [from.fragments, to.fragments]);
      if (slot) buckets.get(slot)?.push({ ...node, slot });
      else tail.push(node);
    }

    /* ── 3. 景点：同样按提及位置插入 ───────────────────── */
    for (const placeKey of day.place_keys) {
      const place = placeOf(placeKey);
      const detail = detailOfPlace(trip, placeKey);
      const node: LiveNode = {
        key: `d${day.day_no}-spot-${placeKey}`,
        day_no: day.day_no,
        kind: 'spot',
        label: '景点',
        text: place.name,
        category: '门票',
        ...(detail.length > 0 ? { detail } : {}),
      };
      const slot = bestSlot(day.slots, [place.fragments]);
      if (slot) buckets.get(slot)?.push({ ...node, slot });
      else tail.push(node);
    }

    for (const slot of LIVE_SLOT_ORDER) {
      nodes.push(...(buckets.get(slot) ?? []));
    }
    nodes.push(...tail);
  }
  return nodes;
}

/**
 * 按小时推断当前时段（早餐 / 上午 / 午餐 / 下午 / 晚餐 / 晚上）。
 *
 * @param hour 0–23
 * @returns 时段键（与 `buildLiveNodes` 生成的 `slot` 一致）
 */
export function slotOfHour(hour: number): LiveSlot {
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
    sameDay.find((node) => node.slot === slot) ??
    sameDay.find((node) => node.kind === 'slot') ??
    sameDay[0];
  return hit?.key ?? nodes[0]?.key ?? null;
}
