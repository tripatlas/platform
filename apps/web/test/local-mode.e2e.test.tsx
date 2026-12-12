/**
 * 本地模式端到端冒烟测试。
 * ---------------------------------------------------------------
 * 【验收场景】后端未就绪时，本地模式的行为：
 * 1. `probeApi('/api/health')` 失败 → 数据层切到 `local` 模式并给出提示；
 * 2. 本地库是**空的**：没有任何预置计划 / 预置账号，登录后看到的是空状态；
 * 3. 用户自己新建计划 → 计划出现在列表里，打开行程页看到空行程骨架；
 * 4. 本地账号**不是**平台超管：不出现「平台管理」入口（平台角色只能由服务端授予）；
 * 5. 行程页渲染仍然由**同源渲染器**完成（用测试夹具写入一份计划来验证，
 *    夹具只在测试里存在，产品运行时不会预置）。
 *
 * 本测试用 `fake-indexeddb` 提供 IndexedDB，模拟真实浏览器的本地库。
 */

import 'fake-indexeddb/auto';
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from '../src/App';
import { db } from '../src/data/db';
import { buildReferenceTrip } from '../src/data/referenceTrip';

/** 清空本地库，保证每个用例从同一状态开始。 */
async function resetDatabase(): Promise<void> {
  await db.open();
  await Promise.all(db.tables.map((table) => table.clear()));
}

/** 在登录页用任意邮箱 + 密码登录（本地模式没有账号体系）。 */
async function loginAs(email: string): Promise<void> {
  render(<App />);
  await waitFor(() => expect(screen.getByTestId('login-email')).toBeTruthy(), { timeout: 5000 });
  fireEvent.change(screen.getByTestId('login-email'), { target: { value: email } });
  fireEvent.change(screen.getByTestId('login-password'), { target: { value: 'local-pass' } });
  fireEvent.click(screen.getByTestId('login-submit'));
}

