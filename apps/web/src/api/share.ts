/**
 * 分享接口。
 * ---------------------------------------------------------------
 * 【红线】分享内容**只含行程域**：
 * - 公开分享的响应是 `PublicPlanDTO`，顶层字段集固定为
 *   `{plan_public, itinerary, budget_items, public_meta}`；
 * - 账单、结算、票据、成员联系方式**一律不出现**；
 * - 分享页**只读**，不提供分享按钮（避免二次分享）。
 */

import { request } from './client';
import type { PublicPlanDTO, ShareLinkCreated, ShareLinkMeta } from '../data/types';

/** 创建分享链接的入参。 */
export interface CreateShareLinkInput {
  /** 是否包含预算估算（标注「非实际支出」）。 */
  include_budget: boolean;
  /** 是否显示同行人名单（只含昵称）。 */
  show_members: boolean;
  /** 是否包含备注。 */
  include_notes: boolean;
  /** 过期时间（空 = 永久）。 */
  expires_at?: string;
  /** 访问密码（4–6 位数字）。 */
  password?: string;
  /** 访问次数上限。 */
  max_views?: number;
}

/** 分享接口。 */
export const shareApi = {
  /** 创建分享链接（令牌明文**仅在此处返回一次**）。 */
  create: (planId: string, body: CreateShareLinkInput) =>
    request<ShareLinkCreated>(`/api/plans/${encodeURIComponent(planId)}/share-links`, {
      method: 'POST',
      body,
    }),
  /** 列出分享链接（**无 token 明文**）。 */
  list: (planId: string) =>
    request<ShareLinkMeta[]>(`/api/plans/${encodeURIComponent(planId)}/share-links`),
  /** 撤销分享链接（立即 410）。 */
  revoke: (planId: string, linkId: string) =>
    request<void>(
      `/api/plans/${encodeURIComponent(planId)}/share-links/${encodeURIComponent(linkId)}`,
      { method: 'DELETE' },
    ),
  /** 公开分享数据（匿名；口令走 `x-share-password` 头）。 */
  publicPlan: (token: string) =>
    request<PublicPlanDTO>(`/api/public/plans/${encodeURIComponent(token)}`),
};
