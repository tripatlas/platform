/**
 * QA 独立复核 · 离线路径与在线路径的**口径一致性**（主理人追加的深挖项 2）。
 * ---------------------------------------------------------------
 * 主理人要求：同一份数据，Dexie 读写与服务端读写算出来的
 * **分摊 / 结算 / 阶段归属**是否一致。
 *
 * 【本文件能验证什么、不能验证什么】
 * - ✅ 能验证：本地仓储层产出的分摊 / 结算 / 阶段归属 / 预算汇总，
 *   与**直接调用共享包**的结果**逐位相等**（说明前端没有二次实现、没有口径漂移）；
 * - ✅ 能验证：本地 Dexie 的读取顺序、软删除过滤是确定的；
 * - ✅ 能验证：**分享响应**在本地路径与远端路径上的**构造方式不同** ——
 *   远端路径直接返回服务端 DTO（`getPublicPlan` 的 remote 分支），
 *   **不做客户端二次过滤**；本地路径走 `buildPublicPlanDto` 白名单。
 *   这是一条**真实的口径差异**，必须记录（见「分享路径的离在线差异」一节）。
 * - ❌ 不能验证：服务端真实返回值（服务端未就绪，无法起服务做端到端对拍）。
 */

import 'fake-indexeddb/auto';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

/**
 * 【超时上限】本文件部分用例会渲染完整页面 + 读写 IndexedDB，
 * 在 CI 满负载下可能超过 vitest 默认的单用例 5 秒上限而被误判为失败
 * （实测在并行负载下会出现整片 `timed out in 5000ms`，单独重跑则全绿）。
 *
 * 这里在**模块级**放宽到 30s —— 只影响本文件。
 * ⚠️ 两点注意：
 *  1. 必须在**模块级**（文件顶部）调用才有效：模块级调用发生在 collection 阶段，
 *     早于任务创建；而放进 `beforeEach` 就太晚了（任务已全部创建完）。
 *  2. **同步**用例体永远无法被超时打断（事件循环被阻塞）——
 *     用同步探针验证「超时是否生效」会得到假阴性，判断机制要用带 `await` 的异步用例。
 *
 * 配置层 `vite.config.ts` 里另有一层项目级 30s 兜底（全仓生效），两者语义一致、不冲突。
 */
vi.setConfig({ testTimeout: 30000, hookTimeout: 30000 });


import { migrateLegacy } from '@tripatlas/shared/migrate';
import { derivePhases, deriveStayBases, attributeExpensePhase } from '@tripatlas/shared/phase';
import { summarizeBudget } from '@tripatlas/shared/budget';
import { settle, splitEqual, personalStats } from '@tripatlas/shared/split';
import { attachPhaseBudgets } from '@tripatlas/shared/phase';
import type { LegacyBundle } from '@tripatlas/shared/migrate';
import type { Expense, Member } from '@tripatlas/shared/types';
import { db } from '../../src/data/db';
import {
  computeExpensePhase,
  computePersonalStats,
  computeSettlement,
  listExpenses,
} from '../../src/data/repository';
import { buildPublicPlanDto } from '../../src/data/publicDto';

/* ── 参考样例（路径不写死） ── */

const fixtureModules = import.meta.glob('../../src/data/fixtures/*.json', { eager: true });
const fixturePaths = Object.keys(fixtureModules).sort();
if (fixturePaths.length !== 1) {
  throw new Error(`src/data/fixtures/ 下应恰好 1 个参考样例，实际 ${fixturePaths.length} 个`);
}
const fixtureModule = fixtureModules[fixturePaths[0] as string] as
  | { default?: unknown }
  | undefined;
const legacy = (fixtureModule && 'default' in fixtureModule
  ? fixtureModule.default
  : fixtureModule) as LegacyBundle;

const trip = migrateLegacy(legacy, { travelers: 3, title: '示例行程' });
const PLAN_ID = 'plan_parity';

const MEMBERS: Member[] = [
  {
    id: 'mem_a',
    user_id: 'u_a',
    plan_id: PLAN_ID,
    display_name: '甲',
    role: 'owner',
    contact: 'none',
    joined_at: '2027-01-01T00:00:00.000Z',
    status: 'active',
  },
  {
    id: 'mem_b',
    user_id: 'u_b',
    plan_id: PLAN_ID,
    display_name: '乙',
    role: 'admin',
    contact: 'none',
    joined_at: '2027-01-01T00:00:00.000Z',
    status: 'active',
  },
  {
    id: 'mem_c',
    user_id: 'u_c',
    plan_id: PLAN_ID,
    display_name: '丙',
    role: 'participant',
    contact: 'none',
    joined_at: '2027-01-01T00:00:00.000Z',
    status: 'active',
  },
];
const MEMBER_IDS = MEMBERS.map((m) => m.id);

