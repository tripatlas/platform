/**
 * 计划接口。
 * ---------------------------------------------------------------
 * 路径 / 方法 / 入参 / 出参严格对齐服务端接口清单。
 */

import { request } from './client';
import type { Plan, PlanForm, PlanSummary } from '../data/types';

/** 计划接口。 */
export const planApi = {
  /** 列出「我参与的」计划。 */
  list: (sort: 'created_at' | 'start_date' = 'created_at') =>
    request<PlanSummary[]>('/api/plans', { query: { sort } }),
  /** 创建计划。 */
  create: (body: PlanForm) => request<Plan>('/api/plans', { method: 'POST', body }),
  /** 读取计划详情。 */
  detail: (planId: string) => request<Plan>(`/api/plans/${encodeURIComponent(planId)}`),
  /** 更新计划（`revision` 乐观锁由服务端强制）。 */
  update: (planId: string, body: Partial<PlanForm>) =>
    request<Plan>(`/api/plans/${encodeURIComponent(planId)}`, { method: 'PATCH', body }),
  /** 软删除计划（10 秒内可撤销）。 */
  remove: (planId: string) =>
    request<void>(`/api/plans/${encodeURIComponent(planId)}`, { method: 'DELETE' }),
  /** 恢复（还原）计划。 */
  restore: (planId: string) =>
    request<Plan>(`/api/plans/${encodeURIComponent(planId)}/restore`, { method: 'POST' }),
  /** 转移所有权（仅 owner，需要「转移所有权」能力）。 */
  transferOwnership: (planId: string, body: { to_member_id: string }) =>
    request<Plan>(`/api/plans/${encodeURIComponent(planId)}/transfer-ownership`, {
      method: 'POST',
      body,
    }),
};
