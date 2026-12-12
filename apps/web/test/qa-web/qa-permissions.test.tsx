/**
 * QA 独立复核 · 权限（任务 F）。
 * ---------------------------------------------------------------
 * 【判定依据】「能力矩阵」：
 *   - owner：全部 15 项；唯一可删除 Plan、唯一可转移所有权；
 *   - admin：编辑行程 + 账单 + 成员（**不含**转移所有权与删除 Plan）+ 创建分享链接；
 *   - participant：查看行程 + 记账（新增 / 编辑**自己付款的**账单 / 删除自己付款的账单 /
 *     查看自己的应付/已付/净额）；
 *   - viewer（分享访客）：仅查看行程。
 *
 * 参与角色的可见性验收：「用户在『参与者』角色查看团队账单 → **团队总额、他人明细、
 * 结算全局清单不可见**；仅见自己相关数据与『团队总账单数（不含金额）』」。
 * 平台角色正交要求：平台级超管与计划级角色**完全正交**，超管**不是**任何计划的成员。
 *
 * 本文件把「15 条能力」逐条映射到**真实 DOM 行为**上验证，而不是只测纯函数。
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


import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { splitEqual } from '@tripatlas/shared/split';
import { migrateLegacy } from '@tripatlas/shared/migrate';
import type { LegacyBundle } from '@tripatlas/shared/migrate';
import type { Expense, Member, MemberRole } from '@tripatlas/shared/types';
import { db } from '../../src/data/db';
import { listPlans } from '../../src/data/repository';
import { loadSession } from '../../src/data/session';
import { SessionProvider, useSession } from '../../src/hooks/useSession';
import { usePermissions } from '../../src/hooks/usePermissions';
import { PlanDetailPage } from '../../src/pages/PlanDetailPage';
import { PlanListPage } from '../../src/pages/PlanListPage';
import {
  CAPABILITIES,
  capabilitiesForRole,
  roleHasCapability,
  type CapabilityId,
} from '../../src/lib/capabilities';

/* ── 参考 fixture（路径不写死） ── */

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

const trip = migrateLegacy(legacy, {
  travelers: 3,
  title: '示例行程',
  year: 2027,
});

/* ── 固定测试数据 ── */

const PLAN_ID = 'plan_qa';
const NOW = '2027-01-01T00:00:00.000Z';

const USERS = {
  owner: { id: 'u_owner', email: 'owner@trip.local', display_name: '张三（我）' },
  admin: { id: 'u_admin', email: 'admin-member@trip.local', display_name: '李四' },
  participant: { id: 'u_part', email: 'part@trip.local', display_name: '王五' },
  superAdmin: { id: 'u_super', email: 'admin@trip.local', display_name: '平台超管' },
} as const;

const MEMBERS: Member[] = [
  {
    id: 'mem_owner',
    user_id: 'u_owner',
    plan_id: PLAN_ID,
    display_name: '张三（我）',
    role: 'owner',
    contact: 'none',
    joined_at: NOW,
    status: 'active',
  },
  {
    id: 'mem_admin',
    user_id: 'u_admin',
    plan_id: PLAN_ID,
    display_name: '李四',
    role: 'admin',
    contact: 'none',
    joined_at: NOW,
    status: 'active',
  },
  {
    id: 'mem_part',
    user_id: 'u_part',
    plan_id: PLAN_ID,
    display_name: '王五',
    role: 'participant',
    contact: 'none',
    joined_at: NOW,
    status: 'active',
  },
];

const MEMBER_IDS = MEMBERS.map((member) => member.id);

/** 构造一笔均分账单（份额由共享包分摊引擎算）。 */
function makeExpense(id: string, payerId: string, yuan: number): Expense {
  const participants = [...MEMBER_IDS];
  const shares = splitEqual(yuan * 100, participants, participants);
  const shareMap: Record<string, number> = {};
  for (const share of shares) shareMap[share.member_id] = share.amount;
  return {
    id,
    // Dexie 按 plan_id 建索引；生产侧由 createExpense / seed 写入时补上
    plan_id: PLAN_ID,
    occurred_on: '2027-02-05',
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
    note: `QA ${id}`,
  } as unknown as Expense;
}

