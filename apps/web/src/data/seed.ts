/**
 * 本地演示数据（fixture 播种）。
 * ---------------------------------------------------------------
 * 【原则】
 * - 行程数据来自**共享包的迁移器**（`@tripatlas/shared/migrate`），
 *   输入是仓库内的参考样例（旧格式 8 对象）—— 与回归基线同一份数据；
 * - 账单数据由共享包的**分摊引擎**（`@tripatlas/shared/split`）计算份额，
 *   前端**不自己算钱**；
 * - 播种只在「后端不可用」的本地模式下执行，不影响真实后端数据。
 */

import { migrateLegacy, type LegacyBundle } from '@tripatlas/shared/migrate';
import { splitEqual } from '@tripatlas/shared/split';
import type { Expense, Member, TripData } from '@tripatlas/shared/types';
import rawLegacy from './fixtures/reference-sample.json';
import { db } from './db';
import type { ItineraryVersion, Plan } from './types';
import { newId } from '../lib/format';

/** 参考样例（旧格式）。 */
const legacy = rawLegacy as unknown as LegacyBundle;

/**
 * 构造演示行程（参考样例 → 新契约）。
 *
 * 【为什么导出】本地播种与渲染基线快照
 * （`src/test/__snapshots__/trip-render-reference.html`）**共用这一段迁移逻辑**，
 * 因此基线与 App 实际展示的数据在构造路径上就是同一份，不可能漂移。
 *
 * 【迁移参数必须显式钉死】迁移器的年份缺省值是**当前年份**，
 * 不钉死的话迁移结果会随系统时间漂移（跨端对拍会立刻失败）。
 */
export function buildSeedTrip(): TripData {
  return migrateLegacy(legacy, {
    travelers: 3,
    title: '示例行程',
    year: 2027,
  });
}

/** 播种本地演示数据。 */
export async function seedLocalData(): Promise<void> {
  await seedDemoPlan();
  await seedEmptyPlan();
}

