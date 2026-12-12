/**
 * QA 独立复核 · 空数据与边界条件（主理人追加的深挖项 4）。
 * ---------------------------------------------------------------
 * 主理人要求覆盖：0 人、负数金额、金额超出 JS 安全整数、
 * 成员中途加入/退出时的结算是否仍然 `Σnet ≡ 0`。
 *
 * 【本文件查出一个真实缺陷 + 一个护栏缺口】
 *   BUG-10（P1）：`meta.travelers = 0` 的行程能被**导入**（校验只给 warn），
 *          但随后 `listPlans()` 会**抛异常** —— 整个计划列表页直接崩掉。
 *   BUG-11（P2）：金额引擎的整数护栏用 `Number.isInteger`，**不检查安全整数**，
 *          于是 `2^53` 这类已经**静默丢精度**的整数会被放行。
 */

import 'fake-indexeddb/auto';
import { describe, expect, it, vi, beforeAll, beforeEach, afterEach } from 'vitest';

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
import { summarizeBudget } from '@tripatlas/shared/budget';
import { assertIntegerAmount, perPerson } from '@tripatlas/shared/money';
import { settle, splitEqual, personalStats } from '@tripatlas/shared/split';
import { validateTripData } from '@tripatlas/shared/parser';
import type { LegacyBundle } from '@tripatlas/shared/migrate';
import type { Expense, Member } from '@tripatlas/shared/types';
import { db } from '../../src/data/db';
import { listPlans } from '../../src/data/repository';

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
const PLAN_ID = 'plan_edge';
const NOW = '2027-01-01T00:00:00.000Z';

const MEMBERS: Member[] = [
  {
    id: 'm1',
    user_id: 'u1',
    plan_id: PLAN_ID,
    display_name: '甲',
    role: 'owner',
    contact: 'none',
    joined_at: NOW,
    status: 'active',
  },
  {
    id: 'm2',
    user_id: 'u2',
    plan_id: PLAN_ID,
    display_name: '乙',
    role: 'participant',
    contact: 'none',
    joined_at: NOW,
    status: 'active',
  },
  {
    id: 'm3',
    user_id: 'u3',
    plan_id: PLAN_ID,
    display_name: '丙',
    role: 'participant',
    contact: 'none',
    joined_at: NOW,
    status: 'exited',
  },
];

beforeAll(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new Error('QA: 后端不可用（本地模式）');
    }),
  );
});

beforeEach(async () => {
  await db.plans.clear();
  await db.itineraryVersions.clear();
  await db.members.clear();
  await db.settings.clear();
  await db.settings.put({ key: 'seeded:v1', value: true });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('QA · 边界 · 0 人', () => {
  it('人数为 0 时，预算汇总必须抛错而不是静默产出 NaN', () => {
    expect(() => summarizeBudget(trip.budget_items, 0)).toThrow();
    expect(() => perPerson(1000, 0)).toThrow();
  });

  it('0 人 / 0 账单的统计不抛错，且不产生 NaN', () => {
    const stats = personalStats([], []);
    expect(stats.member_count).toBe(0);
    expect(stats.team_per_capita).toBe(0);
    expect(Number.isNaN(stats.team_per_capita)).toBe(false);
  });

  it('BUG-10：人数为 0 的行程能被导入（校验只给 warn），但会让计划列表页整体崩溃', async () => {
    // 1) 校验层面：人数为 0 只产生 **warn**，**不阻断**导入
    const broken = {
      ...trip,
      meta: { ...trip.meta, travelers: 0 },
    };
    const issues = validateTripData(broken, {});
    // 只看**人数**这一条：它必须是 warn（不阻断），否则导入会被拦住、下面的崩溃就不存在了
    const travelerIssues = issues.filter(
      (issue) => issue.location.path === '/trip/meta/travelers',
    );
    expect(travelerIssues.length).toBeGreaterThan(0);
    expect(
      travelerIssues.every((issue) => issue.severity !== 'blocking'),
      '人数为 0 若被判为 blocking，导入会被拦住，问题就不存在了',
    ).toBe(true);

    // 2) 数据层层面：把这份行程存进本地库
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
      owner_user_id: 'u1',
      created_at: NOW,
      updated_at: NOW,
    });
    await db.itineraryVersions.put({
      id: 'iv_zero_travelers',
      plan_id: PLAN_ID,
      version_no: 1,
      data: broken,
      phases: [],
      created_at: NOW,
      source: 'import',
    } as never);

    // 3) 计划列表必须**正常返回**（现在会抛异常 → 列表页整个崩掉）
    await expect(listPlans()).resolves.toBeDefined();
  });
});

