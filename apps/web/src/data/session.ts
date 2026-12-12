/**
 * 会话管理（本地优先）。
 * ---------------------------------------------------------------
 * - 远程模式：调用 `/api/auth/login`，令牌存本地；
 * - 本地模式（后端未就绪）：任意非空邮箱 + 密码即可登录，
 *   其中 `admin@trip.local` 是**演示用超级管理员**（README 有说明）。
 *
 * 平台级角色（`super_admin`）与计划内角色（owner/admin/participant）
 * 是**两套独立概念**，不可互相推导。
 */

import { db, readSetting, writeSetting } from './db';
import { getDataMode, remoteSignIn, setCurrentUserId } from './repository';
import type { Session, User } from './types';
import { newId } from '../lib/format';

const SESSION_KEY = 'session:v1';

/** 演示用超级管理员邮箱。 */
export const DEMO_ADMIN_EMAIL = 'admin@trip.local';

/** 演示用普通用户邮箱（本地模式播种的计划拥有者）。 */
export const DEMO_USER_EMAIL = 'demo@trip.local';

/** 读取当前会话。 */
export async function loadSession(): Promise<Session | null> {
  const session = await readSetting<Session | null>(SESSION_KEY, null);
  if (session?.user) {
    setCurrentUserId(session.user.id);
    return session;
  }
  return null;
}

/** 保存会话。 */
export async function persistSession(session: Session | null): Promise<void> {
  if (!session) {
    await writeSetting(SESSION_KEY, null);
    setCurrentUserId('');
    return;
  }
  await writeSetting(SESSION_KEY, session);
  setCurrentUserId(session.user.id);
}

/**
 * 登录。
 *
 * @throws 当邮箱或密码为空时抛出（表单级校验）
 */
export async function signIn(email: string, password: string): Promise<Session> {
  const trimmedEmail = email.trim();
  if (!trimmedEmail) throw new Error('请输入邮箱');
  if (!password) throw new Error('请输入密码');

  if (getDataMode() === 'remote') {
    const result = await remoteSignIn(trimmedEmail, password);
    const session: Session = { token: result.token, user: result.user };
    await persistSession(session);
    return session;
  }

  // 本地模式：查找或创建本地用户。
  const existing = (await db.users.toArray()).find((user) => user.email === trimmedEmail);
  const user: User = existing
    ? { ...existing, last_login_at: new Date().toISOString() }
    : {
        id: newId('u'),
        email: trimmedEmail,
        display_name: trimmedEmail.split('@')[0] ?? trimmedEmail,
        platform_role: trimmedEmail === DEMO_ADMIN_EMAIL ? 'super_admin' : 'user',
        status: 'active',
        created_at: new Date().toISOString(),
      };
  await db.users.put(user);
  const session: Session = { token: `local_${user.id}`, user };
  await persistSession(session);
  return session;
}

/** 登出。 */
export async function signOut(): Promise<void> {
  await persistSession(null);
}
