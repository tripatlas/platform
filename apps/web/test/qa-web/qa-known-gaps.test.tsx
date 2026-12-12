/**
 * QA 独立复核 · **已确认过的源码缺陷**（回归基线文件）。
 * ---------------------------------------------------------------
 * 【历史说明】本文件最初收录的是 QA 写下的**失败断言**（红的），
 * 用来把「源码缺陷」固定成可复现的证据，由工程师修复后转绿。
 *
 * 【当前状态：缺陷全部已修复，断言全部为绿】
 * 覆盖的缺陷：BUG-01（participant 视图泄露团队总额与全局结算清单）、
 * BUG-02 / BUG-03（账单行缺少编辑 / 删除入口）、BUG-04 / BUG-05（转移所有权 UI
 * 缺失、admin 可改角色为 owner）、BUG-06（底图名称写死不跟随适配器）、
 * BUG-07（participant 无法编辑 / 删除自己付款的账单）。
 *
 * 文件**保留不删**：断言已从「记录缺陷」转成「**防回归**」——
 * 一旦任一缺陷重新出现，本文件立刻转红。这才是它现在的价值所在。
 *
 * 每个用例仍注明了：文件:行号 / 现象 / 验收依据。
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
import type { Expense, Member } from '@tripatlas/shared/types';
import { db } from '../../src/data/db';
import { SessionProvider, useSession } from '../../src/hooks/useSession';
import { usePermissions } from '../../src/hooks/usePermissions';
import { PlanDetailPage } from '../../src/pages/PlanDetailPage';
import { registerMapAdapter, setMapAdapter } from '../../src/lib/mapAdapter';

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

const PLAN_ID = 'plan_qa';
const NOW = '2027-01-01T00:00:00.000Z';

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
const MEMBER_IDS = MEMBERS.map((m) => m.id);

function makeExpense(id: string, payerId: string, yuan: number): Expense {
  const participants = [...MEMBER_IDS];
  const shares = splitEqual(yuan * 100, participants, participants);
  const shareMap: Record<string, number> = {};
  for (const share of shares) shareMap[share.member_id] = share.amount;
  return {
    id,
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
    destinations: ['西双版纳'],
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
  } as never);
  for (const member of MEMBERS) await db.members.put(member);
  for (const expense of [
    makeExpense('exp_owner', 'mem_owner', 100),
    makeExpense('exp_part', 'mem_part', 200),
    makeExpense('exp_admin', 'mem_admin', 300),
  ]) {
    await db.expenses.put(expense);
  }
  await db.settings.put({ key: 'seeded:v1', value: true });
}

async function signInAs(userId: string, email: string, displayName: string): Promise<void> {
  await db.users.put({
    id: userId,
    email,
    display_name: displayName,
    platform_role: 'user',
    status: 'active',
    created_at: NOW,
  });
  await db.settings.put({
    key: 'session:v1',
    value: {
      token: `local_${userId}`,
      user: {
        id: userId,
        email,
        display_name: displayName,
        platform_role: 'user',
        status: 'active',
        created_at: NOW,
      },
    },
  });
}

function PermissionsProbe(): JSX.Element {
  const { session, loading: sessionLoading } = useSession();
  const permissions = usePermissions(PLAN_ID, 'u_owner');
  if (sessionLoading || !session) return <></>;
  if (permissions.loading || permissions.members.length === 0) return <></>;
  return <div data-testid="qa-permissions-ready" />;
}

async function renderPlanDetail(
  userId: string,
  email: string,
  displayName: string,
  tab: 'itinerary' | 'expenses' | 'team',
): Promise<HTMLElement> {
  await signInAs(userId, email, displayName);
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
  await waitFor(() => expect(screen.getByTestId('qa-permissions-ready')).toBeTruthy(), {
    timeout: 10000,
  });
  if (tab === 'expenses') {
    await waitFor(() => expect(view.container.querySelector('table')).toBeTruthy(), {
      timeout: 10000,
    });
  }
  if (tab === 'team') {
    await waitFor(() => expect(screen.getByTestId('member-row-mem_owner')).toBeTruthy());
  }
  return view.container;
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

/* ══════════════════════════════════════════════════════════════
 * BUG-01 · C08 / C10 泄漏：participant 能看到团队总额与全局结算清单
 * ══════════════════════════════════════════════════════════════ */