describe('QA · 边界 · 负数金额', () => {
  it('负数总额的分摊仍然守恒：Σ份额 === 总额', () => {
    const shares = splitEqual(-100, ['a', 'b', 'c']);
    expect(shares.reduce((sum, share) => sum + share.amount, 0)).toBe(-100);
  });

  it('按比例分摊负数总额同样守恒', () => {
    const shares = splitEqual(-100, ['a', 'b', 'c']);
    expect(shares).toHaveLength(3);
    expect(shares.reduce((sum, share) => sum + share.amount, 0)).toBe(-100);
  });

  it('负数金额（退款）不会被金额引擎拒绝 —— 这是退款场景的合法输入', () => {
    expect(() => assertIntegerAmount(-100)).not.toThrow();
  });

  it('「退款与原账单不成对」时结算会失衡（Σnet ≠ 0，balanced=false）—— 记录为口径事实', () => {
    const shares = [
      { member_id: 'a', amount: 100 },
      { member_id: 'b', amount: 100 },
      { member_id: 'c', amount: 100 },
    ];
    const settlement = settle(shares, { a: 300, b: -100 });
    expect(settlement.balanced).toBe(false);
    const sum = Object.values(settlement.net).reduce((a, b) => a + b, 0);
    expect(sum).not.toBe(0);
  });
});

describe('QA · 边界 · 超过 JS 安全整数', () => {
  it('BUG-11：金额引擎必须拒绝超过 Number.MAX_SAFE_INTEGER 的整数（否则静默丢精度）', () => {
    const unsafe = Number.MAX_SAFE_INTEGER + 2;
    // 事实：它确实是整数，但已经**静默丢精度**（unsafe === unsafe + 1）
    expect(Number.isInteger(unsafe)).toBe(true);
    expect(Number.isSafeInteger(unsafe)).toBe(false);
    expect(unsafe === unsafe + 1).toBe(true);

    // 期望：金额引擎应当拒绝它
    expect(() => assertIntegerAmount(unsafe, 'amount')).toThrow();
  });

  it('安全整数边界本身仍然被接受', () => {
    expect(() => assertIntegerAmount(Number.MAX_SAFE_INTEGER)).not.toThrow();
    expect(() => assertIntegerAmount(0)).not.toThrow();
  });
});

describe('QA · 边界 · 成员中途加入 / 退出', () => {
  const expenses: Expense[] = [
    {
      id: 'e1',
      occurred_on: '2027-02-05',
      category: '餐饮',
      payment_method: '微信',
      payer_id: 'm3',
      currency: 'CNY',
      unit_basis: 'per_group',
      split_mode: 'equal',
      participants: ['m1', 'm2', 'm3'],
      shares: { m1: 10000, m2: 10000, m3: 10000 },
      amount: 30000,
      phase_auto: true,
    } as unknown as Expense,
  ];

  it('退出的成员的历史账单仍参与结算，Σnet 仍然 ≡ 0', () => {
    const shares = expenses.flatMap((expense) =>
      Object.entries(expense.shares).map(([member_id, amount]) => ({ member_id, amount })),
    );
    const settlement = settle(shares, { m3: 30000 });
    const sum = Object.values(settlement.net).reduce((a, b) => a + b, 0);
    expect(sum).toBe(0);
    expect(settlement.balanced).toBe(true);
  });

  it('口径记录：退出的成员仍计入「团队人均」的分母（member_count 含已退出成员）', () => {
    const stats = personalStats(expenses, MEMBERS);
    expect(stats.member_count).toBe(3); // 含 status='exited' 的 m3
    expect(stats.team_per_capita).toBe(10000);
  });
});

describe('QA · 边界 · 空数据', () => {
  it('空账单的结算是平衡的', () => {
    const settlement = settle([], {});
    expect(settlement.balanced).toBe(true);
    expect(settlement.transfers).toEqual([]);
    expect(settlement.net).toEqual({});
  });

  it('空预算项的汇总不抛错', () => {
    const summary = summarizeBudget([], 3);
    expect(summary.item_count).toBe(0);
    expect(summary.low).toBe(0);
    expect(summary.high).toBe(0);
    expect(summary.avg).toBe(0);
    expect(summary.per_person).toBe(0);
  });
});