/** 主演示计划（含行程 + 账单 + 成员 + 分享链接）。 */
async function seedDemoPlan(): Promise<void> {
  const now = new Date().toISOString();
  const planId = 'plan_demo_yunnan';

  const trip = buildSeedTrip();

  const plan: Plan = {
    id: planId,
    title: '示例行程 · 九天九晚',
    origin: '长沙',
    destinations: ['西双版纳', '腾冲', '芒市'],
    date_from: '2027-02-05',
    date_to: '2027-02-13',
    travelers: 3,
    budget_min: 20000,
    budget_max: 35000,
    preferences: ['自然', '美食', '温泉'],
    accommodation_standard: '舒适',
    member_roles: ['长辈', '本人'],
    notes: '本人 + 两位长辈 = 3 人；机票、门票、餐饮、当地交通按 3 人计；住宿按 1 间房整间计。',
    owner_user_id: 'u_demo',
    created_at: now,
    updated_at: now,
  };
  await db.plans.put(plan);

  const version: ItineraryVersion = {
    id: 'iv_demo_v1',
    plan_id: planId,
    version_no: 1,
    data: trip,
    phases: [],
    created_at: now,
    source: 'import',
    import_level: 'L2',
    note: '由参考样例导入；预检处理了 2 条孤儿口碑（自动补建占位地点）。',
  };
  await db.itineraryVersions.put(version);

  const members: Member[] = [
    {
      id: 'mem_zhang',
      user_id: 'u_demo',
      plan_id: planId,
      display_name: '张三（我）',
      role: 'owner',
      contact: 'none',
      joined_at: now,
      status: 'active',
    },
    {
      id: 'mem_li',
      user_id: 'u_li',
      plan_id: planId,
      display_name: '李四',
      role: 'admin',
      contact: 'none',
      joined_at: now,
      status: 'active',
    },
    {
      id: 'mem_wang',
      user_id: 'u_wang',
      plan_id: planId,
      display_name: '王五',
      role: 'participant',
      contact: 'none',
      joined_at: now,
      status: 'active',
    },
  ];
  for (const member of members) await db.members.put(member);

  const memberIds = members.map((member) => member.id);

  /** 构造一笔均分账单（份额由共享包分摊引擎计算）。 */
  const shared = (overrides: Partial<Expense> & Pick<Expense, 'id' | 'amount' | 'occurred_on'>): Expense => {
    const participants = overrides.participants ?? memberIds;
    const shares = splitEqual(overrides.amount, participants, participants);
    const shareMap: Record<string, number> = {};
    for (const share of shares) shareMap[share.member_id] = share.amount;
    return {
      phase_auto: true,
      category: '餐饮',
      payment_method: '微信',
      payer_id: 'mem_zhang',
      currency: 'CNY',
      unit_basis: 'per_group',
      split_mode: 'equal',
      participants,
      shares: shareMap,
      ...overrides,
    } as Expense;
  };

  const expenses: Expense[] = [
    shared({
      id: 'exp_flight',
      occurred_on: '2027-02-05',
      category: '交通',
      payment_method: '支付宝',
      payer_id: 'mem_li',
      amount: 360000,
      unit_basis: 'per_person',
      unit_price: 120000,
      quantity: 3,
      note: '长沙 → 景洪 直飞，¥1200 × 3 人 = ¥3600',
    }),
    shared({
      id: 'exp_hotel_1',
      occurred_on: '2027-02-05',
      category: '住宿',
      payment_method: '银行卡',
      payer_id: 'mem_zhang',
      amount: 40000,
      unit_basis: 'per_group',
      note: '告庄西双景 1 间房，¥400/间（不随人数翻倍）',
    }),
    shared({
      id: 'exp_ticket',
      occurred_on: '2027-02-07',
      category: '门票',
      payment_method: '微信',
      payer_id: 'mem_wang',
      amount: 24000,
      unit_basis: 'per_person',
      unit_price: 8000,
      quantity: 3,
      note: '热带花卉园门票 ¥80 × 3 人 = ¥240',
    }),
    shared({
      id: 'exp_meal',
      occurred_on: '2027-02-07',
      category: '餐饮',
      payment_method: '现金',
      payer_id: 'mem_zhang',
      amount: 45000,
      unit_basis: 'per_person',
      unit_price: 15000,
      quantity: 3,
      note: '晚餐（人均 ¥150）',
    }),
    {
      id: 'exp_private',
      occurred_on: '2027-02-08',
      phase_auto: true,
      category: '购物',
      payment_method: '现金',
      payer_id: 'mem_zhang',
      amount: 26000,
      currency: 'CNY',
      unit_basis: 'per_group',
      split_mode: 'exclude_all',
      participants: [],
      shares: {},
      note: '个人私有支出（伴手礼）—— 不参与分摊',
    } as Expense,
  ];
  for (const expense of expenses) {
    await db.expenses.put({ ...expense, plan_id: planId } as Expense);
  }

  await db.shareLinks.put({
    id: 'sl_demo_1',
    plan_id: planId,
    include_budget: true,
    show_members: false,
    include_notes: true,
    has_password: false,
    view_count: 3,
    revoked: false,
    created_at: now,
    created_by: 'mem_zhang',
  });

  await db.users.put({
    id: 'u_demo',
    email: 'demo@trip.local',
    display_name: '张三（我）',
    platform_role: 'user',
    status: 'active',
    created_at: now,
  });
  await db.users.put({
    id: 'u_admin',
    email: 'admin@trip.local',
    display_name: '平台运营',
    platform_role: 'super_admin',
    status: 'active',
    created_at: now,
  });
}

/** 空计划（用于展示空状态引导）。 */
async function seedEmptyPlan(): Promise<void> {
  const now = new Date().toISOString();
  const plan: Plan = {
    id: 'plan_demo_empty',
    title: '清明婺源婺女洲',
    origin: '杭州',
    destinations: ['婺源'],
    date_from: undefined,
    date_to: undefined,
    travelers: 2,
    preferences: ['摄影'],
    accommodation_standard: '舒适',
    member_roles: ['本人'],
    notes: '出发日期待定。',
    owner_user_id: 'u_demo',
    // 比主演示计划早 3 天 —— 用于验证「最新到最老」排序
    created_at: new Date(Date.now() - 86400000 * 3).toISOString(),
    updated_at: now,
  };
  await db.plans.put(plan);
  await db.members.put({
    id: newId('mem'),
    user_id: 'u_demo',
    plan_id: plan.id,
    display_name: '我',
    role: 'owner',
    contact: 'none',
    joined_at: now,
    status: 'active',
  });
}
