/**
 * 数据仓储层（本地优先）。
 * ---------------------------------------------------------------
 * 【离线优先 · 硬要求】
 * > 所有页面数据来自 Dexie（React Query 的 `queryFn` 先读 Dexie、后台再拉服务端并回写）。
 * > **不允许**页面直接依赖网络响应渲染。
 *
 * 因此本层统一为「先本地、后服务端」：
 * - `mode === 'local'`  ：纯本地（后端未就绪时的默认降级形态）；
 * - `mode === 'remote'` ：本地读取 + 后台写回；后端不可用时自动降级为本地并提示。
 *
 * 所有**口径计算**（分摊、结算、人均、预算汇总、阶段推导）一律调用
 * `@tripatlas/shared`，本文件**不做任何业务计算**。
 */

import { derivePhasesForTrip } from '@tripatlas/shared/parser';
import { attachPhaseBudgets } from '@tripatlas/shared/phase';
import { summarizeBudget } from '@tripatlas/shared/budget';
import {
  personalStats,
  settle,
  splitEqual,
  splitByAmount,
  splitByRatio,
  splitExcludeAll,
  type Share,
} from '@tripatlas/shared/split';
import { attributeExpensePhase, type PhaseAttribution } from '@tripatlas/shared/phase';
import type {
  Expense,
  Member,
  Phase,
  SplitMode,
  TripData,
} from '@tripatlas/shared/types';
import { db } from './db';
import { ApiError, authApi, probeApi, setAuthToken } from '../api/client';
import { adminApi } from '../api/admin';
import { expenseApi } from '../api/expenses';
import { itineraryApi } from '../api/itinerary';
import { memberApi } from '../api/members';
import { planApi } from '../api/plans';
import { shareApi, toCreateShareLinkBody } from '../api/share';
import type {
  AdminPlanListItem,
  AdminUserListItem,
  AuditLog,
  ItineraryVersion,
  PagedResponse,
  Plan,
  PlanForm,
  PlanSummary,
  PublicPlanDTO,
  ShareLinkCreated,
  ShareLinkMeta,
  ShareMode,
  User,
} from './types';
import { newId } from '../lib/format';
import { buildPublicPlanDto } from './publicDto';
import type { AdminQuery } from '../api/admin';

/** 数据层模式。 */
export type DataMode = 'local' | 'remote';

let currentMode: DataMode = 'local';
let remoteAvailable = false;

/** 当前模式。 */
export function getDataMode(): DataMode {
  return currentMode;
}

/** 后端是否可用。 */
export function isRemoteAvailable(): boolean {
  return remoteAvailable;
}

/**
 * 初始化数据层：探测后端 → 决定模式。
 *
 * 【不做任何预置】本地库从**空**开始：没有演示计划、没有演示账号。
 * 首次使用需要自己新建计划（空状态页有入口），这样用户看到的数据
 * 全部是他自己录入的，不存在「分不清哪些是演示数据」的问题。
 *
 * @returns 是否连上了后端
 */
export async function initDataLayer(): Promise<boolean> {
  remoteAvailable = await probeApi();
  currentMode = remoteAvailable ? 'remote' : 'local';
  return remoteAvailable;
}

/* ── 计划 ─────────────────────────────────────────────────── */

/** 列出计划（最新 → 最老）。 */
export async function listPlans(sort: 'created_at' | 'start_date' = 'created_at'): Promise<PlanSummary[]> {
  const all = await db.plans.toArray();
  const alive = all.filter((plan) => !plan.deleted_at);
  // 只返回「我参与的」计划（计划列表接口的口径：仅自己参与的）。
  // 平台级超管**不是**任何计划的成员，因此不会出现在这里。
  const myMemberPlanIds = new Set(
    (await db.members.toArray())
      .filter(
        (member) =>
          member.user_id === CURRENT_USER_ID && member.status === 'active',
      )
      .map((member) => member.plan_id),
  );
  const scoped = CURRENT_USER_ID
    ? alive.filter(
        (plan) => plan.owner_user_id === CURRENT_USER_ID || myMemberPlanIds.has(plan.id),
      )
    : alive;
  const sorted = [...scoped].sort((a, b) => {
    if (sort === 'start_date') {
      const left = a.date_from ?? '';
      const right = b.date_from ?? '';
      if (left !== right) return right.localeCompare(left);
    }
    return b.created_at.localeCompare(a.created_at);
  });
  const summaries = await Promise.all(sorted.map((plan) => buildPlanSummary(plan)));
  return summaries;
}

