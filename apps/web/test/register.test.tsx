/**
 * 注册入口（Web 登录页）。
 * ---------------------------------------------------------------
 * 登录页必须同时提供**登录**与**注册**两条路径：
 * - 本地模式（后端未就绪）：注册写入本机库并直接进入应用；
 * - 远程模式：注册打 `/api/auth/register`（数据层语义见 `register-data.test.ts`）。
 *
 * 【为什么要 stub fetch】本用例断言的是「后端不可用时的本地路径」，
 * 而开发机上 8080 端口常常真的跑着服务端；不 stub 会让用例随环境漂移。
 */

import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

import { App } from '../src/App';
import { db } from '../src/data/db';

/** 清空本地库，保证每个用例从同一状态开始。 */
async function resetDatabase(): Promise<void> {
  await db.open();
  await Promise.all(db.tables.map((table) => table.clear()));
  await db.settings.delete('seeded:v1');
}

describe('登录页的注册入口', () => {
  beforeEach(async () => {
    await resetDatabase();
    window.history.pushState({}, '', '/login');
    // 明确模拟「后端不可用」→ 数据层落在本地模式
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
  });

  it('本地模式下可注册新账号并直接进入应用', { timeout: 30000 }, async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('login-submit')).toBeTruthy(), { timeout: 5000 });

    fireEvent.click(screen.getByTestId('auth-tab-register'));
    fireEvent.change(screen.getByTestId('register-name'), { target: { value: '新用户' } });
    fireEvent.change(screen.getByTestId('register-email'), { target: { value: 'newbie@trip.local' } });
    fireEvent.change(screen.getByTestId('register-password'), { target: { value: 'password-123' } });
    fireEvent.change(screen.getByTestId('register-confirm'), { target: { value: 'password-123' } });
    fireEvent.click(screen.getByTestId('register-submit'));

    await waitFor(() => expect(screen.getByText('我的旅行计划')).toBeTruthy(), { timeout: 8000 });
    expect(screen.queryByTestId('login-submit')).toBeNull();
  });

  it('两次密码不一致时不提交，并给出明确提示', { timeout: 30000 }, async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByTestId('login-submit')).toBeTruthy(), { timeout: 5000 });

    fireEvent.click(screen.getByTestId('auth-tab-register'));
    fireEvent.change(screen.getByTestId('register-name'), { target: { value: '手滑用户' } });
    fireEvent.change(screen.getByTestId('register-email'), { target: { value: 'typo@trip.local' } });
    fireEvent.change(screen.getByTestId('register-password'), { target: { value: 'password-123' } });
    fireEvent.change(screen.getByTestId('register-confirm'), { target: { value: 'password-456' } });
    fireEvent.click(screen.getByTestId('register-submit'));

    const notice = await screen.findByTestId('register-error');
    expect(notice.textContent).toContain('两次输入的密码不一致');
    expect(screen.queryByText('我的旅行计划')).toBeNull();
  });
});
