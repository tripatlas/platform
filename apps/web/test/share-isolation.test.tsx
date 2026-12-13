/**
 * 分享隔离测试。
 * ---------------------------------------------------------------
 * 断言公开分享 DTO：
 * - **断言 1** 顶层字段集 ⊆ `{plan_public, itinerary, budget_items, public_meta}`；
 * - **断言 2** 递归键扫描：不存在任何账单 / 结算 / 票据 / 联系方式字段；
 * - **断言 3** 成员姓名只允许出现在 `plan_public.members[].display_name`；
 * - **断言 4** 响应中不含 `/uploads/`、`/receipts/` 路径片段；
 * - `public_meta.read_only === true`。
 */

import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { Member, TripData } from '@tripatlas/shared/types';
import { TripSurface } from '../src/components/TripSurface';
import { buildPublicPlanDto, publicDtoToTrip } from '../src/data/publicDto';

/** 禁键正则（分享响应里绝不允许出现的账目字段名）。 */
const FORBIDDEN_KEY = /^(expenses?|settlements?|transfers?|balances?|shares|paid|due|net|payer|receipts?|contacts?|emails?|phones?)$/i;

/** 行程数据。 */
const TRIP: TripData = {
  contract_version: '1.0',
  renderer_version: '1.0',
  title: '合成样例',
  subtitle: '杭州出发 · 2 天 1 晚',
  meta: {
    travelers: 3,
    origin: '杭州',
    destinations: ['云岭'],
    date_from: '2031-05-01',
    date_to: '2031-05-02',
    days: 2,
    nights: 1,
  },
  overview: { kpis: [], route: [], decisions: [] },
  stays: [],
  reminders: [],
  days: [
    {
      day_no: 1,
      date: '2031-05-01',
      title: '2/5 杭州 → 黄山',
      place_keys: ['csx'],
      slots: { morning: '飞', afternoon: '住', evening: '逛' },
    },
  ],
  places: [{ key: 'csx', name: '杭州黄花国际机场', lat: 28.18, lng: 113.22, type: 'air' }],
  place_infos: {},
  ratings: {},
  meals: {},
  segments: [],
  transit_details: {},
  budget_items: [{ day_no: 1, category: '机票', item: '杭州→黄山', low: 1800, high: 3520 }],
};

/** 成员。 */
const MEMBERS: Member[] = [
  {
    id: 'mem_1',
    user_id: 'u_1',
    plan_id: 'plan_1',
    display_name: '张三',
    role: 'owner',
    contact: 'phone',
    joined_at: '2026-01-01T00:00:00.000Z',
    status: 'active',
  },
  {
    id: 'mem_2',
    user_id: 'u_2',
    plan_id: 'plan_1',
    display_name: '李四',
    role: 'participant',
    contact: 'email',
    joined_at: '2026-01-01T00:00:00.000Z',
    status: 'active',
  },
];

/** 递归收集所有键名。 */
function collectKeys(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, out);
    return out;
  }
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      out.push(key);
      collectKeys(child, out);
    }
  }
  return out;
}

/** 递归收集所有字符串值。 */
function collectStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') {
    out.push(value);
    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out);
    return out;
  }
  if (value && typeof value === 'object') {
    for (const child of Object.values(value as Record<string, unknown>)) {
      collectStrings(child, out);
    }
  }
  return out;
}

describe('分享隔离', () => {
  const dto = buildPublicPlanDto({
    shareId: 'sl_1',
    includeBudget: true,
    showMembers: true,
    includeNotes: true,
    trip: TRIP,
    phases: [],
    members: MEMBERS,
    generatedAt: '2027-01-01T00:00:00.000Z',
  });

  it('断言 1：顶层字段集固定为 {plan_public, itinerary, budget_items, public_meta}', () => {
    expect(Object.keys(dto).sort()).toEqual([
      'budget_items',
      'itinerary',
      'plan_public',
      'public_meta',
    ]);
  });

  it('断言 2：递归键扫描不存在任何账单 / 结算 / 票据 / 联系方式字段', () => {
    const keys = collectKeys(dto);
    const forbidden = keys.filter((key) => FORBIDDEN_KEY.test(key));
    expect(forbidden).toEqual([]);
  });

  it('断言 3：成员姓名只出现在 plan_public.members[].display_name', () => {
    expect(dto.plan_public.members).toEqual([{ display_name: '张三' }, { display_name: '李四' }]);
    // 成员 id 不得出现
    const strings = collectStrings(dto);
    expect(strings).not.toContain('mem_1');
    expect(strings).not.toContain('u_1');
    // 联系方式类型不得出现
    expect(strings).not.toContain('phone');
    expect(strings).not.toContain('email');
  });

  it('断言 4：响应中不含票据 / 上传路径片段', () => {
    const strings = collectStrings(dto);
    expect(strings.some((value) => value.includes('/uploads/'))).toBe(false);
    expect(strings.some((value) => value.includes('/receipts/'))).toBe(false);
  });

  it('public_meta 恒为只读', () => {
    expect(dto.public_meta.read_only).toBe(true);
    expect(dto.public_meta.includes_budget).toBe(true);
    expect(dto.public_meta.show_members).toBe(true);
  });

  it('include_budget = false 时整个 budget_items 键不存在', () => {
    const noBudget = buildPublicPlanDto({
      shareId: 'sl_2',
      includeBudget: false,
      showMembers: false,
      includeNotes: false,
      trip: TRIP,
      phases: [],
      members: MEMBERS,
    });
    expect('budget_items' in noBudget).toBe(false);
    expect(noBudget.plan_public.members).toBeUndefined();
    // 预算估算不得以任何其他形式泄漏
    expect(JSON.stringify(noBudget)).not.toContain('机票');
  });

  it('show_members = false 时成员姓名不得出现在任何位置', () => {
    const noMembers = buildPublicPlanDto({
      shareId: 'sl_3',
      includeBudget: true,
      showMembers: false,
      includeNotes: true,
      trip: TRIP,
      phases: [],
      members: MEMBERS,
    });
    const strings = collectStrings(noMembers);
    expect(strings).not.toContain('张三');
    expect(strings).not.toContain('李四');
  });

  it('DTO 可还原成 TripData 供同源渲染器使用', () => {
    const trip = publicDtoToTrip(dto);
    expect(trip.title).toBe(TRIP.title);
    expect(trip.budget_items).toHaveLength(1);
    expect(trip.places).toHaveLength(1);
  });

  it('分享页同源渲染：行程可读，且没有 key 时地图降级为可见示意图', async () => {
    render(<TripSurface data={publicDtoToTrip(dto)} height="100%" />);
    expect(screen.getByTestId('trip-render-host')).toBeTruthy();
    expect(await screen.findByTestId('map-sketch')).toBeTruthy();
  });

  it('分享关闭预算时还原出的 TripData 不含预算项', () => {
    const noBudget = buildPublicPlanDto({
      shareId: 'sl_4',
      includeBudget: false,
      showMembers: false,
      includeNotes: false,
      trip: TRIP,
      phases: [],
      members: [],
    });
    expect(publicDtoToTrip(noBudget).budget_items).toEqual([]);
  });
});
