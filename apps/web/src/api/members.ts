/**
 * 成员接口。
 * ---------------------------------------------------------------
 * 【角色可见性】participant 拉取成员列表时，服务端只返回昵称与自己的角色。
 * 【计划内角色 ≠ 平台级角色】`Member.role` 只有 owner/admin/participant 三值，
 * **不含** `super_admin` —— 超管不是任何计划的成员。
 */

import { request } from './client';
import type { Member } from '../data/types';

/** 邀请结果。 */
export interface InvitationResult {
  /** 邀请链接。 */
  url: string;
  /** 邀请令牌。 */
  token: string;
  /** 过期时间。 */
  expires_at: string;
}

/** 成员接口。 */
export const memberApi = {
  /** 列出成员。 */
  list: (planId: string) => request<Member[]>(`/api/plans/${encodeURIComponent(planId)}/members`),
  /** 创建成员邀请。 */
  invite: (planId: string, body: { role: string; expires_in?: number; max_uses?: number }) =>
    request<InvitationResult>(`/api/plans/${encodeURIComponent(planId)}/members/invitations`, {
      method: 'POST',
      body,
    }),
  /** 接受邀请（匿名；受 `max_uses` 限制）。 */
  acceptInvitation: (token: string) =>
    request<Member>(`/api/invitations/${encodeURIComponent(token)}/accept`, { method: 'POST' }),
  /** 修改成员角色（owner 不可被移除、不可移除 owner）。 */
  updateRole: (planId: string, memberId: string, body: { role: string }) =>
    request<Member>(
      `/api/plans/${encodeURIComponent(planId)}/members/${encodeURIComponent(memberId)}`,
      { method: 'PATCH', body },
    ),
  /** 移除成员（服务端软删除，成员状态置为 exited；有未结清余额需 confirm 二次确认）。 */
  remove: (planId: string, memberId: string, confirm = false) =>
    request<void>(
      `/api/plans/${encodeURIComponent(planId)}/members/${encodeURIComponent(memberId)}${confirm ? '?confirm=true' : ''}`,
      { method: 'DELETE' },
    ),
};