/**
 * 求当前用户在某计划内的角色。
 *
 * 优先取成员记录；没有成员记录但自己是拥有者时按 `owner` 处理。
 *
 * @param plan 计划
 * @param members 该计划的成员
 */
function resolveMyRole(plan: Plan, members: readonly Member[]): PlanSummary['my_role'] {
  const mine = members.find(
    (member) => member.user_id === CURRENT_USER_ID && member.status === 'active',
  );
  if (mine) return mine.role;
  if (plan.owner_user_id === CURRENT_USER_ID) return 'owner';
  return 'participant';
}


/** 构造计划列表项。 */
async function buildPlanSummary(plan: Plan): Promise<PlanSummary> {
  const [members, versions, expenses] = await Promise.all([
    db.members.where('plan_id').equals(plan.id).toArray(),
    db.itineraryVersions.where('plan_id').equals(plan.id).toArray(),
    db.expenses.where('plan_id').equals(plan.id).toArray(),
  ]);
  const active = pickActiveVersion(versions);
  const budgetEstimate = active
    ? summarizeBudget(active.data.budget_items, safeTravelers(active.data.meta.travelers)).avg
    : 0;
  const expenseTotal = expenses
    .filter((expense) => !isDeletedExpense(expense))
    .reduce((sum, expense) => sum + expense.amount, 0);
  return {
    id: plan.id,
    title: plan.title,
    origin: plan.origin,
    destinations: plan.destinations,
    date_from: plan.date_from,
    date_to: plan.date_to,
    travelers: plan.travelers,
    budget_min: plan.budget_min,
    budget_max: plan.budget_max,
    created_at: plan.created_at,
    updated_at: plan.updated_at,
    deleted_at: plan.deleted_at,
    my_role: resolveMyRole(plan, members),
    member_count: members.filter((member) => member.status === 'active').length,
    itinerary_version_count: versions.length,
    latest_version_no: active?.version_no ?? 0,
    expense_total_cents: expenseTotal,
    budget_estimate_yuan: budgetEstimate,
  };
}

/** 取最新版本。 */
function pickActiveVersion(versions: ItineraryVersion[]): ItineraryVersion | undefined {
  if (versions.length === 0) return undefined;
  return [...versions].sort((a, b) => b.version_no - a.version_no)[0];
}

/** 读取计划。 */
export async function getPlan(planId: string): Promise<Plan | undefined> {
  return db.plans.get(planId);
}

/** 创建计划。 */
export async function createPlan(form: PlanForm, ownerUserId: string): Promise<Plan> {
  const now = new Date().toISOString();

  /*
   * 远程模式必须**等服务端创建成功再落本地**：
   * 旧实现是 fire-and-forget，服务端 schema 不匹配（title≠name / 元≠分）
   * 时 400 被吞掉，计划只存在于本机，平台管理当然看不到。
   */
  const remote = currentMode === 'remote' ? await planApi.create(form) : null;
  const plan: Plan = remote
    ? {
        ...remote,
        owner_user_id: ownerUserId,
        created_at: remote.created_at || now,
        updated_at: remote.updated_at || now,
      }
    : {
        ...form,
        id: newId('plan'),
        owner_user_id: ownerUserId,
        created_at: now,
        updated_at: now,
      };

  await db.plans.put(plan);

  // 创建者自动成为 owner 成员。
  const member: Member = {
    id: newId('mem'),
    user_id: ownerUserId,
    plan_id: plan.id,
    display_name: '我',
    role: 'owner',
    contact: 'none',
    joined_at: now,
    status: 'active',
  };
  await db.members.put(member);
  return plan;
}

