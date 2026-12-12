/**
 * 账单接口 + 票据接口。
 * ---------------------------------------------------------------
 * 【角色裁剪】账单列表 / 汇总 / 结算的响应由**服务端**按角色裁剪
 * （participant 只能拿到自己付款的账单 / 自己的余额 / `group=day` 汇总）。
 * 前端**不实现**裁剪逻辑，只负责按能力矩阵隐藏入口。
 */

import { request, uploadMultipart } from './client';
import type { Expense } from '../data/types';

/** 账单查询参数。 */
export interface ExpenseQuery {
  /** 起始日期（含）。 */
  from?: string;
  /** 结束日期（含）。 */
  to?: string;
  /** 阶段 id。 */
  phase?: string;
  /** 费用类别。 */
  category?: string;
  /** 支付方式。 */
  method?: string;
  /** 成员 id。 */
  member?: string;
  /** 页码。 */
  page?: number;
}

/** 汇总分组维度。 */
export type ExpenseSummaryGroup = 'day' | 'phase' | 'category' | 'method';

/** 票据。 */
export interface Receipt {
  /** 票据 id。 */
  id: string;
  /** 所属账单 id。 */
  expense_id: string;
  /** 票据访问路径（**绝不进入分享页**）。 */
  url?: string;
  /** 上传时间。 */
  created_at?: string;
}

/** 结算结果。 */
export interface SettlementResponse {
  balances: Array<{ member_id: string; due: number; paid: number; net: number }>;
  transfers: Array<{ from: string; to: string; amount: number }>;
  /** 团队总额（participant 的响应中**不存在**该字段）。 */
  team_total?: number;
}

/** 个人账务视图。 */
export interface MyExpenseResponse {
  balances: SettlementResponse['balances'];
  my_expenses: Expense[];
  to_pay: number;
  to_receive: number;
}

/** 账单接口 + 票据接口。 */
export const expenseApi = {
  /** 列出账单（服务端按角色裁剪）。 */
  list: (planId: string, query: ExpenseQuery = {}) =>
    request<Expense[]>(`/api/plans/${encodeURIComponent(planId)}/expenses`, {
      query: query as Record<string, string | number | undefined>,
    }),
  /** 新增账单（幂等键）。 */
  create: (planId: string, body: Partial<Expense> & { client_mutation_id?: string }) =>
    request<Expense>(`/api/plans/${encodeURIComponent(planId)}/expenses`, {
      method: 'POST',
      body,
    }),
  /** 更新账单（participant 只能改自己付款的）。 */
  update: (planId: string, expenseId: string, body: Partial<Expense>) =>
    request<Expense>(
      `/api/plans/${encodeURIComponent(planId)}/expenses/${encodeURIComponent(expenseId)}`,
      { method: 'PATCH', body },
    ),
  /** 软删除账单（10 秒内可撤销）。 */
  remove: (planId: string, expenseId: string) =>
    request<void>(
      `/api/plans/${encodeURIComponent(planId)}/expenses/${encodeURIComponent(expenseId)}`,
      { method: 'DELETE' },
    ),
  /** 恢复账单。 */
  restore: (planId: string, expenseId: string) =>
    request<Expense>(
      `/api/plans/${encodeURIComponent(planId)}/expenses/${encodeURIComponent(expenseId)}/restore`,
      { method: 'POST' },
    ),
  /** 汇总（participant 只能 `group=day` 且仅自己的）。 */
  summary: (planId: string, group: ExpenseSummaryGroup) =>
    request<{ groups: unknown[] }>(
      `/api/plans/${encodeURIComponent(planId)}/expenses/summary`,
      { query: { group } },
    ),
  /** 结算清单（participant 只能拿到自己的 balance）。 */
  settlement: (planId: string) =>
    request<SettlementResponse>(`/api/plans/${encodeURIComponent(planId)}/settlement`),
  /** 我的账务视图。 */
  mine: (planId: string) =>
    request<MyExpenseResponse>(`/api/plans/${encodeURIComponent(planId)}/expenses/mine`),
  /** 上传票据（multipart，≤5MB，≤3 张/笔）。 */
  uploadReceipt: (planId: string, expenseId: string, files: File[]) => {
    const form = new FormData();
    form.append('expense_id', expenseId);
    for (const file of files) form.append('files', file);
    return uploadMultipart<Receipt[]>(
      `/api/plans/${encodeURIComponent(planId)}/receipts`,
      form,
    );
  },
  /** 读取票据二进制流（**需登录**；分享永不返回票据 URL）。 */
  receiptUrl: (receiptId: string) => `/api/receipts/${encodeURIComponent(receiptId)}`,
};
