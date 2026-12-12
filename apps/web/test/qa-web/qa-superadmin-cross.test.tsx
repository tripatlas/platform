/**
 * QA 独立复核 · 平台级超管 × 计划级角色的**叠加**行为（主理人追加的深挖项 3）。
 * ---------------------------------------------------------------
 * 主理人要求：超管访问一个自己**不是成员**的计划时，
 * **接口返回什么、UI 显示什么；被拒绝的尝试有没有写审计**。
 *
 * 【本文件的结论】
 * 1. 超管在计划内 **role = null** → 计划级能力集为空（平台能力**不推导**计划能力）；
 * 2. 超管**不是**任何计划的成员（成员表里查不到）；
 * 3. UI：超管看不到任何**写**入口（导出 / 导入 / 删除计划 / 成员管理 / 分享链接 /
 *    记账增删改）；但**行程内容仍然渲染**（只读可见）—— 这是本地模式
 *    「数据在同机 IndexedDB」+「服务端才是鉴权权威」的必然结果，记录为口径事实；
 * 4. 审计：本地模式存在 `writeAuditLog` 写入点，但**全项目无任何调用点**
 *    → 本地模式的审计表恒为空；被拒绝的尝试在本地模式下**不留痕**。
 *    在线模式由服务端负责（前端无审计写入义务）。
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
import { migrateLegacy } from '@tripatlas/shared/migrate';
import type { LegacyBundle } from '@tripatlas/shared/migrate';
import type { Member } from '@tripatlas/shared/types';
import { db } from '../../src/data/db';
import { listPlans, listMembers, writeAuditLog } from '../../src/data/repository';
import { SessionProvider, useSession } from '../../src/hooks/useSession';
import { usePermissions } from '../../src/hooks/usePermissions';
import { PlanDetailPage } from '../../src/pages/PlanDetailPage';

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
const PLAN_ID = 'plan_xadmin';
const NOW = '2027-01-01T00:00:00.000Z';

const MEMBERS: Member[] = [
  {
    id: 'mem_owner',
    user_id: 'u_owner',
    plan_id: PLAN_ID,
    display_name: '计划拥有者',
    role: 'owner',
    contact: 'none',
    joined_at: NOW,
    status: 'active',
  },
  {
    id: 'mem_part',
    user_id: 'u_part',
    plan_id: PLAN_ID,
    display_name: '普通参与人',
    role: 'participant',
    contact: 'none',
    joined_at: NOW,
    status: 'active',
  },
];

/** 权限就绪探针（等 `usePermissions` 真的拿到成员）。 */
function PermissionsProbe(): JSX.Element {
  const { session, loading: sessionLoading } = useSession();
  const permissions = usePermissions(PLAN_ID, 'u_owner');
  if (sessionLoading || !session) return <></>;
  if (permissions.loading || permissions.members.length === 0) return <></>;
  return <div data-testid="qa-permissions-ready" />;
}

async function seed(): Promise<void> {
  await db.plans.clear();
  await db.itineraryVersions.clear();
  await db.members.clear();
  await db.expenses.clear();
  await db.users.clear();
  await db.auditLogs.clear();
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
    id: 'iv_xadmin',
    plan_id: PLAN_ID,
    version_no: 1,
    data: trip,
    phases: [],
    created_at: NOW,
    source: 'import',
  } as never);
  for (const member of MEMBERS) await db.members.put(member);
  await db.settings.put({ key: 'seeded:v1', value: true });
}

async function signInAsSuperAdmin(): Promise<void> {
  await db.users.put({
    id: 'u_super',
    email: 'admin@trip.local',
    display_name: '平台超管',
    platform_role: 'super_admin',
    status: 'active',
    created_at: NOW,
  });
  await db.settings.put({
    key: 'session:v1',
    value: {
      token: 'local_u_super',
      user: {
        id: 'u_super',
        email: 'admin@trip.local',
        display_name: '平台超管',
        platform_role: 'super_admin',
        status: 'active',
        created_at: NOW,
      },
    },
  });
  const { loadSession } = await import('../../src/data/session');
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
  await seed();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('QA · 超管 × 计划角色 · 数据层', () => {
  it('超管不是任何计划的成员（成员表查不到、listMembers 不含他）', async () => {
    await signInAsSuperAdmin();
    const all = await db.members.toArray();
    expect(all.filter((m) => m.user_id === 'u_super')).toEqual([]);
    const listed = await listMembers(PLAN_ID);
    expect(listed.map((m) => m.user_id)).not.toContain('u_super');
  });

  it('超管的计划列表为空（看不到自己不是成员的计划）', async () => {
    await signInAsSuperAdmin();
    expect(await listPlans()).toEqual([]);
  });
});

describe('QA · 超管 × 计划角色 · UI 叠加行为', () => {
  it('超管直接访问非成员计划：只有只读视图，没有任何写入口', async () => {
    await signInAsSuperAdmin();
    render(
      <MemoryRouter initialEntries={[`/plans/${PLAN_ID}/itinerary`]}>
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

    // 计划级写入口一律不存在
    expect(screen.queryByTestId('export-button')).toBeNull();
    expect(screen.queryByTestId('import-button')).toBeNull();
    expect(screen.queryByTestId('delete-plan')).toBeNull();

    // 行程内容仍然渲染（只读可见）—— 记录为口径事实，不是缺陷断言
    expect(screen.getByTestId('trip-render-host')).toBeTruthy();

    // 「更多」菜单里也没有删除计划
    fireEvent.click(screen.getByTestId('detail-more'));
    await waitFor(() => expect(screen.getByRole('menu')).toBeTruthy());
    expect(screen.queryByTestId('delete-plan')).toBeNull();
    cleanup();
  });

  it('超管看不到团队页的成员管理与分享链接入口', async () => {
    await signInAsSuperAdmin();
    render(
      <MemoryRouter initialEntries={[`/plans/${PLAN_ID}/team`]}>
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
    expect(screen.queryByTestId('invite-member')).toBeNull();
    expect(screen.queryByTestId('create-share-link')).toBeNull();
    expect(screen.queryByTestId('member-remove-mem_part')).toBeNull();
    cleanup();
  });
});

describe('QA · 超管 × 计划角色 · 审计', () => {
  it('审计写入点与读取点自洽：writeAuditLog 写进去的能读出来', async () => {
    await writeAuditLog({
      actor_user_id: 'u_super',
      actor_display_name: '平台超管',
      action: 'plan.view_denied',
      target_type: 'plan',
      target_id: PLAN_ID,
      result: 'denied',
    });
    const logs = await db.auditLogs.toArray();
    expect(logs).toHaveLength(1);
    expect(logs[0]?.result).toBe('denied');
    expect(logs[0]?.actor_user_id).toBe('u_super');
  });

  it('本地模式下「被拒绝的尝试」不会自动留下审计（记录为口径事实）', async () => {
    await signInAsSuperAdmin();
    // 超管访问非成员计划 —— 本地模式下不产生任何审计记录
    await listPlans();
    expect(await db.auditLogs.count()).toBe(0);
  });
});