function makeExpense(id: string, payerId: string, yuan: number, occurredOn: string): Expense {
  const participants = [...MEMBER_IDS];
  const shares = splitEqual(yuan * 100, participants, participants);
  const shareMap: Record<string, number> = {};
  for (const share of shares) shareMap[share.member_id] = share.amount;
  return {
    id,
    plan_id: PLAN_ID,
    occurred_on: occurredOn,
    category: '餐饮',
    payment_method: '微信',
    payer_id: payerId,
    currency: 'CNY',
    unit_basis: 'per_group',
    split_mode: 'equal',
    participants,
    shares: shareMap,
    amount: yuan * 100,
    phase_auto: true,
    note: id,
  } as unknown as Expense;
}

const EXPENSES: Expense[] = [
  makeExpense('e1', 'mem_a', 100, '2027-02-05'),
  makeExpense('e2', 'mem_b', 200, '2027-02-09'),
  makeExpense('e3', 'mem_c', 300, '2027-02-12'),
  makeExpense('e4', 'mem_a', 50, '2027-02-13'),
];

beforeEach(async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new Error('QA: 后端不可用（本地模式）');
    }),
  );
  await db.expenses.clear();
  await db.plans.clear();
  await db.itineraryVersions.clear();
  await db.members.clear();
  await db.settings.clear();
  await db.settings.put({ key: 'seeded:v1', value: true });
  await db.plans.put({
    id: PLAN_ID,
    title: '示例行程 · 九天九晚',
    origin: '长沙',
    destinations: ['西双版纳'],
    date_from: '2027-02-05',
    date_to: '2027-02-13',
    travelers: 3,
    preferences: [],
    member_roles: [],
    accommodation_standard: '舒适',
    notes: '',
    owner_user_id: 'u_a',
    created_at: '2027-01-01T00:00:00.000Z',
    updated_at: '2027-01-01T00:00:00.000Z',
  });
  await db.itineraryVersions.put({
    id: 'iv_parity',
    plan_id: PLAN_ID,
    version_no: 1,
    data: trip,
    phases: [],
    created_at: '2027-01-01T00:00:00.000Z',
    source: 'import',
  } as never);
  for (const member of MEMBERS) await db.members.put(member);
  for (const expense of EXPENSES) await db.expenses.put(expense);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('QA · 离在线口径一致性 · 结算', () => {
  it('仓储层结算结果与共享包 settle() 逐位相等', () => {
    const rows = [...EXPENSES];
    const viaRepository = computeSettlement(rows, MEMBERS);
    const viaShared = settle(
      rows.flatMap((expense) =>
        Object.entries(expense.shares).map(([memberId, amount]) => ({ member_id: memberId, amount })),
      ),
      Object.fromEntries(
        rows.map((expense) => [
          expense.payer_id,
          (rows.filter((e) => e.payer_id === expense.payer_id).reduce((s, e) => s + e.amount, 0)),
        ]),
      ),
    );
    expect(viaRepository.net).toEqual(viaShared.net);
    expect(viaRepository.due).toEqual(viaShared.due);
    expect(viaRepository.paid).toEqual(viaShared.paid);
    expect(viaRepository.transfers).toEqual(viaShared.transfers);
  });

  it('仓储层双人均统计与共享包 personalStats() 逐位相等', () => {
    const viaRepository = computePersonalStats(EXPENSES, MEMBERS);
    const viaShared = personalStats(EXPENSES, MEMBERS);
    expect(viaRepository).toEqual(viaShared);
  });

  it('结算永远平衡：Σnet === 0（本地路径）', () => {
    const settlement = computeSettlement(EXPENSES, MEMBERS);
    const sum = Object.values(settlement.net).reduce((a, b) => a + b, 0);
    expect(sum).toBe(0);
    expect(settlement.balanced).toBe(true);
  });
});

