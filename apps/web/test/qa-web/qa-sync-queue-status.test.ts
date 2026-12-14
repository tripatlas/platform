/**
 * QA 复核 · 同步队列出队策略回归（P1 修复）。
 * ---------------------------------------------------------------
 * 【为什么需要这条】旧实现把 `failed` 当作 `rejected` 一并 delete，等于**丢数据**。
 * 修复后出队是**白名单**：只有 `applied` / `already_applied` 出队；`conflict`
 * 保留并置 `hasConflicts`；`failed` / `unsupported` 保留且 `attempts+1`；
 * 服务端未返回该条也保留且 `attempts+1`；`attempts >= MAX(5)` 不再进入请求。
 *
 * 【本用例不 mock useSyncEngine 本身】—— 真渲染 hook、真写 Dexie(fake-indexeddb)、
 * mock 的只是 `syncApi.push` 的**返回值**与 `probeApi` 的探测结果。
 * 断言的是 `db.syncQueue` 里条目的**真实存留与 attempts**，不是「函数被调用」。
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

// 后端探测恒为 true → initDataLayer() 把模式置为 'remote'，syncNow 才会真推送。
vi.mock('../../src/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api/client')>();
  return { ...actual, probeApi: vi.fn(async () => true) };
});

// 只替换 push/pull 的返回，不碰引擎逻辑。
vi.mock('../../src/api/sync', () => ({
  syncApi: { push: vi.fn(), pull: vi.fn() },
}));

import { db, type SyncQueueRecord } from '../../src/data/db';
import { initDataLayer } from '../../src/data/repository';
import { useSyncEngine } from '../../src/hooks/useSyncEngine';
import { syncApi, type PushResult } from '../../src/api/sync';

const pushMock = vi.mocked(syncApi.push);

/** 造一条队列记录（created_at 递增，保证 orderBy 稳定）。 */
function seed(id: string, attempts: number, seq: number): SyncQueueRecord {
  return {
    client_mutation_id: id,
    entity: 'plan',
    op: 'update',
    payload: { id },
    created_at: new Date(Date.UTC(2031, 4, 1, 0, 0, seq)).toISOString(),
    attempts,
  };
}

/** 铺满各种状态的队列：0 次 / 1 次 / 已到上限 5 次。 */
async function seedAll(): Promise<void> {
  await db.syncQueue.bulkPut([
    seed('mut-applied', 0, 1),
    seed('mut-already', 0, 2),
    seed('mut-conflict', 0, 3),
    seed('mut-failed', 1, 4),
    seed('mut-unsupported', 1, 5),
    seed('mut-missing', 0, 6),
    seed('mut-exhausted', 5, 7),
  ]);
}

/** 便捷构造单条 push 结果。 */
function item(
  value: Partial<PushResult['results'][number]> & { client_mutation_id: string },
): PushResult['results'][number] {
  return value as PushResult['results'][number];
}

beforeEach(async () => {
  const remote = await initDataLayer();
  expect(remote).toBe(true); // 前置：确已进入远程模式，否则 syncNow 直接短路
  await db.syncQueue.clear();
  pushMock.mockReset();
});

describe('QA · 同步队列出队白名单（P1 修复回归）', () => {
  it('applied/already 出队；conflict 保留且 hasConflicts；failed/unsupported/未返回均保留且 attempts+1', async () => {
    await seedAll();
    pushMock.mockResolvedValue({
      results: [
        item({ client_mutation_id: 'mut-applied', status: 'applied', rev: 2 }),
        item({ client_mutation_id: 'mut-already', status: 'already_applied', rev: 2 }),
        item({ client_mutation_id: 'mut-conflict', status: 'conflict', server_value: {} }),
        item({ client_mutation_id: 'mut-failed', status: 'failed', message: 'boom' }),
        item({ client_mutation_id: 'mut-unsupported', status: 'unsupported', message: 'nope' }),
        // mut-missing 故意不出现在结果里
      ],
      server_cursor: 'c1',
    });

    const { result } = renderHook(() => useSyncEngine('plan-1'));
    await act(async () => {
      await result.current.syncNow();
    });

    // ① 只有白名单两种状态出队
    expect(await db.syncQueue.get('mut-applied')).toBeUndefined();
    expect(await db.syncQueue.get('mut-already')).toBeUndefined();

    // ② conflict 保留（attempts 不变），并置 hasConflicts = true
    const conflict = await db.syncQueue.get('mut-conflict');
    expect(conflict).toBeDefined();
    expect(conflict?.attempts).toBe(0);
    expect(result.current.hasConflicts).toBe(true);

    // ③ failed / unsupported 保留且 attempts +1（不是被删）
    expect((await db.syncQueue.get('mut-failed'))?.attempts).toBe(2);
    expect((await db.syncQueue.get('mut-unsupported'))?.attempts).toBe(2);

    // ④ 服务端未返回的条目保留且 attempts +1
    expect((await db.syncQueue.get('mut-missing'))?.attempts).toBe(1);

    // ⑤ 队列剩 5 条（conflict/failed/unsupported/missing/exhausted），pending 已同步
    expect(await db.syncQueue.count()).toBe(5);
    expect(result.current.pending).toBe(5);
  });

  it('attempts 已达上限（5）的条目不进入推送请求，且仍保留在队列', async () => {
    await seedAll();
    pushMock.mockResolvedValue({ results: [], server_cursor: 'c1' });

    const { result } = renderHook(() => useSyncEngine('plan-1'));
    await act(async () => {
      await result.current.syncNow();
    });

    const sent = pushMock.mock.calls[0]![0].mutations.map((m) => m.client_mutation_id);
    // 达到上限的条目绝不出现在请求里
    expect(sent).not.toContain('mut-exhausted');
    // 其余未达上限的都进了请求
    expect(sent).toEqual(
      expect.arrayContaining([
        'mut-applied',
        'mut-already',
        'mut-conflict',
        'mut-failed',
        'mut-unsupported',
        'mut-missing',
      ]),
    );
    // 且它仍留在队列里，attempts 未被继续累加
    expect((await db.syncQueue.get('mut-exhausted'))?.attempts).toBe(5);
  });
});
