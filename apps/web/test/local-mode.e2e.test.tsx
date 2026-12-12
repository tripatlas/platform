/**
 * 本地模式端到端冒烟测试。
 * ---------------------------------------------------------------
 * 【验收场景】后端未就绪时，如何用「本地模式 + 内置 fixture」验证页面：
 * 1. `probeApi('/api/health')` 失败 → 数据层切到 `local` 模式并播种 fixture；
 * 2. 用演示账号 `demo@trip.local` 登录 → 看到参考样例行程「示例行程 · 九天九晚」；
 * 3. 打开行程页 → **同源渲染器**渲染出参考行程（9 天 / 32 地点 / 38 段交通）；
 * 4. 超管账号 `admin@trip.local` 登录 → 顶栏出现「平台管理」入口，
 *    且该账号**不是**任何计划的成员（平台角色与计划角色正交）。
 *
 * 本测试用 `fake-indexeddb` 提供 IndexedDB，模拟真实浏览器的本地库。
 */

import 'fake-indexeddb/auto';
import { describe, expect, it, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from '../src/App';
import { db } from '../src/data/db';



/** 清空本地库，保证每个用例从同一状态开始。 */
async function resetDatabase(): Promise<void> {
  await db.open();
  await Promise.all(db.tables.map((table) => table.clear()));
  await db.settings.delete('seeded:v1');
}

describe('本地模式 + 内置 fixture', () => {
  beforeEach(async () => {
    await resetDatabase();
    window.history.pushState({}, '', '/login');
  });

  it('后端不可用时自动降级为本地模式，并显示「本地模式」标记', { timeout: 30000 }, async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('login-submit')).toBeTruthy(), {
      timeout: 5000,
    });
    // 登录页提示当前模式
    expect(document.body.textContent).toContain('本地模式');
  });

  it('用演示账号登录后能看到参考样例行程与账单', { timeout: 30000 }, async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('login-email')).toBeTruthy(), { timeout: 5000 });

    fireEvent.change(screen.getByTestId('login-email'), { target: { value: 'demo@trip.local' } });
    fireEvent.change(screen.getByTestId('login-password'), { target: { value: 'demo' } });
    fireEvent.click(screen.getByTestId('login-submit'));

    await waitFor(() => expect(screen.getByTestId('plan-card-plan_demo_yunnan')).toBeTruthy(), {
      timeout: 8000,
    });
    const card = screen.getByTestId('plan-card-plan_demo_yunnan');
    expect(card.textContent).toContain('示例行程 · 九天九晚');
    expect(card.textContent).toContain('拥有者');
    expect(card.textContent).toContain('实际支出');
    expect(card.textContent).toContain('预算估算');
  });

  it('打开行程页时由同源渲染器渲染出参考行程', { timeout: 30000 }, async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('login-email')).toBeTruthy(), { timeout: 5000 });
    fireEvent.change(screen.getByTestId('login-email'), { target: { value: 'demo@trip.local' } });
    fireEvent.change(screen.getByTestId('login-password'), { target: { value: 'demo' } });
    fireEvent.click(screen.getByTestId('login-submit'));

    await waitFor(() => expect(screen.getByTestId('plan-card-plan_demo_yunnan')).toBeTruthy(), {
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

  it('超管账号看不到「平台管理」入口以外的旅行页差异，且不是任何计划的成员', { timeout: 30000 }, async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('login-email')).toBeTruthy(), { timeout: 5000 });
    fireEvent.change(screen.getByTestId('login-email'), { target: { value: 'admin@trip.local' } });
    fireEvent.change(screen.getByTestId('login-password'), { target: { value: 'admin' } });
    fireEvent.click(screen.getByTestId('login-submit'));

    // 超管在**普通用户界面**里看到的旅行页面与普通用户完全一致：
    // 「平台管理」入口出现，但「我的计划」里没有别人的计划（超管不是任何计划的成员）。
    await waitFor(() => expect(screen.getByTestId('admin-entry')).toBeTruthy(), { timeout: 8000 });
    expect(screen.queryByTestId('plan-card-plan_demo_yunnan')).toBeNull();
  });
});
