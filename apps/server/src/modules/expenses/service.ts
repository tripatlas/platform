/**
 * 记账域服务（E01–E08）。
 *
 * 【角色裁剪在服务端做，不是前端隐藏】（服务端接口清单 E01 / E06 / E07）：
 * - participant 请求账单列表时，SQL 层就加上「付款人是我 **或** 我是参与者」；
 * - participant 请求汇总时，只能 `group=day` 且仅自己的；
 * - participant 请求结算时，只能拿到自己的余额，且响应里**不存在** `team_total`。
 *
 * 【分摊口径】一律复用 `@tripatlas/shared` 的分摊引擎（余数确定性、Σ 份额 === 总额），
 * 服务端**不重新实现**一套分摊算法。
 */
import {
  splitByAmount,
  splitByRatio,
  splitEqual,
  splitExcludeAll,
  settle,
  SplitSumMismatchError,
  type Share,
} from '@tripatlas/shared';

import type { Database } from '../../db/driver/types.js';
import { AppError } from '../../lib/errors.js';
import { newId, nowIso } from '../../lib/ids.js';
import { hasCapability, type PlanRole } from '../../lib/capabilities.js';
import type { Logger } from '../../logger.js';
import type { MemberRepository, MemberRow } from '../members/repository.js';
import { ExpenseRepository, type ExpenseFilters, type ExpenseRow } from './repository.js';

/** 记账域服务依赖。 */
export interface ExpenseServiceDeps {
  /** 数据库句柄。 */
  db: Database;
  /** 账单仓储。 */
  expenses: ExpenseRepository;
  /** 成员仓储（分摊参与者与结算需要成员名单）。 */
  members: MemberRepository;
  /** 日志器。 */
  logger: Logger;
}