describe('缺陷 BUG-01 · participant 视图泄露团队总额与全局结算清单', () => {
  /**
   * 源码位置：
   *   src/pages/ExpenseTab.tsx:248-293 —— 「团队总支出」面板（team_total /
   *     team_per_capita / share_per_capita）**没有**按 C08 做可见性门控；
   *   src/pages/ExpenseTab.tsx:334-351 —— 「结算建议」面板（全局转账清单）
   *     **没有**按 C10 做可见性门控（只有内层 SettlementPanel 加了 selfOnly）。
   *
   * 验收依据：参与角色的可见性验收「团队总额、他人明细、结算全局清单
   * **不可见**」；参与角色的隐私口径「参与者……**不可**看到他人明细与团队总额」。
   */
  it('participant 的记账页不应出现「团队总支出」', async () => {
    const container = await renderPlanDetail('u_part', 'part@trip.local', '王五', 'expenses');
    const text = container.textContent ?? '';
    expect(
      text.includes('团队总支出'),
      'participant 不应看到团队总支出（C08 / 需求文档 7.15）',
    ).toBe(false);
    cleanup();
  });

  it('participant 的记账页不应出现全局「结算建议」转账清单', async () => {
    const container = await renderPlanDetail('u_part', 'part@trip.local', '王五', 'expenses');
    const text = container.textContent ?? '';
    const suggestionCount = (text.match(/结算建议/g) ?? []).length;
    expect(
      suggestionCount,
      'participant 不应看到全局结算建议清单（C10 / 需求文档 7.15）',
    ).toBe(0);
    cleanup();
  });

  it('对照：owner 能看到团队总支出与全局结算建议', async () => {
    const container = await renderPlanDetail('u_owner', 'owner@trip.local', '张三（我）', 'expenses');
    const text = container.textContent ?? '';
    expect(text).toContain('团队总支出');
    expect(text).toContain('结算建议');
    cleanup();
  });
});

/* ══════════════════════════════════════════════════════════════
 * BUG-02 / BUG-03 · C06 / C07 缺少「编辑账单 / 删除账单」UI 入口
 * ══════════════════════════════════════════════════════════════ */

describe('缺陷 BUG-02 / BUG-03 · 账单行缺少编辑 / 删除入口', () => {
  /**
   * 源码位置：
   *   src/pages/ExpenseTab.tsx:218-234 —— 账单表只渲染「日期 / 类别 / 付款人 /
   *     金额 / 分摊」五列，**没有任何**编辑或删除按钮；
   *   src/hooks/usePermissions.ts:129-137 —— `canEditExpense` / `canDeleteExpense`
   *     已实现，但**全项目无任何调用点**（grep 仅命中定义处）。
   *
   * 验收依据：能力矩阵「编辑账单 / 删除账单」；
   *   参与角色只能编辑自己付款的账单「participant 尝试编辑他人付款的账单 → 被拒绝，
   *   提示『只能编辑自己支付的账单』」——该提示必须有一个编辑入口才能触发。
   */
  it('账单表应提供「编辑账单」入口（C06）', async () => {
    const container = await renderPlanDetail('u_owner', 'owner@trip.local', '张三（我）', 'expenses');
    const table = container.querySelector('table') as HTMLTableElement;
    const row = table.querySelector('tbody tr') as HTMLTableElement;
    const hasEdit =
      row.querySelector('[data-testid*="edit-expense"]') !== null ||
      [...row.querySelectorAll('button')].some((b) => (b.textContent ?? '').includes('编辑'));
    expect(hasEdit, '账单行应提供「编辑」入口（C06）——当前 ExpenseTab 完全没有').toBe(true);
    cleanup();
  });

  it('账单表应提供「删除账单」入口（C07）', async () => {
    const container = await renderPlanDetail('u_owner', 'owner@trip.local', '张三（我）', 'expenses');
    const table = container.querySelector('table') as HTMLTableElement;
    const row = table.querySelector('tbody tr') as HTMLTableElement;
    const hasDelete =
      row.querySelector('[data-testid*="delete-expense"]') !== null ||
      [...row.querySelectorAll('button')].some((b) => (b.textContent ?? '').includes('删除'));
    expect(hasDelete, '账单行应提供「删除」入口（C07）——当前 ExpenseTab 完全没有').toBe(true);
    cleanup();
  });
});

/* ══════════════════════════════════════════════════════════════
 * BUG-04 / BUG-05 · C15 转移所有权的 UI 缺失 + admin 可把成员提成 owner
 * ══════════════════════════════════════════════════════════════ */

