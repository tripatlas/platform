/**
 * 分享出口与快照语义（R8 · §2.10）。
 * ---------------------------------------------------------------
 * 钉住两件事：
 * 1. **页头「分享」菜单里只有「复制分享链接」**，不再有「下载单文件 HTML」
 *    （那份产物只由「和 AI 改」抽屉产出，用途是给 AI 改，不是给人分发）；
 * 2. **分享对话框能选「冻结当前版本」/「在地图上看」**，并且选择真的变成了
 *    数据层参数与 HTTP 请求体（不是只改了个 UI 状态）。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import { TeamTab } from '../src/pages/TeamTab';
import { PlanDetailPage } from '../src/pages/PlanDetailPage';
import { SharePage } from '../src/pages/SharePage';
import { buildPublicPlanDto } from '../src/data/publicDto';
import { getPublicPlan } from '../src/data/repository';
import { createShareLink, listShareLinks } from '../src/data/repository';
import { toCreateShareLinkBody } from '../src/api/share';
import { db } from '../src/data/db';
import { loadSession } from '../src/data/session';
import { SessionProvider } from '../src/hooks/useSession';
import { usePermissions } from '../src/hooks/usePermissions';
import { buildEditTrip } from './support/editHarness';
import type { Permissions } from '../src/hooks/usePermissions';

/**
 * 只替换「会落库 / 会打网络」的两个分享函数，其余（包括 `getPlan` / `listMembers` /
 * `listVersions`）保持真实实现 —— 这样页头用例跑的是真实数据链路。
 */
vi.mock('../src/data/repository', async () => {
  const actual = await vi.importActual<typeof import('../src/data/repository')>(
    '../src/data/repository',
  );
  return {
    ...actual,
    createShareLink: vi.fn(),
    listShareLinks: vi.fn(async () => []),
    getPublicPlan: vi.fn(),
  };
});

/** 拥有全部能力的权限桩。 */
function makePermissions(myMemberId = 'mem_1'): Permissions {
  return { can: () => true, myMemberId } as unknown as Permissions;
}

const PLAN_ID = 'plan_share';
const USER_ID = 'u_share_owner';
const NOW = '2031-01-01T00:00:00.000Z';

describe('分享对话框：快照语义与地图开关（R8）', () => {
  beforeEach(() => {
    vi.mocked(listShareLinks).mockResolvedValue([]);
    vi.mocked(createShareLink).mockResolvedValue({
      id: 'sl_1',
      plan_id: PLAN_ID,
      token: 'tok_1',
      url: 'http://localhost/s/tok_1',
      include_budget: true,
      show_members: false,
      include_notes: true,
      has_password: false,
      view_count: 0,
      revoked: false,
      created_at: NOW,
      created_by: 'mem_1',
      mode: 'frozen',
      frozen_version_id: 'iv_1',
      show_map: false,
    });
  });

  it('选「冻结当前版本」+ 关掉「在地图上看」→ createShareLink 收到 mode/show_map', async () => {
    render(
      <MemoryRouter>
        <TeamTab planId={PLAN_ID} permissions={makePermissions()} />
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByTestId('create-share-link'));

    // 默认：跟随最新 + 显示地图
    expect((screen.getByTestId('share-mode-latest') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByTestId('share-show-map') as HTMLInputElement).checked).toBe(true);

    fireEvent.click(screen.getByTestId('share-mode-frozen'));
    fireEvent.click(screen.getByTestId('share-show-map'));
    expect((screen.getByTestId('share-mode-frozen') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByTestId('share-show-map') as HTMLInputElement).checked).toBe(false);

    fireEvent.click(screen.getByRole('button', { name: '创建' }));

    await waitFor(() => expect(createShareLink).toHaveBeenCalledTimes(1));
    const [, options] = vi.mocked(createShareLink).mock.calls[0]!;
    expect(options.mode).toBe('frozen');
    expect(options.show_map).toBe(false);
  });

  it('请求体映射：mode 与 show_map 真的进 JSON（服务端 schema 是 .strict()）', () => {
    const frozen = toCreateShareLinkBody({
      include_budget: true,
      show_members: false,
      include_notes: true,
      mode: 'frozen',
      show_map: false,
    });
    expect(frozen).toMatchObject({ mode: 'frozen', show_map: false });
    expect(frozen).not.toHaveProperty('expires_at');

    // 缺省（跟随最新 + 显示地图）时不发多余字段，减少与服务端契约的耦合面
    const defaults = toCreateShareLinkBody({
      include_budget: true,
      show_members: false,
      include_notes: true,
    });
    expect(defaults).not.toHaveProperty('mode');
    expect(defaults).not.toHaveProperty('show_map');
  });
});

