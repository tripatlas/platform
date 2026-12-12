/**
 * 轻量异步数据 hook。
 * ---------------------------------------------------------------
 * 【为什么不引 React Query】
 * 离线优先要求「页面数据一律先读 Dexie 本地库，服务端同步是可选路径」。
 * 本项目的数据读取入口已经统一收敛在 `src/data/repository.ts`（本地优先），
 * 因此这里只需要一个「读本地 → 标记加载态 → 失败可重试」的最小实现，
 * 无需再叠加一层缓存库。
 */

import { useCallback, useEffect, useRef, useState } from 'react';

/** 异步数据状态。 */
export interface AsyncDataState<T> {
  /** 数据（未就绪时为 null）。 */
  data: T | null;
  /** 加载中。 */
  loading: boolean;
  /** 错误。 */
  error: Error | null;
  /** 重新加载。 */
  reload: () => void;
}

/**
 * 执行一次异步加载，并在依赖变化时重跑。
 *
 * @param loader 加载函数
 * @param deps 依赖数组
 * @param enabled 是否启用（false 时不加载）
 */
export function useAsyncData<T>(
  loader: () => Promise<T>,
  deps: readonly unknown[],
  enabled = true,
): AsyncDataState<T> {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<Error | null>(null);
  const [nonce, setNonce] = useState(0);
  const loaderRef = useRef(loader);
  loaderRef.current = loader;

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return undefined;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    void loaderRef
      .current()
      .then((result) => {
        if (!cancelled) setData(result);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause : new Error(String(cause)));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce, enabled]);

  const reload = useCallback(() => setNonce((value) => value + 1), []);
  return { data, loading, error, reload };
}
