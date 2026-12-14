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
import type { PublicPlanDTO, ShareLinkCreated, ShareLinkMeta, ShareMode } from '../data/types';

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
  /** 快照语义：跟随最新 / 冻结当前版本。 */
  mode?: ShareMode;
  /** 分享页是否显示地图。 */
  show_map?: boolean;
}

/** 数据层的创建选项（比 wire 更宽松：字段可空、`expires_at` 允许留空串）。 */
export interface CreateShareLinkOptions {
  include_budget: boolean;
  show_members: boolean;
  include_notes: boolean;
  expires_at?: string;
  password?: string;
  max_views?: number;
  mode?: ShareMode;
  show_map?: boolean;
}

/**
 * 创建选项 → 服务端请求体。
 *
 * 【为什么单独抽一个纯函数】服务端 schema 是 `.strict()`：多一个键直接 400。
 * 这里做**显式白名单映射**，既保证「不认识的字段不会被顺手发上去」，
 * 也让「对话框选的模式 / 地图开关确实变成了请求体字段」可以被单测钉死。
 *
 * @param options 数据层选项。
 * @returns 服务端请求体（空字段不出现）。
 */
export function toCreateShareLinkBody(options: CreateShareLinkOptions): CreateShareLinkInput {
  const body: CreateShareLinkInput = {
    include_budget: options.include_budget,
    show_members: options.show_members,
    include_notes: options.include_notes,
  };
  if (options.expires_at) body.expires_at = options.expires_at;
  if (options.password) body.password = options.password;
  if (options.max_views !== undefined) body.max_views = options.max_views;
  // 快照语义：缺省不发送 = 服务端按 `latest`（跟随最新）处理。
  if (options.mode) body.mode = options.mode;
  if (options.show_map !== undefined) body.show_map = options.show_map;
  return body;
}

/** 分享接口。 */
export const shareApi = {
  /** 创建分享链接。 */
  create: (planId: string, body: CreateShareLinkInput) =>
    request<ShareLinkCreated>(`/api/plans/${encodeURIComponent(planId)}/share-links`, {
      method: 'POST',
      body,
    }),
  /** 列出分享链接（仅 `share:manage` 成员可读；令牌可再次复制）。 */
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