describe('页头导出菜单只剩「复制分享链接」（R8）', () => {
  /** 权限就绪探针（`usePermissions` 是异步读 Dexie 的，不能提前断言）。 */
  function PermissionsReady(): JSX.Element {
    const permissions = usePermissions(PLAN_ID, USER_ID);
    if (permissions.loading || permissions.members.length === 0) return <></>;
    return <div data-testid="share-permissions-ready" />;
  }

  beforeEach(async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('测试：后端不可用（本地模式）');
      }),
    );
    await db.plans.clear();
    await db.itineraryVersions.clear();
    await db.members.clear();
    await db.users.clear();
    await db.settings.clear();
    await db.shareLinks.clear();

    const user = { id: USER_ID, email: 'owner@trip.local', display_name: '我' };
    await db.users.put({
      id: user.id,
      email: user.email,
      display_name: user.display_name,
      platform_role: 'user',
      status: 'active',
      created_at: NOW,
    } as never);
    await db.settings.put({
      key: 'session:v1',
      value: {
        token: `local_${user.id}`,
        user: { ...user, platform_role: 'user', status: 'active', created_at: NOW },
      },
    });
    await loadSession();

    await db.plans.put({
      id: PLAN_ID,
      title: '分享出口样例行',
      origin: '杭州',
      destinations: ['大理'],
      date_from: '2031-05-01',
      date_to: '2031-05-02',
      travelers: 2,
      preferences: [],
      member_roles: [],
      accommodation_standard: '舒适',
      notes: '',
      owner_user_id: USER_ID,
      created_at: NOW,
      updated_at: NOW,
    });
    await db.itineraryVersions.put({
      id: 'iv_share',
      plan_id: PLAN_ID,
      version_no: 1,
      data: buildEditTrip(),
      phases: [],
      created_at: NOW,
      source: 'import',
      import_level: 'L2',
    } as never);
    await db.members.put({
      id: 'mem_share_owner',
      user_id: USER_ID,
      plan_id: PLAN_ID,
      display_name: '我',
      role: 'owner',
      contact: 'none',
      joined_at: NOW,
      status: 'active',
    } as never);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('菜单里有「复制分享链接」，没有「下载单文件 HTML」', async () => {
    render(
      <MemoryRouter initialEntries={[`/plans/${PLAN_ID}/itinerary`]}>
        <SessionProvider>
          <Routes>
            <Route
              path="/plans/:planId/:tab"
              element={
                <>
                  <PermissionsReady />
                  <PlanDetailPage />
                </>
              }
            />
          </Routes>
        </SessionProvider>
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByTestId('share-permissions-ready')).toBeTruthy(), {
      timeout: 10000,
    });
    const trigger = await waitFor(() => screen.getByTestId('export-button'), { timeout: 10000 });
    // 页头按钮的文案已从「导出」改成「分享」
    expect(trigger.textContent).toContain('分享');

    fireEvent.click(trigger);
    expect(await screen.findByTestId('copy-share-link')).toBeTruthy();
    expect(screen.getByText('复制分享链接')).toBeTruthy();
    expect(screen.queryByText(/下载单文件/)).toBeNull();
  });
});

describe('分享页「在地图上看」开关（R8）', () => {
  /** 渲染分享路由。 */
  const renderShare = (): ReturnType<typeof render> =>
    render(
      <MemoryRouter initialEntries={['/s/tok_1']}>
        <Routes>
          <Route path="/s/:token" element={<SharePage />} />
        </Routes>
      </MemoryRouter>,
    );

  /** 构造一份公开 DTO，并指定地图开关。 */
  const dtoWithMap = (showMap: boolean): ReturnType<typeof buildPublicPlanDto> => ({
    ...buildPublicPlanDto({
      shareId: 'tok_1',
      includeBudget: false,
      showMembers: false,
      includeNotes: true,
      trip: buildEditTrip(),
      phases: [],
      members: [],
      generatedAt: NOW,
    }),
    public_meta: {
      ...buildPublicPlanDto({
        shareId: 'tok_1',
        includeBudget: false,
        showMembers: false,
        includeNotes: true,
        trip: buildEditTrip(),
        phases: [],
        members: [],
        generatedAt: NOW,
      }).public_meta,
      show_map: showMap,
    },
  });

  it('show_map = false → 不渲染地图区域（也不挂载 MapView）', async () => {
    vi.mocked(getPublicPlan).mockResolvedValue(dtoWithMap(false));
    const view = renderShare();

    expect(await screen.findByText('你正在查看只读分享视图')).toBeTruthy();
    await waitFor(() => expect(view.container.querySelector('#app')).toBeTruthy(), { timeout: 10000 });

    const mapEl = view.container.querySelector<HTMLElement>('#map');
    expect(mapEl?.style.display).toBe('none');
    expect(view.container.querySelector('[data-testid="map-canvas"]')).toBeNull();
    expect(view.container.querySelector('[data-testid="map-fallback"]')).toBeNull();
    cleanup();
  });

  it('show_map = true → 地图区域照旧渲染', async () => {
    vi.mocked(getPublicPlan).mockResolvedValue(dtoWithMap(true));
    const view = renderShare();

    expect(await screen.findByText('你正在查看只读分享视图')).toBeTruthy();
    await waitFor(() => expect(view.container.querySelector('#app')).toBeTruthy(), { timeout: 10000 });

    const mapEl = view.container.querySelector<HTMLElement>('#map');
    expect(mapEl?.style.display).not.toBe('none');
    cleanup();
  });
});
