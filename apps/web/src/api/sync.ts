/**
 * 离线同步接口。
 * ---------------------------------------------------------------
 * 【离线优先】写路径一律「本地先落 → 入队 → 后台推送」。
 * - `push`：携带 `client_mutation_id` 幂等键，重复推送返回首次结果；
 * - `pull`：按 `since=<cursor>` 增量拉取，`cursor` 由服务端下发。
 */

import { request } from './client';

/** 同步队列条目（与 `src/data/db.ts` 的 `SyncQueueRecord` 同构）。 */
export interface SyncMutation {
  /** 客户端幂等键。 */
  client_mutation_id: string;
  /** 实体名（`plan` / `expense` / `itinerary` / `member` / `share_link`）。 */
  entity: string;
  /** 操作。 */
  op: 'create' | 'update' | 'delete';
  /** 变更载荷。 */
  payload: unknown;
  /** 基线版本号（乐观锁）。 */
  base_rev?: number;
}

/** 推送结果。 */
export interface PushResult {
  /** 逐条结果。 */
  results: Array<{
    client_mutation_id: string;
    // 与 `apps/server/src/modules/sync/service.ts` 的 SyncMutationResult 对齐：
    // 服务端只会返回这 5 种状态（无 duplicate / rejected），字段名是 message 不是 error。
    status: 'applied' | 'already_applied' | 'conflict' | 'failed' | 'unsupported';
    rev?: number;
    message?: string;
    server_value?: unknown;
  }>;
  /** 服务端游标（下次 pull 起点）。 */
  server_cursor: string;
}

/** 拉取结果。 */
export interface PullResult {
  /** 增量变更。 */
  changes: Array<{
    entity: string;
    entity_id: string;
    op: 'upsert' | 'delete';
    payload: unknown;
    rev?: number;
  }>;
  /** 服务端游标。 */
  server_cursor: string;
}

/** 同步接口。 */
export const syncApi = {
  /** 推送本地队列。 */
  push: (body: { mutations: SyncMutation[] }) =>
    request<PushResult>('/api/sync/push', { method: 'POST', body }),
  /** 增量拉取。 */
  pull: (query: { since?: string; plan_id?: string }) =>
    request<PullResult>('/api/sync/pull', {
      query: { since: query.since, plan_id: query.plan_id },
    }),
};