describe('缺陷 BUG-04 / BUG-05 · 转移所有权（C15）UI 缺失', () => {
  /**
   * 源码位置：
   *   src/pages/TeamTab.tsx:168-188 —— 「改角色」下拉用 `MEMBER_ROLES.map(...)`
   *     渲染，共享包常量 `MEMBER_ROLES = ['owner','admin','participant']`
   *     （packages/shared/src/constants/enums.ts:145）→ 下拉里**包含「拥有者」**；
   *   src/pages/TeamTab.tsx 全文件 —— 没有任何「转移所有权」入口；
   *   src/data/repository.ts:359-368 —— `updateMemberRole` 对 role **无任何校验**。
   *
   * 验收依据：能力矩阵「转移所有权 | owner ✅ | admin ❌」；
   *   角色定义「管理（admin）……管理成员（邀请/移除/改角色，
   *   **仅不含转移所有权**与删除 Plan）」。
   */
  it('团队页应提供「转移所有权」入口（C15，仅 owner）', async () => {
    await renderPlanDetail('u_owner', 'owner@trip.local', '张三（我）', 'team');
    const hasTransfer =
      screen.queryByTestId('transfer-ownership') !== null ||
      (document.body.textContent ?? '').includes('转移所有权');
    expect(hasTransfer, 'owner 侧应有「转移所有权」入口（C15）——当前 TeamTab 完全没有').toBe(true);
    cleanup();
  });

  it('admin 的「改角色」下拉不应出现「拥有者」（admin 不含转移所有权）', async () => {
    await renderPlanDetail('u_admin', 'admin-member@trip.local', '李四', 'team');
    // 打开某个成员的角色下拉（MUI Select 需要 mousedown 在 combobox 上）
    const input = await screen.findByTestId('member-role-mem_part');
    const combobox =
      input.closest('.MuiInputBase-root')?.querySelector('[role="combobox"]') ?? input;
    fireEvent.mouseDown(combobox);
    await waitFor(() => expect(screen.getByRole('listbox')).toBeTruthy());
    const options = [...screen.getByRole('listbox').querySelectorAll('li')].map(
      (li) => li.textContent ?? '',
    );
    expect(
      options.some((option) => option.includes('拥有者')),
      `admin 的角色下拉不应包含「拥有者」，实际选项：${options.join(' / ')}`,
    ).toBe(false);
    cleanup();
  });
});

/* ══════════════════════════════════════════════════════════════
 * BUG-07 · C06 / C07 的 self 作用域比较了**错误的 id 空间**
 * ══════════════════════════════════════════════════════════════ */

describe('缺陷 BUG-07 · participant 永远无法编辑/删除自己付款的账单', () => {
  /**
   * 源码位置：src/hooks/usePermissions.ts:120-127
   *   `if (role === 'participant') return expense.payer_id === currentUserId;`
   *
   * 现象：`expense.payer_id` 是**成员 id**（共享包 Expense 类型注释：
   *   「付款人（成员 id）」），而 `currentUserId` 是**平台用户 id**
   *   （`session.user.id`）。两者属于不同 id 空间，**永远不相等**。
   *   ⇒ participant 的 C06 / C07 恒为 false → 「编辑 / 删除」按钮永远不出现。
   *
   * 对照（同项目内的正确写法）：src/pages/ExpenseTab.tsx:127
   *   `expense.payer_id === permissions.myMemberId`（用成员 id 比较）。
   *
   * 验收依据：能力矩阵「编辑账单 / 删除账单：participant 仅自己付款的 ✅」；
   *   「参与角色只能编辑自己付款的账单」的验收条目「participant 尝试编辑他人付款的账单 → 被拒绝，提示
   *   『只能编辑自己支付的账单』」—— 该提示必须先有编辑入口才可能触发。
   */
  it('participant 应能编辑 / 删除**自己付款的**账单', async () => {
    const container = await renderPlanDetail('u_part', 'part@trip.local', '王五', 'expenses');
    const canEditOwn =
      container.querySelector('[data-testid="edit-expense-exp_part"]') !== null;
    const canDeleteOwn =
      container.querySelector('[data-testid="delete-expense-exp_part"]') !== null;
    expect(
      canEditOwn,
      'participant 应能编辑自己付款的账单（C06 self 作用域）——usePermissions 用成员 id 与平台用户 id 比较，恒为 false',
    ).toBe(true);
    expect(
      canDeleteOwn,
      'participant 应能删除自己付款的账单（C07 self 作用域）——同上',
    ).toBe(true);
    cleanup();
  });
});

/* ══════════════════════════════════════════════════════════════
 * BUG-06 · 计划详情页「底图」写死高德（死三元）
 * ══════════════════════════════════════════════════════════════ */

describe('缺陷 BUG-06 · 「底图」名称写死，地图适配器替换后 UI 不跟随', () => {
  /**
   * 源码位置：src/pages/PlanDetailPage.tsx:138
   *   `{permissions.isSuperAdmin ? '高德' : '高德'}` —— 三元两侧**完全相同**（死代码），
   *   底图名与 `getMapAdapter().displayName` 没有任何关联。
   *
   * 影响：`src/lib/mapAdapter.ts` 提供了 `registerMapAdapter()` / `setMapAdapter()`
   * 让「地图供应商可替换」（地图降级要求），但 UI 上的底图名永远是「高德」，
   * 用户无法知道自己看到的是哪家地图。
   */
  it('切换到自定义地图适配器后，详情页的「底图」应显示该适配器的展示名', async () => {
    registerMapAdapter({
      id: 'qa-vendor',
      displayName: '自定义地图厂商',
      isConfigured: () => true,
      createMap: async () => ({ focus: () => undefined, destroy: () => undefined }),
    });
    expect(setMapAdapter('qa-vendor')).toBe(true);

    const container = await renderPlanDetail('u_owner', 'owner@trip.local', '张三（我）', 'itinerary');
    expect(container.textContent ?? '').toContain('自定义地图厂商');
    cleanup();
  });
});