/** 更新计划。 */
export async function updatePlan(planId: string, patch: Partial<PlanForm>): Promise<void> {
  const plan = await db.plans.get(planId);
  if (!plan) return;
  if (currentMode === 'remote') {
    // 服务端的 preferences 是**整对象替换**：只补其中一项时，另外几项要带上原值，
    // 否则「改住宿标准」会把偏好标签 / 成员角色清空。
    const wirePatch: Partial<PlanForm> =
      patch.preferences !== undefined || patch.accommodation_standard !== undefined
        ? {
            ...patch,
            preferences: patch.preferences ?? plan.preferences,
            member_roles: patch.member_roles ?? plan.member_roles,
          }
        : patch;
    // 先落服务端再落本地：服务端失败时保留旧值，避免「界面改了、平台没变」。
    await planApi.update(planId, wirePatch);
  }
  const next: Plan = { ...plan, ...patch, updated_at: new Date().toISOString() };
  await db.plans.put(next);
}

/** 软删除计划（10 秒内可撤销）。 */
export async function deletePlan(planId: string): Promise<void> {
  const plan = await db.plans.get(planId);
  if (!plan) return;
  if (currentMode === 'remote') {
    await planApi.remove(planId);
  }
  await db.plans.put({ ...plan, deleted_at: new Date().toISOString() });
}

/** 恢复计划。 */
export async function restorePlan(planId: string): Promise<void> {
  const plan = await db.plans.get(planId);
  if (!plan) return;
  if (currentMode === 'remote') {
    await planApi.restore(planId);
  }
  const { deleted_at: _removed, ...rest } = plan;
  await db.plans.put({ ...rest, updated_at: new Date().toISOString() });
}

/* ── 行程版本 ─────────────────────────────────────────────── */

/** 列出某计划的全部行程版本（按版本号倒序）。 */
export async function listVersions(planId: string): Promise<ItineraryVersion[]> {
  const versions = await db.itineraryVersions.where('plan_id').equals(planId).toArray();
  return versions.sort((a, b) => b.version_no - a.version_no);
}

/** 取某计划的当前行程（最新版本）。 */
export async function getActiveItinerary(planId: string): Promise<ItineraryVersion | undefined> {
  return pickActiveVersion(await listVersions(planId));
}

/** 保存一个新的行程版本（导入 / 手改 / 回退 / 采纳 AI 草稿都走这里）。 */
export async function saveItineraryVersion(input: {
  planId: string;
  trip: TripData;
  phases?: Phase[];
  source: ItineraryVersion['source'];
  importLevel?: 'L0' | 'L1' | 'L2' | 'L3';
  note?: string;
}): Promise<ItineraryVersion> {
  const versions = await listVersions(input.planId);
  const versionNo = (versions[0]?.version_no ?? 0) + 1;
  const phases = attachPhaseBudgets(
    input.phases ?? derivePhasesForTrip(input.trip),
    input.trip.budget_items,
  );
  const version: ItineraryVersion = {
    id: newId('iv'),
    plan_id: input.planId,
    version_no: versionNo,
    data: input.trip,
    phases,
    created_at: new Date().toISOString(),
    source: input.source,
    import_level: input.importLevel,
    note: input.note,
  };
  await db.itineraryVersions.put(version);
  const plan = await db.plans.get(input.planId);
  if (plan) {
    await db.plans.put({ ...plan, updated_at: new Date().toISOString() });
  }
  if (currentMode === 'remote') {
    void itineraryApi
      .createVersion(input.planId, {
        payload: { trip: input.trip, phases },
        source: input.source,
        import_level: input.importLevel ?? 'L0',
        ...(input.note ? { note: input.note } : {}),
        client_mutation_id: newId('mut'),
      })
      .catch(() => undefined);
  }
  return version;
}

/**
 * 「设为当前」= 以某个历史版本为内容**落一个新版本**（R1：不做原地回退）。
 *
 * 【为什么不是改指针】原地改 `is_active` 会让「当前」和「最新」脱钩：
 * 分享页、总览、导出各自按不同口径取版本，同一时刻能看到两份不同的行程。
 * 落新版本后「当前 = 版本号最大」永远成立，回退也有迹可循（版本列表多一条）。
 *
 * @param planId 计划 id
 * @param from 作为内容来源的历史版本
 * @returns 新落下的版本（`source = 'restore'`）
 */
export async function restoreItineraryVersion(
  planId: string,
  from: ItineraryVersion,
): Promise<ItineraryVersion> {
  return saveItineraryVersion({
    planId,
    trip: from.data,
    phases: from.phases,
    source: 'restore',
    note: `回退自 v${from.version_no}`,
  });
}

/* ── 成员 ─────────────────────────────────────────────────── */

