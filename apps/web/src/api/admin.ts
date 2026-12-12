/**
 * 平台管理接口。
 * ---------------------------------------------------------------
 * 【红线 · 平台级超管】仅超级管理员可访问；普通用户一律 403
 * （服务端强制，前端隐藏入口只是体验优化）。
 *
 * 【禁止项 · 平台超管的默认禁止项】
 * - 平台列表接口**只读**，不提供任何写语义；
 * - 审计日志**只有 GET**（明确不存在删除路由）；
 * - 打开任意计划均为**只读**，不提供编辑行程 / 改账单 / 改成员 / 删链接；
 * - 授予 / 回收超管**必须填写理由**；最后一个超管不可被回收；不能自我提权。
 */

import { request } from './client';
import type { AdminPlanListItem, AdminUserListItem, AuditLog, PagedResponse } from '../data/types';

/** 平台计划列表项。 */
export interface AdminPlanDetail {
  id: string;
  title: string;
  owner_user_id: string;
  owner_display_name: string;
  created_at: string;
  member_count: number;
  itinerary_version_count: number;
  status: 'active' | 'archived' | 'banned_owner';
  /** 只读详情摘要（**不含**账单明细与成员联系方式）。 */
  summary?: Record<string, unknown>;
}

/** 平台查询公共参数（分页必填，`pageSize` ≤ 100）。 */
export interface AdminQuery {
  /** 页码（必填）。 */
  page?: number;
  /** 每页条数（必填，≤ 100）。 */
  page_size?: number;
  /** 关键词。 */
  q?: string;
  /** 排序字段（白名单）。 */
  sort?: string;
  /** 排序方向。 */
  order?: 'asc' | 'desc';
  /** 其余筛选条件。 */
  [key: string]: string | number | undefined;
}

/** 平台管理接口。 */
export const adminApi = {
  /** 全平台计划列表（只读）。 */
  listPlans: (query: AdminQuery) =>
    request<PagedResponse<AdminPlanListItem>>('/api/admin/plans', {
      query: query as Record<string, string | number | undefined>,
    }),
  /** 全平台用户列表（邮箱脱敏）。 */
  listUsers: (query: AdminQuery) =>
    request<PagedResponse<AdminUserListItem>>('/api/admin/users', {
      query: query as Record<string, string | number | undefined>,
    }),
  /** 审计日志列表（**只增不改、不可删除**）。 */
  listAuditLogs: (query: AdminQuery) =>
    request<PagedResponse<AuditLog>>('/api/admin/audit-logs', {
      query: query as Record<string, string | number | undefined>,
    }),
  /** 封禁用户（**必须填写理由**；不能禁自己）。 */
  banUser: (userId: string, body: { reason: string; banned_until?: string }) =>
    request<{ id: string; status: string; banned_until?: string }>(
      `/api/admin/users/${encodeURIComponent(userId)}/ban`,
      { method: 'POST', body },
    ),
  /** 解除封禁。 */
  unbanUser: (userId: string) =>
    request<{ id: string; status: string }>(
      `/api/admin/users/${encodeURIComponent(userId)}/unban`,
      { method: 'POST' },
    ),
  /** 重置密码（下发一次性凭证，30 分钟 / 1 次；审计不含任何口令信息）。 */
  resetPassword: (userId: string) =>
    request<{ reset_sent: boolean; expires_in: number }>(
      `/api/admin/users/${encodeURIComponent(userId)}/password-reset`,
      { method: 'POST', body: {} },
    ),
  /** 授予超级管理员（**必须填写理由**；不能自我提权）。 */
  grantSuperadmin: (userId: string, body: { reason: string }) =>
    request<{ id: string; platform_role: string }>(
      `/api/admin/users/${encodeURIComponent(userId)}/grant-superadmin`,
      { method: 'POST', body },
    ),
  /** 回收超级管理员（**必须填写理由**；最后一个超管不可被回收）。 */
  revokeSuperadmin: (userId: string, body: { reason: string }) =>
    request<{ id: string; platform_role: string }>(
      `/api/admin/users/${encodeURIComponent(userId)}/revoke-superadmin`,
      { method: 'POST', body },
    ),
  /** 任意计划只读详情。 */
  planDetail: (planId: string) =>
    request<AdminPlanDetail>(`/api/admin/plans/${encodeURIComponent(planId)}`),
  /** 新增治理标记（**不改原数据**）。 */
  flagPlan: (planId: string, body: { flag: string; reason: string }) =>
    request<{ plan_id: string; flag: string }>(
      `/api/admin/plans/${encodeURIComponent(planId)}/flags`,
      { method: 'POST', body },
    ),
};
