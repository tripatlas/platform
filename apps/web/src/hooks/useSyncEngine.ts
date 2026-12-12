/**
 * 离线同步引擎。
 * ---------------------------------------------------------------
 * 【离线优先】写路径一律「本地先落 → 入队 → 后台推送」：
 * - 读：页面数据永远来自 Dexie（`src/data/repository.ts`），**不依赖网络**；
 * - 写：本地库先写成功即向用户呈现（乐观更新），同时把变更写入
 *   `db.syncQueue`，由本引擎在网络恢复后按 `client_mutation_id` 幂等推送。
 *
 * 【冲突处理 D-9】
 * 服务端返回 `conflict` 时**不覆盖本地数据**，把队列条目标记为待人工处理，
 * 由页面提示「行程已被他人更新」，而不是静默丢弃。
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { syncApi, type SyncMutation } from '../api/sync';
import { db } from '../data/db';
import { getDataMode } from '../data/repository';
import { newId } from '../lib/format';

/** 同步引擎状态。 */
export interface SyncEngineState {
  /** 队列中待处理的条数。 */
  pending: number;
  /** 是否正在推送。 */
  syncing: boolean;
  /** 最近一次成功同步时间（ISO）。 */
  lastSyncedAt: string | null;
  /** 是否有被服务端拒绝 / 冲突的条目。 */
  hasConflicts: boolean;
  /** 立即触发一次同步。 */
  syncNow: () => Promise<void>;
  /** 把一次变更写入队列。 */
  enqueue: (entity: string, op: SyncMutation['op'], payload: unknown) => Promise<void>;
  /** 丢弃队列中的全部待处理条目（用于「放弃离线修改」）。 */
  discardAll: () => Promise<void>;
}

/** 自动同步间隔（毫秒）。 */
const SYNC_INTERVAL_MS = 30_000;

/**
 * 离线队列同步 hook。
 *
 * @param planId 计划 id（用于 `pull` 的范围限定）
 */
export function useSyncEngine(planId: string | null): SyncEngineState {
  const [pending, setPending] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [hasConflicts, setHasConflicts] = useState(false);
  const syncingRef = useRef(false);
  const cursorRef = useRef<string | undefined>(undefined);

  /** 统计队列长度。 */
  const countPending = useCallback(async (): Promise<void> => {
    const count = await db.syncQueue.count();
    setPending(count);
  }, []);

  /** 执行一次同步。 */
  const syncNow = useCallback(async (): Promise<void> => {
    if (syncingRef.current) return;
    if (getDataMode() !== 'remote') {
      // 本地模式：没有后端可推，队列保留（切换到远程模式后再推送）。
      await countPending();
      return;
    }
    const queued = await db.syncQueue.orderBy('created_at').toArray();
    if (queued.length === 0) {
      await countPending();
      return;
    }
    syncingRef.current = true;
    setSyncing(true);
    try {
      const mutations: SyncMutation[] = queued.map((record) => ({
        client_mutation_id: record.client_mutation_id,
        entity: record.entity,
        op: record.op,
        payload: record.payload,
        ...(record.base_rev !== undefined ? { base_rev: record.base_rev } : {}),
      }));
      const result = await syncApi.push({ mutations });
      const rejected = new Set<string>();
      const conflicted = new Set<string>();
      for (const item of result.results) {
        if (item.status === 'rejected' || item.status === 'conflict') {
          rejected.add(item.client_mutation_id);
        }
        if (item.status === 'conflict') conflicted.add(item.client_mutation_id);
      }
      // 已应用 / 已存在（幂等）的条目出队；被拒绝与冲突的条目**保留**在队列里。
      for (const record of queued) {
        if (!rejected.has(record.client_mutation_id)) {
          await db.syncQueue.delete(record.client_mutation_id);
        }
      }
      setHasConflicts(conflicted.size > 0);
      if (result.server_cursor) cursorRef.current = result.server_cursor;
      setLastSyncedAt(new Date().toISOString());
    } catch {
      // 网络仍不可用：保持队列原样，等待下一轮。
    } finally {
      syncingRef.current = false;
      setSyncing(false);
      await countPending();
    }
  }, [countPending]);

  /** 写入队列。 */
  const enqueue = useCallback(
    async (entity: string, op: SyncMutation['op'], payload: unknown): Promise<void> => {
      const record = {
        client_mutation_id: newId('mut'),
        entity,
        op,
        payload,
        created_at: new Date().toISOString(),
        attempts: 0,
      };
      await db.syncQueue.put(record);
      await countPending();
    },
    [countPending],
  );

  /** 丢弃全部待处理条目。 */
  const discardAll = useCallback(async (): Promise<void> => {
    await db.syncQueue.clear();
    setHasConflicts(false);
    await countPending();
  }, [countPending]);

  useEffect(() => {
    void countPending();
  }, [countPending]);

  useEffect(() => {
    const timer = setInterval(() => {
      void syncNow();
    }, SYNC_INTERVAL_MS);
    const onOnline = (): void => {
      void syncNow();
    };
    window.addEventListener('online', onOnline);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', onOnline);
    };
  }, [syncNow]);

  return { pending, syncing, lastSyncedAt, hasConflicts, syncNow, enqueue, discardAll };
}