/** 列出成员。 */
export async function listMembers(planId: string): Promise<Member[]> {
  const members = await db.members.where('plan_id').equals(planId).toArray();
  return members.sort((a, b) => (a.role === 'owner' ? -1 : b.role === 'owner' ? 1 : 0));
}

/** 邀请成员（本地模式：直接建记录；远程模式走邀请链接）。 */
export async function inviteMember(
  planId: string,
  role: Member['role'],
  displayName: string,
): Promise<Member> {
  const now = new Date().toISOString();
  const member: Member = {
    id: newId('mem'),
    user_id: newId('u'),
    plan_id: planId,
    display_name: displayName,
    role,
    contact: 'none',
    joined_at: now,
    status: 'active',
  };
  await db.members.put(member);
  if (currentMode === 'remote') {
    void memberApi.invite(planId, { role }).catch(() => undefined);
  }
  return member;
}

/** 修改成员角色。 */
export async function updateMemberRole(
  planId: string,
  memberId: string,
  role: Member['role'],
): Promise<void> {
  await db.members.update(memberId, { role });
  if (currentMode === 'remote') {
    void memberApi.updateRole(planId, memberId, { role }).catch(() => undefined);
  }
}

/**
 * 转移计划所有权（仅拥有者可用）。
 *
 * 转移后：目标成员成为 `owner`，原拥有者降为 `admin`，
 * 计划的 `owner_user_id` 同步指向目标成员的平台用户 id。
 *
 * @param planId 计划 id
 * @param toMemberId 接收所有权的成员 id
 */
export async function transferPlanOwnership(
  planId: string,
  toMemberId: string,
): Promise<void> {
  const plan = await db.plans.get(planId);
  if (!plan) throw new Error('计划不存在');
  const members = await listMembers(planId);
  const target = members.find((member) => member.id === toMemberId);
  if (!target) throw new Error('目标成员不存在');
  const currentOwner = members.find((member) => member.role === 'owner');
  if (currentOwner && currentOwner.id === toMemberId) {
    throw new Error('目标成员已经是拥有者');
  }
  if (currentOwner) {
    await db.members.update(currentOwner.id, { role: 'admin' });
  }
  await db.members.update(toMemberId, { role: 'owner' });
  await db.plans.put({
    ...plan,
    owner_user_id: target.user_id,
    updated_at: new Date().toISOString(),
  });
  if (currentMode === 'remote') {
    void planApi.transferOwnership(planId, { to_member_id: toMemberId }).catch(() => undefined);
  }
}

/**
 * 移除成员（软删除：成员状态置为 exited）。
 *
 * 有未结清余额时服务端要求二次确认：`confirm = true` 才落 `exited`。
 */
export async function removeMember(planId: string, memberId: string, confirm = false): Promise<void> {
  const member = await db.members.get(memberId);
  if (!member) return;
  await db.members.put({ ...member, status: 'exited' });
  if (currentMode === 'remote') {
    void memberApi.remove(planId, memberId, confirm).catch(() => undefined);
  }
}

/**
 * 读取结算余额（移除成员前的未结清余额强提示用；薄透传服务端结算结果）。
 */
export async function getSettlementBalances(
  planId: string,
): Promise<Array<{ member_id: string; due: number; paid: number; net: number }>> {
  const settlement = await expenseApi.settlement(planId);
  return settlement.balances;
}

/** 恢复成员（预留：撤销移除时用；当前 UI 未接线）。 */
export async function restoreMember(planId: string, memberId: string): Promise<void> {
  const member = await db.members.get(memberId);
  if (!member) return;
  await db.members.put({ ...member, status: 'active' });
}

/* ── 账单 ─────────────────────────────────────────────────── */

/** 账单是否已软删除。 */
function isDeletedExpense(expense: Expense): boolean {
  return typeof (expense as Expense & { deleted_at?: string }).deleted_at === 'string';
}

/** 列出账单（不含已删除）。 */
export async function listExpenses(planId: string): Promise<Expense[]> {
  const expenses = await db.expenses.where('plan_id').equals(planId).toArray();
  return expenses
    .filter((expense) => !isDeletedExpense(expense))
    .sort((a, b) => b.occurred_on.localeCompare(a.occurred_on));
}