/** 账单视图。 */
export interface ExpenseView {
  id: string;
  plan_id: string;
  occurred_on: string;
  phase_id: string | null;
  phase_auto: boolean;
  category: string;
  payment_method: string;
  payer_id: string;
  amount: number;
  amount_cny: number;
  currency: string;
  fx_rate: number | null;
  unit_basis: string;
  unit_price: number | null;
  quantity: number | null;
  split_mode: string;
  participants: string[];
  shares: Record<string, number>;
  note: string | null;
  receipts: string[];
  related_expense_id: string | null;
  revision: number;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

/** 汇总分组。 */
export type SummaryGroup = 'day' | 'phase' | 'category' | 'method';

/** 汇总分组结果。 */
export interface SummaryGroupResult {
  key: string;
  label: string;
  total: number;
  count: number;
  per_capita: number;
  share_of_team: number;
}

/** 结算结果（participant 视角不含 `team_total`）。 */
export interface SettlementView {
  balances: { member_id: string; due: number; paid: number; net: number }[];
  transfers: { from: string; to: string; amount: number }[];
  team_total?: number;
  team_per_capita?: number;
  share_per_capita?: number;
  member_count: number;
}

/** 行 → 视图。 */
export function toExpenseView(row: ExpenseRow): ExpenseView {
  return {
    id: row.id,
    plan_id: row.plan_id,
    occurred_on: row.occurred_on,
    phase_id: row.phase_id,
    phase_auto: row.phase_auto === 1,
    category: row.category,
    payment_method: row.payment_method,
    payer_id: row.payer_id,
    amount: row.amount,
    amount_cny: row.amount_cny,
    currency: row.currency,
    fx_rate: row.fx_rate,
    unit_basis: row.unit_basis,
    unit_price: row.unit_price,
    quantity: row.quantity,
    split_mode: row.split_mode,
    participants: safeParseArray<string>(row.participants_json).filter((item) => typeof item === 'string'),
    shares: safeParseObject<Record<string, number>>(row.shares_json),
    note: row.note,
    receipts: safeParseArray<string>(row.receipts_json).filter((item) => typeof item === 'string'),
    related_expense_id: row.related_expense_id,
    revision: row.revision,
    deleted_at: row.deleted_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/**
 * 列出账单（E01，服务端按角色裁剪）。
 *
 * @param deps 依赖。
 * @param planId 计划 id。
 * @param role 当前角色。
 * @param memberId 当前成员 id。
 * @param filters 筛选条件。
 */
export async function listExpenses(
  deps: ExpenseServiceDeps,
  planId: string,
  role: PlanRole,
  memberId: string,
  filters: ExpenseFilters,
): Promise<ExpenseView[]> {
  const restrictTo =
    role === 'participant'
      ? { payerId: memberId, participantIds: [memberId] }
      : undefined;
  const rows = await deps.expenses.listByPlan(planId, filters, restrictTo);
  return rows.map(toExpenseView);
}

/** 新建账单的入参。 */
export interface CreateExpenseInput {
  occurred_on: string;
  phase_id?: string | null;
  phase_auto?: boolean;
  category: string;
  payment_method: string;
  payer_id: string;
  amount: number;
  currency?: string;
  fx_rate?: number | null;
  unit_basis: string;
  unit_price?: number | null;
  quantity?: number | null;
  split_mode: string;
  participants?: string[];
  shares?: Record<string, number>;
  ratios?: Record<string, number>;
  note?: string | null;
  related_expense_id?: string | null;
  client_mutation_id?: string;
}

/**
 * 新增账单（E02）。
 *
 * @param deps 依赖。
 * @param planId 计划 id。
 * @param memberId 当前成员 id。
 * @param input 入参。
 */
export async function createExpense(
  deps: ExpenseServiceDeps,
  planId: string,
  memberId: string,
  input: CreateExpenseInput,
): Promise<ExpenseView> {
  if (!Number.isInteger(input.amount)) {
    throw AppError.validation({ fields: { amount: '金额必须是整数（单位：分）' } }, '金额必须是整数分');
  }
  const memberRows = await deps.members.listByPlan(planId);
  const order = memberRows.map((row) => row.member_id);
  const participants = (input.participants ?? []).filter((id) => order.includes(id));

  if (input.split_mode !== 'exclude_all' && participants.length === 0) {
    throw new AppError(400, 'SPLIT_NO_PARTICIPANTS', { fields: { participants: '至少需要一位参与者' } }, '至少需要一位参与者');
  }

  const shares = computeShares(input, participants, order, memberRows);
  const sum = Object.values(shares).reduce((acc, value) => acc + value, 0);
  if (input.split_mode !== 'exclude_all' && sum !== input.amount) {
    throw new AppError(
      400,
      'SPLIT_SUM_MISMATCH',
      { expected: input.amount, actual: sum },
      '份额总额与账单金额不符',
    );
  }

  const amountCny = input.fx_rate ? Math.round(input.amount * input.fx_rate) : input.amount;
  const id = newId('exp');
  const createdAt = nowIso();

  await deps.expenses.create({
    id,
    planId,
    occurredOn: input.occurred_on,
    phaseId: input.phase_id ?? null,
    phaseAuto: input.phase_auto ?? true,
    category: input.category,
    paymentMethod: input.payment_method,
    payerId: input.payer_id,
    amount: input.amount,
    amountCny,
    currency: input.currency ?? 'CNY',
    fxRate: input.fx_rate ?? null,
    unitBasis: input.unit_basis,
    unitPrice: input.unit_price ?? null,
    quantity: input.quantity ?? null,
    splitMode: input.split_mode,
    participants,
    shares,
    note: input.note ?? null,
    receipts: [],
    relatedExpenseId: input.related_expense_id ?? null,
    createdAt,
  });

  const row = await deps.expenses.findByPlanAndId(planId, id);
  if (!row) throw AppError.notFound('账单创建失败');
  return toExpenseView(row);
}

/**
 * 编辑账单（E03）—— participant 只能改**自己付款**的账单。
 *
 * @param deps 依赖。
 * @param planId 计划 id。
 * @param role 当前角色。
 * @param memberId 当前成员 id。
 * @param expenseId 账单 id。
 * @param patch 待更新字段。
 * @param revision 乐观锁版本。
 */
export async function updateExpense(
  deps: ExpenseServiceDeps,
  planId: string,
  role: PlanRole,
  memberId: string,
  expenseId: string,
  patch: Record<string, unknown>,
  revision: number | null,
): Promise<ExpenseView> {
  if (!hasCapability(role, 'expense:update')) {
    throw AppError.forbidden({ capability: 'expense:update', actual_role: role }, '当前角色不可编辑账单');
  }
  const row = await deps.expenses.findByPlanAndId(planId, expenseId);
  if (!row || row.deleted_at) throw AppError.notFound('账单不存在');
  if (role === 'participant' && row.payer_id !== memberId) {
    throw AppError.forbidden(
      { capability: 'expense:update', reason: 'not_own_expense' },
      '只能编辑自己付款的账单',
    );
  }

  const changed = await deps.expenses.update(planId, expenseId, patch, revision);
  if (!changed) {
    const latest = await deps.expenses.findByPlanAndId(planId, expenseId);
    throw AppError.conflict(
      { reason: 'revision_mismatch', expected_revision: revision, server_revision: latest?.revision ?? null },
      '账单已被他人修改，请合并后再提交',
    );
  }
  const updated = await deps.expenses.findByPlanAndId(planId, expenseId);
  if (!updated) throw AppError.notFound('账单不存在');
  return toExpenseView(updated);
}

/**
 * 删除账单（E04，软删除）。
 *
 * @param deps 依赖。
 * @param planId 计划 id。
 * @param role 当前角色。
 * @param memberId 当前成员 id。
 * @param expenseId 账单 id。
 */
export async function deleteExpense(
  deps: ExpenseServiceDeps,
  planId: string,
  role: PlanRole,
  memberId: string,
  expenseId: string,
): Promise<void> {
  if (!hasCapability(role, 'expense:delete')) {
    throw AppError.forbidden({ capability: 'expense:delete', actual_role: role }, '当前角色不可删除账单');
  }
  const row = await deps.expenses.findByPlanAndId(planId, expenseId);
  if (!row) return; // 幂等
  if (role === 'participant' && row.payer_id !== memberId) {
    throw AppError.forbidden({ capability: 'expense:delete', reason: 'not_own_expense' }, '只能删除自己付款的账单');
  }
  await deps.expenses.softDelete(planId, expenseId);
}

/**
 * 恢复账单（E05）。
 *
 * @param deps 依赖。
 * @param planId 计划 id。
 * @param role 当前角色。
 * @param memberId 当前成员 id。
 * @param expenseId 账单 id。
 */
export async function restoreExpense(
  deps: ExpenseServiceDeps,
  planId: string,
  role: PlanRole,
  memberId: string,
  expenseId: string,
): Promise<ExpenseView> {
  if (!hasCapability(role, 'expense:delete')) {
    throw AppError.forbidden({ capability: 'expense:delete', actual_role: role }, '当前角色不可恢复账单');
  }
  const row = await deps.expenses.findByPlanAndId(planId, expenseId);
  if (!row) throw AppError.notFound('账单不存在');
  if (role === 'participant' && row.payer_id !== memberId) {
    throw AppError.forbidden({ capability: 'expense:delete', reason: 'not_own_expense' }, '只能恢复自己付款的账单');
  }
  await deps.expenses.restore(planId, expenseId);
  const updated = await deps.expenses.findByPlanAndId(planId, expenseId);
  if (!updated) throw AppError.notFound('账单不存在');
  return toExpenseView(updated);
}

/**
 * 汇总（E06）—— participant 只能 `group=day` 且仅自己的。
 *
 * @param deps 依赖。
 * @param planId 计划 id。
 * @param role 当前角色。
 * @param memberId 当前成员 id。
 * @param group 汇总维度。
 */
export async function summarize(
  deps: ExpenseServiceDeps,
  planId: string,
  role: PlanRole,
  memberId: string,
  group: SummaryGroup,
): Promise<{ groups: SummaryGroupResult[]; team_total: number; member_count: number }> {
  if (role === 'participant') {
    if (!hasCapability(role, 'expense:team_summary')) {
      throw AppError.forbidden(
        { capability: 'expense:team_summary', actual_role: role, reason: 'participant_day_only' },
        '参与者只能查看按天的个人汇总',
      );
    }
  }

  const memberRows = await deps.members.listByPlan(planId);
  const memberCount = memberRows.length;
  const all = await deps.expenses.listAllByPlan(planId);
  const visible =
    role === 'participant'
      ? all.filter((row) => row.payer_id === memberId || safeParseArray<string>(row.participants_json).includes(memberId))
      : all;

  const teamTotal = visible
    .filter((row) => row.split_mode !== 'exclude_all')
    .reduce((acc, row) => acc + row.amount_cny, 0);

  const buckets = new Map<string, { total: number; count: number; label: string }>();
  for (const row of visible) {
    const { key, label } = groupKey(row, group);
    const bucket = buckets.get(key) ?? { total: 0, count: 0, label };
    bucket.total += row.amount_cny;
    bucket.count += 1;
    buckets.set(key, bucket);
  }

  const groups: SummaryGroupResult[] = [...buckets.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, bucket]) => ({
      key,
      label: bucket.label,
      total: bucket.total,
      count: bucket.count,
      per_capita: memberCount > 0 ? Math.round(bucket.total / memberCount) : 0,
      share_of_team: teamTotal > 0 ? Math.round((bucket.total / teamTotal) * 10000) / 100 : 0,
    }));

  return { groups, team_total: teamTotal, member_count: memberCount };
}

/**
 * 结算（E07）—— participant 只拿自己的余额，且响应里**不存在** `team_total`。
 *
 * @param deps 依赖。
 * @param planId 计划 id。
 * @param role 当前角色。
 * @param memberId 当前成员 id。
 */
export async function getSettlement(
  deps: ExpenseServiceDeps,
  planId: string,
  role: PlanRole,
  memberId: string,
): Promise<SettlementView> {
  if (!hasCapability(role, 'settlement:view') && !hasCapability(role, 'settlement:self')) {
    throw AppError.forbidden({ capability: 'settlement:view', actual_role: role }, '当前角色不可查看结算');
  }
  const memberRows = await deps.members.listByPlan(planId);
  const all = await deps.expenses.listAllByPlan(planId);
  const { shares, payers, teamTotal } = aggregate(all, memberRows);

  const result = settle(shares, payers);
  const memberIds = Object.keys(result.net);
  const balances = memberIds
    .map((id) => ({ member_id: id, due: result.due[id] ?? 0, paid: result.paid[id] ?? 0, net: result.net[id] ?? 0 }))
    .sort((a, b) => a.member_id.localeCompare(b.member_id));

  const view: SettlementView = {
    balances: role === 'participant' ? balances.filter((item) => item.member_id === memberId) : balances,
    transfers: role === 'participant' ? [] : result.transfers,
    member_count: memberRows.length,
  };

  if (role !== 'participant') {
    view.team_total = teamTotal;
    view.team_per_capita = memberRows.length > 0 ? Math.round(teamTotal / memberRows.length) : 0;
    view.share_per_capita =
      memberRows.length > 0
        ? Math.round(Object.values(result.due).reduce((a, b) => a + b, 0) / memberRows.length)
        : 0;
  }
  return view;
}

/**
 * 我的账目（E08）。
 *
 * @param deps 依赖。
 * @param planId 计划 id。
 * @param memberId 当前成员 id。
 */
export async function getMine(
  deps: ExpenseServiceDeps,
  planId: string,
  memberId: string,
): Promise<{
  balances: { member_id: string; due: number; paid: number; net: number };
  my_expenses: ExpenseView[];
  to_pay: number;
  to_receive: number;
}> {
  const memberRows = await deps.members.listByPlan(planId);
  const all = await deps.expenses.listAllByPlan(planId);
  const { shares, payers } = aggregate(all, memberRows);
  const result = settle(shares, payers);

  const myExpenses = all
    .filter((row) => row.payer_id === memberId)
    .map(toExpenseView);

  const due = result.due[memberId] ?? 0;
  const paid = result.paid[memberId] ?? 0;
  const net = result.net[memberId] ?? 0;

  return {
    balances: { member_id: memberId, due, paid, net },
    my_expenses: myExpenses,
    to_pay: net < 0 ? -net : 0,
    to_receive: net > 0 ? net : 0,
  };
}

/** 单成员结算余额摘要（移除成员前的未结清校验用）。 */
export interface MemberBalance {
  /** 成员 id。 */
  member_id: string;
  /** 应承担份额合计（分）。 */
  due: number;
  /** 已付款合计（分）。 */
  paid: number;
  /** 净额（分）：应收为正 / 应付为负。 */
  net: number;
  /** 应付金额（分）。 */
  to_pay: number;
  /** 应收金额（分）。 */
  to_receive: number;
}

/**
 * 复算单个成员的当前余额（复用本文件 `aggregate` 与共享包 `settle`，不另写算法）。
 *
 * @param deps 依赖（只需要账单与成员仓储）。
 * @param planId 计划 id。
 * @param memberId 目标成员 id。
 * @returns 余额摘要（`net` 应收为正 / 应付为负）。
 */
export async function getMemberBalance(
  deps: Pick<ExpenseServiceDeps, 'expenses' | 'members'>,
  planId: string,
  memberId: string,
): Promise<MemberBalance> {
  const memberRows = await deps.members.listByPlan(planId);
  const all = await deps.expenses.listAllByPlan(planId);
  const { shares, payers } = aggregate(all, memberRows);
  const result = settle(shares, payers);
  const due = result.due[memberId] ?? 0;
  const paid = result.paid[memberId] ?? 0;
  const net = result.net[memberId] ?? 0;
  return {
    member_id: memberId,
    due,
    paid,
    net,
    to_pay: net < 0 ? -net : 0,
    to_receive: net > 0 ? net : 0,
  };
}

/* ── 内部工具 ───────────────────────────────────────────────────────────── */

/**
 * 计算份额（复用共享包引擎）。
 *
 * 【错误码映射】共享包的分摊引擎在 `by_amount` 的「指定额之和 ≠ 总额」时
 * 抛 `SplitSumMismatchError`（领域错误，带 `expected` / `actual`）。
 * 那是**用户的输入矛盾**，不是服务端故障 —— 必须映射成 400 `SPLIT_SUM_MISMATCH`
 * （服务端错误码与 HTTP 映射），否则会变成 500，把「账单金额和分摊明细对不上」伪装成系统崩了。
 */
function computeShares(
  input: CreateExpenseInput,
  participants: string[],
  order: string[],
  memberRows: MemberRow[],
): Record<string, number> {
  const memberOrder = order.length > 0 ? order : memberRows.map((row) => row.member_id);
  try {
    switch (input.split_mode) {
      case 'equal': {
        const shares = splitEqual(input.amount, participants, memberOrder);
        return toShareRecord(shares);
      }
      case 'by_amount': {
        const amounts = input.shares ?? {};
        return toShareRecord(splitByAmount(input.amount, amounts, memberOrder));
      }
      case 'by_ratio': {
        const ratios = input.ratios ?? input.shares ?? {};
        return toShareRecord(splitByRatio(input.amount, ratios, memberOrder));
      }
      case 'exclude_all': {
        // 不分摊：全员 0 份额（该笔为个人私有支出）
        const allMembers = memberRows.map((row) => row.member_id);
        return toShareRecord(splitExcludeAll(input.amount, allMembers, allMembers, memberOrder));
      }
      default:
        throw AppError.validation({ fields: { split_mode: '不支持的分摊方式' } }, '不支持的分摊方式');
    }
  } catch (error) {
    if (error instanceof SplitSumMismatchError) {
      throw new AppError(
        400,
        'SPLIT_SUM_MISMATCH',
        { expected: error.expected, actual: error.actual },
        '份额总额与账单金额不符',
      );
    }
    throw error;
  }
}

/** 份额数组 → 记录。 */
function toShareRecord(shares: readonly Share[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const share of shares) out[share.member_id] = share.amount;
  return out;
}

/** 汇总分组键。 */
function groupKey(row: ExpenseRow, group: SummaryGroup): { key: string; label: string } {
  switch (group) {
    case 'day':
      return { key: row.occurred_on, label: row.occurred_on };
    case 'phase':
      return { key: row.phase_id ?? 'out_of_trip', label: row.phase_id ?? '行程外' };
    case 'category':
      return { key: row.category, label: row.category };
    case 'method':
      return { key: row.payment_method, label: row.payment_method };
    default:
      return { key: 'all', label: '全部' };
  }
}

/** 聚合份额与付款。 */
function aggregate(
  rows: ExpenseRow[],
  memberRows: MemberRow[],
): { shares: Share[]; payers: Record<string, number>; teamTotal: number } {
  const shares: Share[] = [];
  const payers: Record<string, number> = {};
  let teamTotal = 0;

  for (const row of rows) {
    const snapshot = safeParseObject<Record<string, number>>(row.shares_json);
    if (row.split_mode !== 'exclude_all') {
      for (const [memberId, amount] of Object.entries(snapshot)) {
        shares.push({ member_id: memberId, amount });
      }
      teamTotal += row.amount_cny;
    } else {
      // 个人私有支出：全员 0 份额快照（共享包的 settle 会据此把该人的「已付」清零）
      for (const member of memberRows) {
        shares.push({ member_id: member.member_id, amount: 0 });
      }
    }
    payers[row.payer_id] = (payers[row.payer_id] ?? 0) + row.amount_cny;
  }

  return { shares, payers, teamTotal };
}

/** 安全解析 JSON 数组。 */
function safeParseArray<T>(text: string | null | undefined): T[] {
  if (!text) return [];
  try {
    const parsed = JSON.parse(text) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

/** 安全解析 JSON 对象。 */
function safeParseObject<T>(text: string | null | undefined): T {
  if (!text) return {} as T;
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as T) : ({} as T);
  } catch {
    return {} as T;
  }
}
