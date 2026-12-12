/**
 * 会话上下文。
 * ---------------------------------------------------------------
 * - 启动时先 `initDataLayer()`（探测后端 → 决定 local / remote 模式 → 本地模式播种 fixture），
 *   再恢复会话；
 * - 平台级角色（`super_admin`）与计划内角色（owner/admin/participant）
 *   是**两套独立概念**，不可互相推导。
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { getDataMode, initDataLayer, type DataMode } from '../data/repository';
import {
  loadSession,
  persistSession,
  signIn as doSignIn,
  signOut as doSignOut,
  signUp as doSignUp,
  type SignUpInput,
} from '../data/session';
import { applySession, setAuthToken } from '../api/client';
import type { Session } from '../data/types';

/** 会话上下文值。 */
export interface SessionContextValue {
  /** 当前会话（未登录为 null）。 */
  session: Session | null;
  /** 初始化中（探测后端 + 恢复会话）。 */
  loading: boolean;
  /** 数据层模式。 */
  mode: DataMode;
  /** 初始化失败时的错误信息（**非 null 表示数据层不可用**）。 */
  error: Error | null;
  /** 是否为平台级超级管理员。 */
  isSuperAdmin: boolean;
  /** 登录。 */
  signIn: (email: string, password: string) => Promise<void>;
  /** 注册（成功后自动登录）。 */
  signUp: (input: SignUpInput) => Promise<void>;
  /** 登出。 */
  signOut: () => Promise<void>;
  /** 重新初始化数据层（后端恢复后可用）。 */
  refresh: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

/** 会话 Provider。 */
export function SessionProvider({ children }: { children: ReactNode }): JSX.Element {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<DataMode>('local');
  const [error, setError] = useState<Error | null>(null);

  /**
   * 初始化数据层并恢复会话。
   *
   * 【健壮性】任何一步失败都**不能**让 App 永久卡在转圈 ——
   * 必须把错误暴露出来并给出重试入口。
   */
  const bootstrap = useCallback(async (): Promise<void> => {
    setError(null);
    try {
      await initDataLayer();
      setMode(getDataMode());
      const restored = await loadSession();
      if (restored) applySession(restored);
      setSession(restored);
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error(String(cause)));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await bootstrap();
      if (cancelled) return;
    })();
    return () => {
      cancelled = true;
    };
  }, [bootstrap]);

  /** 登录。 */
  const signIn = useCallback(async (email: string, password: string): Promise<void> => {
    const next = await doSignIn(email, password);
    applySession(next);
    setSession(next);
  }, []);

  /** 注册（成功后自动登录）。 */
  const signUp = useCallback(async (input: SignUpInput): Promise<void> => {
    const next = await doSignUp(input);
    applySession(next);
    setSession(next);
  }, []);

  /** 登出。 */
  const signOut = useCallback(async (): Promise<void> => {
    await doSignOut();
    setAuthToken(null);
    setSession(null);
  }, []);

  const value = useMemo<SessionContextValue>(
    () => ({
      session,
      loading,
      mode,
      error,
      isSuperAdmin: session?.user.platform_role === 'super_admin',
      signIn,
      signUp,
      signOut,
      refresh: bootstrap,
    }),
    [session, loading, mode, error, signIn, signUp, signOut, bootstrap],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

/**
 * 读取会话上下文。
 *
 * @throws 当在 `SessionProvider` 之外使用时抛出。
 */
export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession 必须在 <SessionProvider> 内部使用');
  return value;
}