/** 新增账单。 */
export async function createExpense(planId: string, expense: Expense): Promise<void> {
  await db.expenses.put({ ...expense, plan_id: planId } as Expense);
  if (currentMode === 'remote') {
    void expenseApi.create(planId, expense).catch(() => undefined);
  }
}

/** 更新账单。 */
export async function updateExpense(planId: string, expenseId: string, patch: Partial<Expense>): Promise<void> {
  const expense = await db.expenses.get(expenseId);
  if (!expense) return;
  await db.expenses.put({ ...expense, ...patch });
  if (currentMode === 'remote') {
    void expenseApi.update(planId, expenseId, patch).catch(() => undefined);
  }
}

/** 软删除账单（10 秒内可撤销）。 */
export async function deleteExpense(planId: string, expenseId: string): Promise<void> {
  const expense = await db.expenses.get(expenseId);
  if (!expense) return;
  await db.expenses.put({
    ...expense,
    deleted_at: new Date().toISOString(),
  } as Expense);
  if (currentMode === 'remote') {
    void expenseApi.remove(planId, expenseId).catch(() => undefined);
  }
}

/** 恢复账单。 */
export async function restoreExpense(planId: string, expenseId: string): Promise<void> {
  const expense = await db.expenses.get(expenseId);
  if (!expense) return;
  const { deleted_at: _removed, ...rest } = expense as Expense & { deleted_at?: string };
  await db.expenses.put(rest as Expense);
  if (currentMode === 'remote') {
    void expenseApi.restore(planId, expenseId).catch(() => undefined);
  }
}

/* ── 分摊 / 结算（口径全部来自 @tripatlas/shared/split） ────── */

/**
 * 按分摊方式计算份额。
 *
 * @param total 总额（分）
 * @param mode 分摊方式
 * @param memberIds 参与分摊的成员 id（顺序即余数分配顺序）
 * @param extra 按金额 / 按比例时的输入
 */
export function computeShares(
  total: number,
  mode: SplitMode,
  memberIds: readonly string[],
  extra?: { amounts?: Record<string, number>; ratios?: Record<string, number>; excluded?: string[] },
): Share[] {
  switch (mode) {
    case 'by_amount':
      return splitByAmount(total, extra?.amounts ?? {}, memberIds);
    case 'by_ratio':
      return splitByRatio(total, extra?.ratios ?? {}, memberIds);
    case 'exclude_all':
      return splitExcludeAll(total, memberIds, extra?.excluded ?? [], memberIds);
    case 'equal':
    default:
      return splitEqual(total, memberIds, memberIds);
  }
}

/**
 * 把份额列表投影成账单的 `shares` 字段。
 *
 * 【为什么是独立的一步】`Expense.shares` 的领域类型是
 * `Record<成员 id, 金额>`，而分摊算法产出的原生形状是 `Share[]`。
 * 这是**领域存储格式**的要求，因此单独成一步（而不是在算法包装层里改形状），
 * 保证「算法产物」与「存储投影」两件事各自可审计。
 *
 * @param shares 份额列表
 * @returns 成员 id → 份额
 */
export function sharesToRecord(shares: readonly Share[]): Record<string, number> {
  const record: Record<string, number> = {};
  for (const share of shares) record[share.member_id] = share.amount;
  return record;
}

/**
 * 结算（最少转账笔数）。
 *
 * 【薄透传】把账本里存的份额**还原**成算法入参后，直接返回共享包 `settle()` 的产物，
 * 不做任何字段改名或裁剪 —— 本地口径与服务端口径因此逐位一致。
 */
export function computeSettlement(
  expenses: readonly Expense[],
  members: readonly Member[],
): ReturnType<typeof settle> {
  const shareList = expenses.flatMap((expense) =>
    Object.entries(expense.shares).map(([member_id, amount]) => ({ member_id, amount })),
  );
  const payers: Record<string, number> = {};
  for (const expense of expenses) {
    payers[expense.payer_id] = (payers[expense.payer_id] ?? 0) + expense.amount;
  }
  return settle(shareList, payers);
}

/** 双人均口径统计（薄透传共享包 `personalStats()` 的产物）。 */
export function computePersonalStats(
  expenses: readonly Expense[],
  members: readonly Member[],
): ReturnType<typeof personalStats> {
  return personalStats(expenses, members);
}