const EXPENSES: Expense[] = [
  makeExpense('exp_owner', 'mem_owner', 100),
  makeExpense('exp_part', 'mem_part', 200),
  makeExpense('exp_admin', 'mem_admin', 300),
];

/** 播种本地库。 */
async function seedDb(): Promise<void> {
  await db.plans.clear();
  await db.itineraryVersions.clear();
  await db.members.clear();
  await db.expenses.clear();
  await db.shareLinks.clear();
  await db.users.clear();
  await db.settings.clear();

  await db.plans.put({
    id: PLAN_ID,
    title: '示例行程 · 九天九晚',
    origin: '长沙',
    destinations: ['西双版纳', '腾冲', '芒市'],
    date_from: '2027-02-05',
    date_to: '2027-02-13',
    travelers: 3,
    preferences: [],
    member_roles: [],
    accommodation_standard: '舒适',
    notes: '',
    owner_user_id: 'u_owner',
    created_at: NOW,
    updated_at: NOW,
  });
  await db.itineraryVersions.put({
    id: 'iv_qa',
    plan_id: PLAN_ID,
    version_no: 1,
    data: trip,
    phases: [],
    created_at: NOW,
    source: 'import',
    import_level: 'L2',
  } as never);
  for (const member of MEMBERS) await db.members.put(member);
  for (const expense of EXPENSES) await db.expenses.put(expense);
  await db.shareLinks.put({
    id: 'sl_qa',
    plan_id: PLAN_ID,
    include_budget: true,
    show_members: false,
    include_notes: true,
    has_password: false,
    view_count: 0,
    revoked: false,
    created_at: NOW,
    created_by: 'mem_owner',
  } as never);
  // 播种标记：避免触发 fixture 播种路径（QA 期间源码侧发生过一次 fixture 改名）
  await db.settings.put({ key: 'seeded:v1', value: true });
}

/** 切换登录身份（并同步 repository 的 CURRENT_USER_ID）。 */
async function signInAs(
  userId: keyof typeof USERS,
  platformRole: 'user' | 'super_admin',
): Promise<void> {
  const user = USERS[userId];
  await db.users.put({
    id: user.id,
    email: user.email,
    display_name: user.display_name,
    platform_role: platformRole,
    status: 'active',
    created_at: NOW,
  });
  await db.settings.put({
    key: 'session:v1',
    value: {
      token: `local_${user.id}`,
      user: {
        id: user.id,
        email: user.email,
        display_name: user.display_name,
        platform_role: platformRole,
        status: 'active',
        created_at: NOW,
      },
    },
  });
  await loadSession();
}

beforeAll(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new Error('QA: 后端不可用（本地模式）');
    }),
  );
});

