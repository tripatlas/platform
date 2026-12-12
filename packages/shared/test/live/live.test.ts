/**
 * 行程执行投影（`buildLiveNodes` / `inferCurrentNodeKey`）。
 * ---------------------------------------------------------------
 * 重点守两件事：
 * 1. **节点顺序 = 当天时间顺序**。交通段与景点在数据结构里没有时间字段，
 *    只能按「名称在哪个时段的正文里被提到」归位。这里用一份能同时命中
 *    「全名 / 口语短名」的样例，防止将来退回「交通、景点整块追加到当天末尾」。
 * 2. **交通节点的候选方式按交通方式收窄**（去机场要能看到地铁 / 打车）。
 */

import { describe, expect, it } from 'vitest';
import { buildLiveNodes, inferCurrentNodeKey, slotOfHour } from '../../src/live/index.js';
import type { TripData } from '../../src/types/index.js';

/** 构造一份最小行程：一天、三餐、三段安排、两段交通、两个景点。 */
function makeTrip(): TripData {
  return {
    contract_version: '1.1',
    renderer_version: '1.1',
    title: '样例',
    subtitle: '一天',
    meta: {
      date_from: '2027-02-05',
      date_to: '2027-02-05',
      days: 1,
      nights: 0,
      travelers: 2,
      origin: '星城',
      destinations: ['云岭'],
    },
    // TripOverview 要求 kpis / route / decisions 三件套（没有 summary / highlights）
    overview: { kpis: [], route: [], decisions: [] },
    stays: [],
    reminders: [],
    days: [
      {
        day_no: 1,
        date: '2027-02-05',
        title: '2/5 星城 → 云岭',
        place_keys: ['p_mane', 'p_temple', 'p_night'],
        slots: {
          morning: '小区出发赴黄花机场，打车 30 分钟；也可地铁 2 号线直达。上午先去曼听御花园，步行串联总佛寺。',
          afternoon: '落地嘎洒机场，打车到听松客栈放行李。',
          evening: '晚上逛星光夜市吃傣味。',
        },
        meal_ids: ['m1', 'm2', 'm3'],
        note: '除夕出门早',
      },
    ],
    places: [
      { key: 'p_home', name: '星城映象小区', type: 'city' },
      { key: 'p_csx', name: '星城黄花国际机场 T1/T2', type: 'airport' },
      { key: 'p_airport', name: '云岭嘎洒国际机场', type: 'airport' },
      { key: 'p_hotel', name: '云岭·听松客栈（住宿）', type: 'hotel' },
      { key: 'p_mane', name: '曼听御花园', type: 'spot' },
      { key: 'p_temple', name: '云岭总佛寺', type: 'spot' },
      { key: 'p_night', name: '星光夜市', type: 'spot' },
    ],
    place_infos: {},
    ratings: { p_mane: { place_key: 'p_mane', score: '4.5–5.0', verdict: '必去' } },
    meals: {
      m1: { id: 'm1', day_no: 1, slot: 'breakfast', text: '在家简单吃' },
      m2: { id: 'm2', day_no: 1, slot: 'lunch', text: '机场解决' },
      m3: { id: 'm3', day_no: 1, slot: 'dinner', text: '夜市傣味' },
    },
    segments: [
      {
        id: 's1',
        day_no: 1,
        mode: 'city',
        from_key: 'p_home',
        to_key: 'p_csx',
        name: '去机场',
        how: '打车',
      },
      {
        id: 's2',
        day_no: 1,
        mode: 'air',
        from_key: 'p_csx',
        to_key: 'p_airport',
        name: '航班',
      },
      {
        id: 's3',
        day_no: 1,
        mode: 'within',
        from_key: 'p_airport',
        to_key: 'p_hotel',
        name: '接机',
      },
    ],
    transit_details: {},
    budget_items: [],
  } as TripData;
}