/** 账单的阶段归属（自动推导 / 手动覆盖）。 */
export function computeExpensePhase(
  expense: Expense,
  phases: readonly Phase[],
  days: readonly { day_no: number; date?: string }[],
): PhaseAttribution {
  const dateToDay = new Map<string, number>();
  for (const day of days) {
    if (day.date) dateToDay.set(day.date, day.day_no);
  }
  /**
   * 【薄透传】直接返回共享包 `attributeExpensePhase()` 的产物。
   *
   * 规范字段名是 **`is_cross_phase_day`**（另有 `day_no` / `out_of_trip`），
   * 包装层**不得**改名或裁剪 —— 否则本地口径与服务端口径就不再逐位相等。
   */
  return attributeExpensePhase(expense, phases, {
    dateToDayNo: (date: string) => dateToDay.get(date),
  });
}

/* ── 分享 ─────────────────────────────────────────────────── */

/** 列出分享链接。 */
export async function listShareLinks(planId: string): Promise<ShareLinkMeta[]> {
  const links = await db.shareLinks.where('plan_id').equals(planId).toArray();
  return links.sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/** 创建分享链接。 */
export async function createShareLink(
  planId: string,
  options: {
    include_budget: boolean;
    show_members: boolean;
    include_notes: boolean;
    expires_at?: string;
    password?: string;
    max_views?: number;
    /** 快照语义：`latest`（跟随最新，默认）/ `frozen`（冻结当前版本）。 */
    mode?: ShareMode;
    /** 分享页是否显示地图（默认 true）。 */
    show_map?: boolean;
  },
  createdBy: string,
): Promise<ShareLinkCreated> {
  const token = newId('tok').replace(/[^a-z0-9]/gi, '') + Math.random().toString(36).slice(2, 10);
  const mode: ShareMode = options.mode === 'frozen' ? 'frozen' : 'latest';
  const showMap = options.show_map !== false;
  // 本地模式下也用「当前生效版本」模拟冻结语义：记下此刻的版本 id。
  const frozenVersionId =
    mode === 'frozen' ? (pickActiveVersion(await listVersions(planId))?.id ?? null) : null;
  const link: ShareLinkCreated = {
    id: newId('sl'),
    plan_id: planId,
    token,
    url: `${window.location.origin}/s/${token}`,
    include_budget: options.include_budget,
    show_members: options.show_members,
    include_notes: options.include_notes,
    expires_at: options.expires_at,
    has_password: Boolean(options.password),
    max_views: options.max_views,
    view_count: 0,
    revoked: false,
    created_at: new Date().toISOString(),
    created_by: createdBy,
    mode,
    frozen_version_id: frozenVersionId,
    show_map: showMap,
  };
  const { token: _token, url: _url, ...meta } = link;
  // 本地模式需要用 token 反查计划，故本地留存明文；远端模式由服务端只存 hash。
  await db.shareLinks.put({ ...meta, token });
  if (currentMode === 'remote') {
    void shareApi
      .create(
        planId,
        toCreateShareLinkBody({
          include_budget: options.include_budget,
          show_members: options.show_members,
          include_notes: options.include_notes,
          expires_at: options.expires_at,
          password: options.password,
          max_views: options.max_views,
          mode,
          show_map: showMap,
        }),
      )
      .catch(() => undefined);
  }
  return link;
}

/** 撤销分享链接。 */
export async function revokeShareLink(planId: string, linkId: string): Promise<void> {
  const link = await db.shareLinks.get(linkId);
  if (!link) return;
  await db.shareLinks.put({ ...link, revoked: true });
  if (currentMode === 'remote') {
    void shareApi.revoke(planId, linkId).catch(() => undefined);
  }
}

/** 恢复分享链接（预留：撤销撤销时用；当前 UI 未接线）。 */
export async function restoreShareLink(planId: string, linkId: string): Promise<void> {
  const link = await db.shareLinks.get(linkId);
  if (!link) return;
  await db.shareLinks.put({ ...link, revoked: false });
}

/**
 * 读取公开分享数据。
 *
 * 【红线】分享内容**只含行程域**（物理隔离）：
 * 顶层字段集固定为 `{plan_public, itinerary, budget_items, public_meta}`；
 * 账单、结算、票据、成员联系方式**一律不返回**。
 * 本函数**逐字段挑选**构造 DTO，绝不 `...spread` 业务对象。
 */
export async function getPublicPlan(token: string): Promise<PublicPlanDTO | null> {
  if (currentMode === 'remote') {
    try {
      return await shareApi.publicPlan(token);
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      // 其他错误 → 继续尝试本地
    }
  }
  const link = (await db.shareLinks.toArray()).find((item) => item.token === token);
  if (!link || link.revoked) return null;
  if (link.expires_at && new Date(link.expires_at).getTime() < Date.now()) return null;

  const versions = await listVersions(link.plan_id);
  // 【快照语义】冻结链接只认创建时刻记下的那一版；跟随最新才看 is_active。
  const active =
    link.mode === 'frozen'
      ? link.frozen_version_id
        ? versions.find((item) => item.id === link.frozen_version_id)
        : undefined
      : pickActiveVersion(versions);
  if (!active) return null;

  const members = await listMembers(link.plan_id);
  const dto = buildPublicPlanDto({
    shareId: link.id,
    includeBudget: link.include_budget,
    showMembers: link.show_members,
    includeNotes: link.include_notes,
    trip: active.data,
    phases: active.phases,
    members,
  });
  // 地图开关是**链接级配置**，不参与内容构造；老记录缺字段时按「显示地图」处理。
  return { ...dto, public_meta: { ...dto.public_meta, show_map: link.show_map !== false } };
}

/* ── 平台管理 ─────────────────────────────────────────────── */

const ADMIN_DENIED = '普通用户无权访问平台管理接口';

/** 全平台计划列表。 */
export async function adminListPlans(
  query: AdminQuery = {},
): Promise<PagedResponse<AdminPlanListItem>> {
  const params: AdminQuery = { page: 1, page_size: 20, ...query };
  if (currentMode === 'remote') {
    try {
      return await adminApi.listPlans(params);
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) throw new Error(ADMIN_DENIED);
      throw error;
    }
  }
  const plans = await db.plans.toArray();
  const users = await db.users.toArray();
  const items: AdminPlanListItem[] = plans.map((plan) => {
    const owner = users.find((user) => user.id === plan.owner_user_id);
    return {
      id: plan.id,
      title: plan.title,
      owner_user_id: plan.owner_user_id,
      owner_display_name: owner?.display_name ?? '（未知用户）',
      created_at: plan.created_at,
      member_count: 0,
      itinerary_version_count: 0,
      status: plan.deleted_at ? 'archived' : 'active',
    };
  });
  return { items, total: items.length, page: Number(query['page'] ?? 1), page_size: Number(query['page_size'] ?? 20) };
}