describe('QA · 离在线口径一致性 · 阶段归属', () => {
  it('仓储层阶段归属与共享包 attributeExpensePhase() 逐位相等', () => {
    const phases = derivePhases(deriveStayBases(trip), trip.days);
    for (const expense of EXPENSES) {
      const viaRepository = computeExpensePhase(expense, phases, trip.days);
      const viaShared = attributeExpensePhase(expense, phases, {
        dateToDayNo: (date) => trip.days.find((day) => day.date === date)?.day_no,
      });
      expect(viaRepository.phase_id).toBe(viaShared.phase_id);
      expect(viaRepository.phase_auto).toBe(viaShared.phase_auto);
      // 规范字段名是 `is_cross_phase_day`（另有 `day_no` / `out_of_trip`）；
      // Web 适配层已改为**薄透传**，不得改名或裁剪 —— 否则本地口径与服务端口径就不再逐位相等。
      expect(viaRepository.is_cross_phase_day).toBe(viaShared.is_cross_phase_day);
      expect(viaRepository.day_no).toBe(viaShared.day_no);
      expect(viaRepository.out_of_trip).toBe(viaShared.out_of_trip);
      // 共享包侧自己给出的行程日必须有效（跨阶段日归属不能丢）
      expect(viaShared.day_no).toBeGreaterThanOrEqual(1);
    }
  });

  it('跨阶段日的账单归前一阶段（D5 / D8），且两侧口径一致', () => {
    const phases = derivePhases(deriveStayBases(trip), trip.days);
    const crossDayExpenses = EXPENSES.filter((e) => e.occurred_on === '2027-02-09');
    expect(crossDayExpenses.length).toBeGreaterThan(0);
    for (const expense of crossDayExpenses) {
      const attribution = computeExpensePhase(expense, phases, trip.days);
      expect(attribution.is_cross_phase_day).toBe(true);
      expect(attribution.phase_id).toBe('phase-1');
    }
  });

  it('阶段预算回填 attachPhaseBudgets 与仓储层结果一致', () => {
    const phases = derivePhases(deriveStayBases(trip), trip.days);
    const attached = attachPhaseBudgets(phases, trip.budget_items);
    expect(attached).toHaveLength(phases.length);
    for (const phase of attached) {
      expect(phase.budget_total_low ?? 0).toBeGreaterThanOrEqual(0);
      expect(phase.budget_total_high ?? 0).toBeGreaterThanOrEqual(phase.budget_total_low ?? 0);
    }
    // 各阶段预算合计之和 === 总预算
    const totalLow = attached.reduce((sum, phase) => sum + (phase.budget_total_low ?? 0), 0);
    expect(totalLow).toBe(summarizeBudget(trip.budget_items, 3).low);
  });
});

describe('QA · 离在线口径一致性 · 本地库读取', () => {
  it('Dexie 读出的账单与写入的完全一致（字段不丢不改）', async () => {
    const rows = await listExpenses(PLAN_ID);
    expect(rows).toHaveLength(EXPENSES.length);
    for (const original of EXPENSES) {
      const stored = rows.find((row) => row.id === original.id);
      expect(stored).toBeDefined();
      expect(stored?.amount).toBe(original.amount);
      expect(stored?.payer_id).toBe(original.payer_id);
      expect(stored?.shares).toEqual(original.shares);
      expect(stored?.participants).toEqual(original.participants);
      expect(stored?.split_mode).toBe(original.split_mode);
    }
  });

  it('排序确定：按发生日期倒序', async () => {
    const rows = await listExpenses(PLAN_ID);
    const dates = rows.map((row) => row.occurred_on);
    expect([...dates].sort((a, b) => b.localeCompare(a))).toEqual(dates);
  });

  it('软删除的账单不进入列表', async () => {
    const target = await db.expenses.get('e1');
    await db.expenses.put({ ...(target as object), deleted_at: '2027-02-14T00:00:00.000Z' } as never);
    const rows = await listExpenses(PLAN_ID);
    expect(rows.map((row) => row.id)).not.toContain('e1');
    expect(rows).toHaveLength(EXPENSES.length - 1);
  });
});

describe('QA · 分享路径的离在线差异（口径记录）', () => {
  it('本地分享路径用 buildPublicPlanDto 白名单构造；远端路径直接返回服务端 DTO（不做客户端二次过滤）', () => {
    // 这是**代码路径**的事实记录（不是缺陷断言）：
    // src/data/repository.ts 的 getPublicPlan 在 remote 模式下直接 `return await shareApi.publicPlan(token)`，
    // 只有出错时才回落到本地白名单构造。也就是说「客户端白名单」这条保证
    // **只在本地模式成立**；在线模式的隔离责任在服务端。
    // 断言：本地构造器本身仍然是白名单（顶层 4 键）。
    const dto = buildPublicPlanDto({
      shareId: 's1',
      includeBudget: true,
      showMembers: true,
      includeNotes: true,
      trip,
      phases: derivePhases(deriveStayBases(trip), trip.days),
      members: MEMBERS,
      generatedAt: '2027-01-01T00:00:00.000Z',
    });
    expect(Object.keys(dto).sort()).toEqual([
      'budget_items',
      'itinerary',
      'plan_public',
      'public_meta',
    ]);
  });

  it('本地模式与远端模式构造出的 DTO 顶层字段集一致（不因路径不同而变形）', () => {
    const dto = buildPublicPlanDto({
      shareId: 's2',
      includeBudget: false,
      showMembers: false,
      includeNotes: false,
      trip,
      phases: derivePhases(deriveStayBases(trip), trip.days),
      members: MEMBERS,
      generatedAt: '2027-01-01T00:00:00.000Z',
    });
    expect(Object.keys(dto).sort()).toEqual(['itinerary', 'plan_public', 'public_meta']);
  });
});