describe('buildLiveNodes · 节点顺序', () => {
  it('按当天时间顺序排列：早餐 → 上午 → 上午的交通 → 午餐 → 下午 → 晚餐 → 晚上', () => {
    const nodes = buildLiveNodes(makeTrip());
    expect(nodes.map((node) => `${node.slot ?? 'tail'}:${node.kind}`)).toEqual([
      'breakfast:meal',
      'morning:slot',
      // 「星城映象小区 → 星城黄花国际机场」在上午的正文里被提到 → 插在上午之后
      'morning:segment',
      'morning:segment',
      // 「曼听御花园」「总佛寺」在上午的正文里被提到
      'morning:spot',
      'morning:spot',
      'lunch:meal',
      'afternoon:slot',
      // 「嘎洒机场 → 听松客栈」在下午的正文里被提到
      'afternoon:segment',
      'dinner:meal',
      'evening:slot',
      // 「星光夜市」在晚上的正文里被提到
      'evening:spot',
    ]);
  });

  it('景点按被提到的时段插入，不堆到当天末尾', () => {
    const nodes = buildLiveNodes(makeTrip());
    const mane = nodes.find((node) => node.key === 'd1-spot-p_mane');
    const temple = nodes.find((node) => node.key === 'd1-spot-p_temple');
    const night = nodes.find((node) => node.key === 'd1-spot-p_night');
    // 「曼听御花园」「总佛寺」在上午正文里 → 上午；「星光夜市」在晚上正文里 → 晚上
    expect(mane?.slot).toBe('morning');
    expect(temple?.slot).toBe('morning');
    expect(night?.slot).toBe('evening');
    // 顺序：上午的景点必须排在午餐之前
    const lunchIndex = nodes.findIndex((node) => node.key === 'd1-meal-lunch');
    expect(nodes.indexOf(mane!)).toBeLessThan(lunchIndex);
  });

  it('交通节点带候选出行方式，去机场能看到地铁 / 打车', () => {
    const nodes = buildLiveNodes(makeTrip());
    const toAirport = nodes.find((node) => node.key === 'd1-seg-s1');
    expect(toAirport?.modes).toContain('地铁');
    expect(toAirport?.modes).toContain('打车');
    expect(toAirport?.modes).toContain('其他');
    // 飞机段的候选里不应该出现「地铁」—— 那是「怎么到机场」的事，不是这一程
    const flight = nodes.find((node) => node.key === 'd1-seg-s2');
    expect(flight?.modes).not.toContain('地铁');
    expect(flight?.modes).toContain('飞机');
  });

  it('景点带明细（评分 / 取舍）', () => {
    const nodes = buildLiveNodes(makeTrip());
    const mane = nodes.find((node) => node.key === 'd1-spot-p_mane');
    expect(mane?.detail?.join(' ')).toContain('4.5–5.0');
    expect(mane?.detail?.join(' ')).toContain('必去');
  });

  it('名称对不上任何时段时落到当天末尾（slot 为空），不丢节点', () => {
    const trip = makeTrip();
    trip.places.push({ key: 'p_unknown', name: '某未提及的地方', type: 'spot' });
    trip.days[0]!.place_keys.push('p_unknown');
    const nodes = buildLiveNodes(trip);
    const unknown = nodes.find((node) => node.key === 'd1-spot-p_unknown');
    expect(unknown).toBeTruthy();
    expect(unknown?.slot).toBeUndefined();
    expect(nodes[nodes.length - 1]?.key).toBe('d1-spot-p_unknown');
  });
});

describe('inferCurrentNodeKey · 按小时定位', () => {
  it('时段映射覆盖一天', () => {
    expect(slotOfHour(7)).toBe('breakfast');
    expect(slotOfHour(10)).toBe('morning');
    expect(slotOfHour(13)).toBe('lunch');
    expect(slotOfHour(16)).toBe('afternoon');
    expect(slotOfHour(19)).toBe('dinner');
    expect(slotOfHour(22)).toBe('evening');
  });

  it('行程当天 16:00 定位到下午那一段', () => {
    const trip = makeTrip();
    const nodes = buildLiveNodes(trip);
    const key = inferCurrentNodeKey(trip, nodes, new Date('2027-02-05T16:00:00'));
    expect(key).toBe('d1-slot-afternoon');
  });

  it('不在行程日期内时退回第 1 天', () => {
    const trip = makeTrip();
    const nodes = buildLiveNodes(trip);
    const key = inferCurrentNodeKey(trip, nodes, new Date('2030-01-01T10:00:00'));
    expect(nodes.find((node) => node.key === key)?.day_no).toBe(1);
  });
});