/** 全平台用户列表（邮箱脱敏）。 */
export async function adminListUsers(
  query: AdminQuery = {},
): Promise<PagedResponse<AdminUserListItem>> {
  const params: AdminQuery = { page: 1, page_size: 20, ...query };
  if (currentMode === 'remote') {
    try {
      return await adminApi.listUsers(params);
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) throw new Error(ADMIN_DENIED);
      throw error;
    }
  }
  const users = await db.users.toArray();
  const items: AdminUserListItem[] = users.map((user) => ({
    id: user.id,
    display_name: user.display_name,
    email_masked: maskEmail(user.email),
    platform_role: user.platform_role,
    status: user.status,
    banned_until: user.banned_until,
    registered_at: user.created_at,
    last_login_at: user.last_login_at,
    has_plans: false,
  }));
  return { items, total: items.length, page: Number(query['page'] ?? 1), page_size: Number(query['page_size'] ?? 20) };
}

/** 邮箱脱敏。 */
export function maskEmail(email: string): string {
  const at = email.indexOf('@');
  if (at <= 0) return '***';
  const name = email.slice(0, at);
  const domain = email.slice(at);
  const head = name.slice(0, 1);
  return `${head}${'*'.repeat(Math.max(1, name.length - 1))}${domain}`;
}

/** 审计日志列表。 */
export async function adminListAuditLogs(
  query: AdminQuery = {},
): Promise<PagedResponse<AuditLog>> {
  const params: AdminQuery = { page: 1, page_size: 20, ...query };
  if (currentMode === 'remote') {
    try {
      return await adminApi.listAuditLogs(params);
    } catch (error) {
      if (error instanceof ApiError && error.status === 403) throw new Error(ADMIN_DENIED);
      throw error;
    }
  }
  const logs = await db.auditLogs.toArray();
  const items = logs.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return { items, total: items.length, page: Number(query['page'] ?? 1), page_size: Number(query['page_size'] ?? 20) };
}

