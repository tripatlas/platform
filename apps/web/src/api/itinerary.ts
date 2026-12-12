/**
 * 行程版本接口。
 * ---------------------------------------------------------------
 * 导入落地：**只接受 `TripPayload`**，域 B（账单）字段会被服务端
 * zod `.strict()` 剥离 —— 导入**绝不触碰账单**。
 */

import { request } from './client';
import type { ItineraryVersion } from '../data/types';
import type { Phase, TripData } from '@tripatlas/shared/types';

/** 行程接口。 */
export const itineraryApi = {
  /** 列出全部版本并返回当前生效版本。 */
  detail: (planId: string) =>
    request<{ versions: ItineraryVersion[]; active: ItineraryVersion }>(
      `/api/plans/${encodeURIComponent(planId)}/itinerary`,
    ),
  /** 读取指定版本。 */
  version: (planId: string, versionId: string) =>
    request<ItineraryVersion>(
      `/api/plans/${encodeURIComponent(planId)}/itinerary/versions/${encodeURIComponent(versionId)}`,
    ),
  /** 新建版本（幂等键 `client_mutation_id`）。 */
  createVersion: (
    planId: string,
    body: {
      payload: { trip: TripData; phases?: Phase[] };
      source: string;
      import_level: string;
      import_report?: unknown;
      client_mutation_id: string;
    },
  ) =>
    request<ItineraryVersion>(`/api/plans/${encodeURIComponent(planId)}/itinerary/versions`, {
      method: 'POST',
      body,
    }),
  /** 切换生效版本。 */
  activateVersion: (planId: string, versionId: string) =>
    request<ItineraryVersion>(
      `/api/plans/${encodeURIComponent(planId)}/itinerary/versions/${encodeURIComponent(versionId)}/activate`,
      { method: 'POST' },
    ),
  /** 删除版本。 */
  removeVersion: (planId: string, versionId: string) =>
    request<void>(
      `/api/plans/${encodeURIComponent(planId)}/itinerary/versions/${encodeURIComponent(versionId)}`,
      { method: 'DELETE' },
    ),
  /** 保存阶段（`revision` 乐观锁）。 */
  savePhases: (planId: string, body: Phase[]) =>
    request<Phase[]>(`/api/plans/${encodeURIComponent(planId)}/phases`, {
      method: 'PUT',
      body,
    }),
};