beforeEach(async () => {
  await seedDb();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/**
 * 权限就绪探针。
 *
 * `usePermissions` 是**异步**从 Dexie 读成员表的，组件首帧时 `role` 仍是 null
 * （= 没有任何能力）。若不等待就断言，会出现「因为权限还没到所以按钮不存在」
 * 的**假阴性**。这里直接复用生产 hook，读到成员即视为权限已就绪。
 */
function PermissionsProbe(): JSX.Element {
  const { session, loading: sessionLoading } = useSession();
  const permissions = usePermissions(PLAN_ID, 'u_owner');
  // 会话与成员都到位，角色判定才有意义（role 由 session.user.id 推导）
  if (sessionLoading || !session) return <></>;
  if (permissions.loading || permissions.members.length === 0) return <></>;
  return <div data-testid="qa-permissions-ready" />;
}

/** 各页级 Tab 的「已就绪」标志（避免在异步数据到达前断言）。 */
async function waitForTabReady(
  tab: 'itinerary' | 'expenses' | 'team',
  container: HTMLElement,
): Promise<void> {
  // 超时放宽：整套测试并行跑时 jsdom + Dexie 的首次 IO 可能偏慢
  const OPTS = { timeout: 10000 };
  if (tab === 'itinerary') {
    // 宿主存在还不够 —— 要等共享包的 HTML 真正被塞进宿主
    await waitFor(() => {
      const host = container.querySelector('[data-testid="trip-render-host"]');
      expect(host?.querySelector('#app')).toBeTruthy();
    }, OPTS);
    return;
  }
  if (tab === 'expenses') {
    await waitFor(() => expect(container.querySelector('table')).toBeTruthy(), OPTS);
    return;
  }
  await waitFor(() => expect(screen.getByTestId('member-row-mem_owner')).toBeTruthy(), OPTS);
}

/** 渲染计划详情页（指定页级 Tab）。 */
async function renderPlanDetail(
  userId: keyof typeof USERS,
  tab: 'itinerary' | 'expenses' | 'team',
): Promise<HTMLElement> {
  await signInAs(userId, userId === 'superAdmin' ? 'super_admin' : 'user');
  const view = render(
    <MemoryRouter initialEntries={[`/plans/${PLAN_ID}/${tab}`]}>
      <SessionProvider>
        <Routes>
          <Route
            path="/plans/:planId/:tab"
            element={
              <>
                <PermissionsProbe />
                <PlanDetailPage />
              </>
            }
          />
        </Routes>
      </SessionProvider>
    </MemoryRouter>,
  );
  await waitFor(() => expect(screen.getByTestId('detail-tabs')).toBeTruthy());
  // 权限先就绪（否则能力判定都还停留在 role=null）
  // 超时放宽：整套测试并行跑时 jsdom + Dexie 的首次 IO 可能偏慢
  await waitFor(() => expect(screen.getByTestId('qa-permissions-ready')).toBeTruthy(), {
    timeout: 10000,
  });
  await waitForTabReady(tab, view.container);
  return view.container;
}

/* ──────────────────────────────────────────────────────────────
 * 1. 能力矩阵本身（与 能力矩阵逐格对拍）
 * ────────────────────────────────────────────────────────────── */

describe('QA · 15 条能力矩阵与 能力矩阵对拍', () => {
  /** 能力矩阵：owner / admin / participant / viewer。 */
  const EXPECTED_MATRIX: Record<CapabilityId, Record<MemberRole | 'viewer', boolean>> = {
    C01: { owner: true, admin: true, participant: true, viewer: true },
    C02: { owner: true, admin: true, participant: true, viewer: true },
    C03: { owner: true, admin: true, participant: false, viewer: false },
    C04: { owner: true, admin: true, participant: true, viewer: false },
    C05: { owner: true, admin: true, participant: true, viewer: false },
    C06: { owner: true, admin: true, participant: true, viewer: false },
    C07: { owner: true, admin: true, participant: true, viewer: false },
    C08: { owner: true, admin: true, participant: false, viewer: false },
    C09: { owner: true, admin: true, participant: false, viewer: false },
    C10: { owner: true, admin: true, participant: false, viewer: false },
    C11: { owner: true, admin: true, participant: true, viewer: false },
    C12: { owner: true, admin: true, participant: false, viewer: false },
    C13: { owner: true, admin: true, participant: false, viewer: false },
    C14: { owner: true, admin: false, participant: false, viewer: false },
    C15: { owner: true, admin: false, participant: false, viewer: false },
  };

  it('恰好 15 条能力，编号 C01..C15 连续无缺', () => {
    expect(CAPABILITIES).toHaveLength(15);
    expect(CAPABILITIES.map((c) => c.id)).toEqual([
      'C01',
      'C02',
      'C03',
      'C04',
      'C05',
      'C06',
      'C07',
      'C08',
      'C09',
      'C10',
      'C11',
      'C12',
      'C13',
      'C14',
      'C15',
    ]);
  });

  it('逐格对拍：每个角色在每条能力上的判定与 能力矩阵一致', () => {
    const mismatches: string[] = [];
    for (const [id, byRole] of Object.entries(EXPECTED_MATRIX) as Array<
      [CapabilityId, Record<MemberRole | 'viewer', boolean>]
    >) {
      for (const role of ['owner', 'admin', 'participant'] as MemberRole[]) {
        const actual = roleHasCapability(role, id);
        if (actual !== byRole[role]) {
          mismatches.push(`${id} / ${role}: 实现=${actual} 期望=${byRole[role]}`);
        }
      }
    }
    expect(mismatches, `能力矩阵与期望矩阵不一致：\n${mismatches.join('\n')}`).toEqual([]);
  });

  it('owner 拥有全部 15 条；admin 13 条（无 C14/C15）；participant 7 条', () => {
    expect(capabilitiesForRole('owner')).toHaveLength(15);
    expect([...capabilitiesForRole('admin')].sort()).toEqual([
      'C01',
      'C02',
      'C03',
      'C04',
      'C05',
      'C06',
      'C07',
      'C08',
      'C09',
      'C10',
      'C11',
      'C12',
      'C13',
    ]);
    expect([...capabilitiesForRole('participant')].sort()).toEqual([
      'C01',
      'C02',
      'C04',
      'C05',
      'C06',
      'C07',
      'C11',
    ]);
    // 非成员没有任何能力
    expect(capabilitiesForRole(null)).toEqual([]);
  });
});

/* ──────────────────────────────────────────────────────────────
 * 2. 能力 → UI 行为（逐条）
 * ────────────────────────────────────────────────────────────── */

describe('QA · 能力矩阵逐条走 UI 行为', () => {
  it('C01 / C02：三个角色都能看行程（含总览与提醒面板）', async () => {
    for (const user of ['owner', 'admin', 'participant'] as const) {
      const container = await renderPlanDetail(user, 'itinerary');
      expect(screen.getByTestId('trip-render-host'), `${user} 应能看到行程`).toBeTruthy();
      // 总览与提醒由同源渲染器的「行程总览 / 特别提醒」提供
      expect(container.textContent ?? '').toContain('行程总览');
      expect(container.textContent ?? '').toContain('特别提醒');
      cleanup();
    }
  });

  it('C03：owner/admin 看得到「导入」入口，participant 看不到', async () => {
    await renderPlanDetail('owner', 'itinerary');
    expect(screen.queryByTestId('import-button')).toBeTruthy();
    cleanup();

    await renderPlanDetail('admin', 'itinerary');
    expect(screen.queryByTestId('import-button')).toBeTruthy();
    cleanup();

    await renderPlanDetail('participant', 'itinerary');
    expect(screen.queryByTestId('import-button')).toBeNull();
    cleanup();
  });

  it('C04：三个角色都能看到「导出」按钮（分享访客除外，访客不在本矩阵内）', async () => {
    for (const user of ['owner', 'admin', 'participant'] as const) {
      await renderPlanDetail(user, 'itinerary');
      expect(screen.queryByTestId('export-button'), `${user} 应能导出`).toBeTruthy();
      cleanup();
    }
  });

  it('C05：三个角色都能「＋ 记一笔」', async () => {
    for (const user of ['owner', 'admin', 'participant'] as const) {
      await renderPlanDetail(user, 'expenses');
      expect(screen.queryByTestId('add-expense'), `${user} 应能新增账单`).toBeTruthy();
      cleanup();
    }
  });

  it('C06 / C07：账单行的「编辑 / 删除」按 self 作用域 —— participant 只能操作自己付款的', async () => {
    /** 取账单表里某一行上的编辑 / 删除按钮。 */
    const rowAction = (
      container: HTMLElement,
      expenseId: string,
      action: 'edit' | 'delete',
    ): boolean =>
      container.querySelector(`[data-testid="${action}-expense-${expenseId}"]`) !== null;

    // owner：三条账单都能编辑 / 删除
    const owner = await renderPlanDetail('owner', 'expenses');
    for (const id of ['exp_owner', 'exp_part', 'exp_admin']) {
      expect(rowAction(owner, id, 'edit'), `owner 应能编辑 ${id}`).toBe(true);
      expect(rowAction(owner, id, 'delete'), `owner 应能删除 ${id}`).toBe(true);
    }
    cleanup();

    // participant 的 self 作用域见 qa-known-gaps.test.tsx（BUG-07）
    const participant = await renderPlanDetail('participant', 'expenses');
    // 别人的账单：participant 既不能编辑也不能删除
    expect(rowAction(participant, 'exp_owner', 'edit')).toBe(false);
    expect(rowAction(participant, 'exp_owner', 'delete')).toBe(false);
    expect(rowAction(participant, 'exp_admin', 'edit')).toBe(false);
    expect(rowAction(participant, 'exp_admin', 'delete')).toBe(false);
    cleanup();
  });

  it('C08：owner/admin 看得到「按阶段汇总」；participant 看不到', async () => {
    const owner = await renderPlanDetail('owner', 'expenses');
    expect(owner.textContent ?? '').toContain('按阶段汇总');
    cleanup();

    const admin = await renderPlanDetail('admin', 'expenses');
    expect(admin.textContent ?? '').toContain('按阶段汇总');
    cleanup();

    const participant = await renderPlanDetail('participant', 'expenses');
    expect(participant.textContent ?? '').not.toContain('按阶段汇总');
    cleanup();
  });

  it('C09：owner/admin 能看到他人付款的账单；participant 只能看到自己付款的', async () => {
    /** 账单表的行数（记账 Tab 里只有一张表）。 */
    const expenseRowCount = (container: HTMLElement): number => {
      const table = container.querySelector('table');
      return table ? table.querySelectorAll('tbody tr').length : -1;
    };

    const owner = await renderPlanDetail('owner', 'expenses');
    expect(expenseRowCount(owner)).toBe(3);
    cleanup();

    const admin = await renderPlanDetail('admin', 'expenses');
    expect(expenseRowCount(admin)).toBe(3);
    cleanup();

    const participant = await renderPlanDetail('participant', 'expenses');
    expect(expenseRowCount(participant)).toBe(1);
    // 只看**账单表**的付款人列（页面其它区域另有结算面板，见下方泄漏用例）
    const table = participant.querySelector('table') as HTMLTableElement;
    const payers = [...table.querySelectorAll('tbody tr td:nth-child(3)')].map(
      (cell) => cell.textContent ?? '',
    );
    expect(payers).toEqual(['王五']);
    cleanup();
  });

  it('C10：owner/admin 的结算面板显示全员；participant 只显示自己那一行', async () => {
    await renderPlanDetail('owner', 'expenses');
    const ownerPanel = screen.getByTestId('settlement-panel').textContent ?? '';
    expect(ownerPanel).toContain('张三（我）');
    expect(ownerPanel).toContain('李四');
    expect(ownerPanel).toContain('王五');
    cleanup();

    await renderPlanDetail('participant', 'expenses');
    const partPanel = screen.getByTestId('settlement-panel').textContent ?? '';
    expect(partPanel).toContain('王五');
    expect(partPanel).not.toContain('张三（我）');
    expect(partPanel).not.toContain('李四');
    cleanup();
  });

  it('C11：三个角色都能看到自己的应付 / 已付 / 净额', async () => {
    for (const user of ['owner', 'admin', 'participant'] as const) {
      await renderPlanDetail(user, 'expenses');
      const panel = screen.getByTestId('settlement-panel').textContent ?? '';
      expect(panel, `${user} 应看到应付/已付/净额`).toContain('应付');
      expect(panel).toContain('已付');
      expect(panel).toContain('净额');
      cleanup();
    }
  });

  it('C12：owner/admin 能邀请 / 移除 / 改角色；participant 看不到入口', async () => {
    await renderPlanDetail('owner', 'team');
    expect(screen.queryByTestId('invite-member')).toBeTruthy();
    expect(screen.queryByTestId('member-remove-mem_part')).toBeTruthy();
    expect(screen.queryByTestId('member-role-mem_part')).toBeTruthy();
    cleanup();

    await renderPlanDetail('admin', 'team');
    expect(screen.queryByTestId('invite-member')).toBeTruthy();
    cleanup();

    await renderPlanDetail('participant', 'team');
    expect(screen.queryByTestId('invite-member')).toBeNull();
    expect(screen.queryByTestId('member-remove-mem_part')).toBeNull();
    expect(screen.queryByTestId('member-role-mem_part')).toBeNull();
    cleanup();
  });

  it('C13：owner/admin 能创建 / 撤销分享链接；participant 看不到', async () => {
    await renderPlanDetail('owner', 'team');
    expect(screen.queryByTestId('create-share-link')).toBeTruthy();
    cleanup();

    await renderPlanDetail('admin', 'team');
    expect(screen.queryByTestId('create-share-link')).toBeTruthy();
    cleanup();

    await renderPlanDetail('participant', 'team');
    expect(screen.queryByTestId('create-share-link')).toBeNull();
    cleanup();
  });

  it('C14：只有 owner 看得到「删除计划」菜单项', async () => {
    await renderPlanDetail('owner', 'itinerary');
    fireEvent.click(screen.getByTestId('detail-more'));
    await waitFor(() => expect(screen.getByRole('menu')).toBeTruthy());
    expect(screen.queryByTestId('delete-plan')).toBeTruthy();
    cleanup();

    await renderPlanDetail('admin', 'itinerary');
    fireEvent.click(screen.getByTestId('detail-more'));
    await waitFor(() => expect(screen.getByRole('menu')).toBeTruthy());
    expect(screen.queryByTestId('delete-plan')).toBeNull();
    cleanup();

    await renderPlanDetail('participant', 'itinerary');
    fireEvent.click(screen.getByTestId('detail-more'));
    await waitFor(() => expect(screen.getByRole('menu')).toBeTruthy());
    expect(screen.queryByTestId('delete-plan')).toBeNull();
    cleanup();
  });
});

/* ──────────────────────────────────────────────────────────────
 * 3. 平台级超管与计划级角色正交
 * ────────────────────────────────────────────────────────────── */

describe('QA · 平台级超管与计划级角色正交', () => {
  it('超管不是任何计划的成员（成员表里查不到他）', async () => {
    await signInAs('superAdmin', 'super_admin');
    const members = await db.members.toArray();
    expect(members.filter((m) => m.user_id === 'u_super')).toEqual([]);
    expect([...members.map((m) => m.role)].sort()).toEqual(['admin', 'owner', 'participant']);
  });

  it('超管登录后计划列表为空（listPlans 只返回「我参与的」）', async () => {
    await signInAs('superAdmin', 'super_admin');
    expect(await listPlans()).toEqual([]);

    // 对照：普通成员能看到自己参与的计划
    await signInAs('participant', 'user');
    expect((await listPlans()).map((p) => p.id)).toEqual([PLAN_ID]);
  });

  it('超管在计划内没有角色、没有任何计划级能力（平台能力不推导计划能力）', async () => {
    const container = await renderPlanDetail('superAdmin', 'itinerary');
    // 超管看到的是普通旅行页面，与普通用户完全一致（平台角色正交要求）
    expect(container.textContent ?? '').toContain('示例行程 · 九天九晚');
    // 但没有任何「超管专属」按钮
    expect(screen.queryByTestId('delete-plan')).toBeNull();
    // 也没有计划级能力的入口（平台角色不推导计划角色）
    expect(screen.queryByTestId('export-button')).toBeNull();
    expect(screen.queryByTestId('import-button')).toBeNull();
    cleanup();
  });

  it('超管的计划列表页面显示空态（而不是别人的计划）', async () => {
    await signInAs('superAdmin', 'super_admin');
    render(
      <MemoryRouter initialEntries={['/plans']}>
        <SessionProvider>
          <Routes>
            <Route path="/plans" element={<PlanListPage />} />
          </Routes>
        </SessionProvider>
      </MemoryRouter>,
    );
    await waitFor(() => expect(screen.getByText('还没有旅行计划')).toBeTruthy());
    expect(screen.queryByText('示例行程 · 九天九晚')).toBeNull();
    cleanup();
  });
});