/** 记录一条审计日志（本地模式）。 */
export async function writeAuditLog(entry: Omit<AuditLog, 'id' | 'created_at'>): Promise<void> {
  await db.auditLogs.put({
    ...entry,
    id: newId('audit'),
    created_at: new Date().toISOString(),
  });
}

/** 封禁用户。 */
export async function adminBanUser(
  userId: string,
  reason: string,
  bannedUntil?: string,
): Promise<void> {
  const user = await db.users.get(userId);
  if (!user) throw new Error('用户不存在');
  if (user.id === CURRENT_USER_ID) throw new Error('不能禁用自己');
  await db.users.put({
    ...user,
    status: 'banned',
    banned_until: bannedUntil,
  });
  if (currentMode === 'remote') {
    await adminApi.banUser(userId, { reason, banned_until: bannedUntil });
  }
}

/** 解除封禁。 */
export async function adminUnbanUser(userId: string): Promise<void> {
  const user = await db.users.get(userId);
  if (!user) throw new Error('用户不存在');
  const { banned_until: _until, ...rest } = user;
  await db.users.put({ ...rest, status: 'active' });
  if (currentMode === 'remote') {
    await adminApi.unbanUser(userId);
  }
}

/** 重置密码（下发一次性凭证，不落明文）。 */
export async function adminResetPassword(userId: string): Promise<void> {
  if (currentMode === 'remote') {
    await adminApi.resetPassword(userId);
  }
}

/** 授予超级管理员。 */
export async function adminGrantSuperadmin(userId: string, reason: string): Promise<void> {
  const user = await db.users.get(userId);
  if (!user) throw new Error('用户不存在');
  if (user.id === CURRENT_USER_ID) throw new Error('不能自我提权');
  await db.users.put({ ...user, platform_role: 'super_admin' });
  if (currentMode === 'remote') {
    await adminApi.grantSuperadmin(userId, { reason });
  }
}

/** 回收超级管理员。 */
export async function adminRevokeSuperadmin(userId: string, reason: string): Promise<void> {
  const user = await db.users.get(userId);
  if (!user) throw new Error('用户不存在');
  if (user.id === CURRENT_USER_ID) throw new Error('不能回收自己的超级管理员资格');
  const superadmins = (await db.users.toArray()).filter((item) => item.platform_role === 'super_admin');
  if (superadmins.length <= 1) throw new Error('不能移除最后一个超级管理员');
  await db.users.put({ ...user, platform_role: 'user' });
  if (currentMode === 'remote') {
    await adminApi.revokeSuperadmin(userId, { reason });
  }
}

/** 当前登录用户 id（由 `session.ts` 写入）。 */
export let CURRENT_USER_ID = '';

/** 设置当前登录用户 id。 */
export function setCurrentUserId(id: string): void {
  CURRENT_USER_ID = id;
}

/** 远端登录（远程模式）。 */
export async function remoteSignIn(
  email: string,
  password: string,
): Promise<{ token: string; user: User }> {
  const result = await authApi.login({ email, password });
  setAuthToken(result.token);
  return result;
}

/** 远端注册（远程模式；注册成功即签发会话）。 */
export async function remoteSignUp(input: {
  email: string;
  password: string;
  display_name: string;
}): Promise<{ token: string; user: User }> {
  const result = await authApi.register(input);
  setAuthToken(result.token);
  return result;
}

/**
 * 把出行人数规整为「可用于人均计算」的值。
 *
 * 【为什么需要】人均计算要求人数 ≥ 1，而导入校验对人数为 0 只给 warn
 * （不阻断导入）。若直接把 0 传进去，人均计算会抛异常，
 * 导致**整个计划列表页崩溃**。这里把非法人数规整为 1，
 * 保证「坏数据只影响这一条记录，不会拖垮整个页面」。
 *
 * @param travelers 原始出行人数
 * @returns ≥ 1 的整数
 */
export function safeTravelers(travelers: number | undefined): number {
  if (typeof travelers !== 'number' || !Number.isFinite(travelers)) return 1;
  if (!Number.isInteger(travelers) || travelers < 1) return 1;
  return travelers;
}
