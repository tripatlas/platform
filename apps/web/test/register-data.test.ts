/**
 * 注册的数据层语义（Web）。
 * ---------------------------------------------------------------
 * - **本地注册**：写入本机库、直接建会话；新账号一律普通用户；
 *   同邮箱不可重复注册（否则会出现两个同邮箱账号共享本地数据）。
 * - **远程注册**：请求打到 `/api/auth/register`，且**不携带任何角色字段**
 *   —— 提权只允许服务端授予流程写入（PRD 12.17）。
 *
 * 本文件不渲染 App，因此数据层保持默认的 `local` 模式（不会被探测结果影响）。
 */

import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { authApi } from '../src/api/client';
import { db } from '../src/data/db';
import { signUp } from '../src/data/session';

/** 清空本地库。 */
async function resetDatabase(): Promise<void> {
  await db.open();
  await Promise.all(db.tables.map((table) => table.clear()));
  await db.settings.delete('seeded:v1');
}

describe('本地注册', () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it('新账号是普通用户，且会话立即落盘', async () => {
    const session = await signUp({ email: 'member@trip.local', password: 'password-123', display_name: '成员' });

    expect(session.user.platform_role).toBe('user');
    expect(session.user.display_name).toBe('成员');
    expect(session.token).toMatch(/^local_/);
    const stored = await db.users.toArray();
    expect(stored.some((user) => user.email === 'member@trip.local')).toBe(true);
  });

  it('同邮箱不可重复注册', async () => {
    await signUp({ email: 'member@trip.local', password: 'password-123', display_name: '成员' });

    await expect(
      signUp({ email: 'member@trip.local', password: 'password-123', display_name: '另一个我' }),
    ).rejects.toThrow('该邮箱已被注册');
  });

  it('口令短于 8 位直接拒绝（与服务端注册校验一致）', async () => {
    await expect(
      signUp({ email: 'short@trip.local', password: 'short', display_name: '短口令' }),
    ).rejects.toThrow('密码至少 8 位');
  });
});

describe('远程注册契约', () => {
  it('POST /api/auth/register，且请求体不含角色字段', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ token: 'server-token', user: { id: 'u9', display_name: '远端用户' } }), {
        status: 201,
      }),
    );
    vi.stubGlobal('fetch', fetchImpl);

    const result = await authApi.register({
      email: 'remote@example.com',
      password: 'password-123',
      display_name: '远端用户',
    });

    expect(result.token).toBe('server-token');
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url.endsWith('/api/auth/register')).toBe(true);
    expect(init.method).toBe('POST');
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['display_name', 'email', 'password']);
    expect(body['platform_role']).toBeUndefined();

    vi.unstubAllGlobals();
  });
});