describe('本地模式（空库起步）', () => {
  beforeEach(async () => {
    await resetDatabase();
    window.history.pushState({}, '', '/login');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('后端不可用（本地模式）');
      }),
    );
  });

  afterEach(() => {
    // 每个用例都卸载 DOM：否则上一个用例挂载的 App 会留在 body 里，
    // 后续 `getByTestId` 会在多份 DOM 之间挑错元素。
    cleanup();
    vi.unstubAllGlobals();
  });

  it('后端不可用时自动降级为本地模式，并显示「本地模式」标记', { timeout: 30000 }, async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('login-submit')).toBeTruthy(), {
      timeout: 5000,
    });
    // 登录页提示当前模式
    expect(document.body.textContent).toContain('本地模式');
  });

  it('登录后没有任何预置数据，只看到空状态', { timeout: 30000 }, async () => {
    await loginAs('someone@example.com');

    await waitFor(() => expect(document.body.textContent).toContain('还没有旅行计划'), {
      timeout: 8000,
    });
    // 本地库里确实没有计划、成员、账单、分享链接
    expect(await db.plans.count()).toBe(0);
    expect(await db.members.count()).toBe(0);
    expect(await db.expenses.count()).toBe(0);
    expect(await db.shareLinks.count()).toBe(0);
    // 也没有「演示账号」这类预置用户：只有本次登录创建的这一个
    const users = await db.users.toArray();
    expect(users).toHaveLength(1);
    expect(users[0]?.email).toBe('someone@example.com');
  });

  it('自己新建的计划能出现在列表里，行程页是空骨架', { timeout: 30000 }, async () => {
    await loginAs('someone@example.com');
    await waitFor(() => expect(screen.getByTestId('create-plan-button')).toBeTruthy(), {
      timeout: 8000,
    });

    fireEvent.click(screen.getByTestId('create-plan-button'));
    const titleInput = await screen.findByTestId('wizard-title', undefined, { timeout: 5000 });

    // 只填名称即可创建
    fireEvent.change(titleInput, { target: { value: '我的第一次旅行' } });

    /**
     * 向导的步数属于**界面细节**：这里不写死「点几次下一步」，
     * 一直点到出现「创建计划」为止，向导改版时用例不会假红。
     */
    for (let step = 0; step < 5; step += 1) {
      const next = screen.queryByTestId('wizard-next');
      if (!next) break;
      fireEvent.click(next);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    fireEvent.click(await screen.findByTestId('wizard-submit', undefined, { timeout: 5000 }));

    // 创建成功后可能先进入「资料补充」页（存在就跳过；没有就直接进行程页）
    const skipProfile = await screen
      .findByTestId('profile-skip', undefined, { timeout: 2000 })
      .catch(() => null);
    if (skipProfile) fireEvent.click(skipProfile);

    // 跳过资料补充后进入行程页：**没有行程内容**（不预置任何行程数据）
    await waitFor(() => expect(screen.getByTestId('empty-import-button')).toBeTruthy(), {
      timeout: 8000,
    });
    expect(document.body.textContent).toContain('我的第一次旅行');
    expect(document.body.textContent).toContain('这个计划还没有行程');
    // 渲染器没有被挂载（没有版本就没有行程可渲染）
    expect(screen.queryByTestId('trip-render-host')).toBeNull();

    // 回到列表页：计划卡片存在，且数量恰好是 1（没有混入任何预置计划）
    window.history.pushState({}, '', '/plans');
    fireEvent(window, new PopStateEvent('popstate'));
    await waitFor(() => expect(document.body.textContent).toContain('我的第一次旅行'), {
      timeout: 8000,
    });
    expect(await db.plans.count()).toBe(1);
  });

  it('本地账号不是平台超管：不出现「平台管理」入口', { timeout: 30000 }, async () => {
    await loginAs('admin@trip.local');
    await waitFor(() => expect(screen.getByTestId('create-plan-button')).toBeTruthy(), {
      timeout: 8000,
    });
    // 即使邮箱看起来像管理员，本地模式也不会授予超管（没有「按邮箱猜角色」这种事）
    expect(screen.queryByTestId('admin-entry')).toBeNull();
    const users = await db.users.toArray();
    expect(users.every((user) => user.platform_role === 'user')).toBe(true);
  });

  it('打开行程页时由同源渲染器渲染出行程（夹具仅在测试中写入）', { timeout: 30000 }, async () => {
    // 测试夹具：直接把参考行程写进本地库（产品运行时不会这么做）
    const trip = buildReferenceTrip();
    const now = new Date().toISOString();
    await db.users.put({
      id: 'u_qa',
      email: 'qa@example.com',
      display_name: 'QA',
      platform_role: 'user',
      status: 'active',
      created_at: now,
    });
    await db.plans.put({
      id: 'plan_ref',
      title: '参考行程',
      origin: '长沙',
      destinations: ['西双版纳', '腾冲', '芒市'],
      date_from: '2027-02-05',
      date_to: '2027-02-13',
      travelers: 3,
      budget_min: 20000,
      budget_max: 35000,
      preferences: [],
      accommodation_standard: '舒适',
      member_roles: ['本人'],
      notes: '',
      owner_user_id: 'u_qa',
      created_at: now,
      updated_at: now,
    });
    await db.itineraryVersions.put({
      id: 'iv_ref_1',
      plan_id: 'plan_ref',
      version_no: 1,
      data: trip,
      phases: [],
      created_at: now,
      source: 'import',
      import_level: 'L2',
      note: '',
    });

    await loginAs('qa@example.com');
    await waitFor(() => expect(screen.getByTestId('plan-card-plan_ref')).toBeTruthy(), {
      timeout: 8000,
    });
    fireEvent.click(screen.getAllByTestId('open-itinerary')[0] as HTMLElement);

    await waitFor(() => expect(screen.getByTestId('trip-render-host')).toBeTruthy(), {
      timeout: 8000,
    });
    const host = screen.getByTestId('trip-render-host');
    // 参考行程：9 天 / 32 个地点 / 38 段交通（回归基线）
    expect(host.querySelectorAll('#daybar button[data-day]').length).toBe(10); // 全部 + D1..D9
    expect(host.querySelectorAll('.daycard').length).toBe(9);
    expect(host.textContent).toContain('示例行程');
  });
});
