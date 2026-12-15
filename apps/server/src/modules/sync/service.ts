/**
 * 同步域服务（Y01–Y02）。
 *
 * 【幂等】每条 mutation 带 `client_mutation_id`（UUID v4），服务端唯一索引 → 重复 push 返回首次结果。
 * 【冲突】`base_rev` 与服务端 `revision` 不一致 → 返回 `conflict` 条目（不静默覆盖）。
 */
import type { Database } from '../../db/driver/types.js';
import { AppError } from '../../lib/errors.js';
import { nowIso } from '../../lib/ids.js';
import type { Logger } from '../../logger.js';
import { createExpense, deleteExpense, updateExpense } from '../expenses/service.js';
import type { ExpenseRepository } from '../expenses/repository.js';
import type { ItineraryRepository } from '../itinerary/repository.js';
import type { MemberRepository } from '../members/repository.js';
import { updatePlan } from '../plans/service.js';
import type { PlanRepository } from '../plans/repository.js';
import type { UserRepository } from '../auth/repository.js';
import { SyncRepository, type SyncChange } from './repository.js';

/** 同步服务依赖。 */
export interface SyncServiceDeps {
  /** 数据库句柄。 */
  db: Database;
  /** 同步仓储。 */
  sync: SyncRepository;
  /** 成员仓储。 */
  members: MemberRepository;
  /** 计划仓储。 */
  plans: PlanRepository;
  /** 行程仓储（`updatePlan` 复用计划域服务所需）。 */
  itinerary: ItineraryRepository;
  /** 用户仓储。 */
  users: UserRepository;
  /** 账单仓储。 */
  expenses: ExpenseRepository;
  /** 日志器。 */
  logger: Logger;
}

/** 单条 mutation。 */
export interface SyncMutation {
  client_mutation_id: string;
  entity: 'plan' | 'expense';
  op: 'create' | 'update' | 'delete';
  payload: Record<string, unknown>;
  base_rev?: number;
  plan_id?: string;
}

/** 单条 mutation 的结果。 */
export interface SyncMutationResult {
  client_mutation_id: string;
  status: 'applied' | 'already_applied' | 'conflict' | 'failed' | 'unsupported';
  rev?: number;
  message?: string;
  server_value?: unknown;
}

/**
 * 推送本地离线变更（Y01）。
 *
 * @param deps 依赖。
 * @param userId 当前用户。
 * @param mutations 变更列表。
 */
export async function push(
  deps: SyncServiceDeps,
  userId: string,
  mutations: readonly SyncMutation[],
): Promise<{ results: SyncMutationResult[]; server_cursor: string }> {
  const results: SyncMutationResult[] = [];

  for (const mutation of mutations) {
    // 幂等键由客户端生成，服务端无法阻止两个账号撞同一个键。
    // 只判断「键是否存在」会让撞键方拿到 already_applied 并删掉自己的队列行
    // → 账静默丢失。因此必须区分「自己的键」与「别人的键」。
    const owner = await deps.sync.findMutationOwner(mutation.client_mutation_id);
    if (owner !== null) {
      results.push(
        owner === userId
          ? { client_mutation_id: mutation.client_mutation_id, status: 'already_applied' }
          : {
              client_mutation_id: mutation.client_mutation_id,
              status: 'failed',
              message: '幂等键已被其他账号占用，请换新键后重试',
            },
      );
      continue;
    }
    try {
      const outcome = await applyOne(deps, userId, mutation);
      results.push(outcome);
      if (outcome.status === 'applied') {
        await deps.sync.recordMutation(mutation.client_mutation_id, userId, mutation.plan_id ?? null);
      }
    } catch (error) {
      if (error instanceof AppError && error.code === 'CONFLICT') {
        results.push({
          client_mutation_id: mutation.client_mutation_id,
          status: 'conflict',
          message: error.message,
          server_value: error.details,
        });
        continue;
      }
      results.push({
        client_mutation_id: mutation.client_mutation_id,
        status: 'failed',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { results, server_cursor: nowIso() };
}

/**
 * 拉取服务端变更（Y02）—— **仅自己可见范围**。
 *
 * @param deps 依赖。
 * @param userId 当前用户。
 * @param since 游标（ISO 时间）。
 * @param planId 限定计划（可空）。
 */
export async function pull(
  deps: SyncServiceDeps,
  userId: string,
  since: string,
  planId?: string,
): Promise<{ changes: SyncChange[]; server_cursor: string }> {
  const sinceIso = since.length > 0 ? since : '1970-01-01T00:00:00.000Z';
  const plans = await deps.sync.pullPlansSince(userId, sinceIso);
  const expenses = await deps.sync.pullExpensesSince(userId, sinceIso, planId);
  const changes = [...plans, ...expenses].sort((a, b) => {
    if (a.updated_at === b.updated_at) return a.id.localeCompare(b.id);
    return a.updated_at < b.updated_at ? -1 : 1;
  });

  // 游标必须是**本批最后一条变更的时间**，不能是 `nowIso()`。
  //
  // 用 now 会制造永久漏拉：若此刻之前有变更没进本批（例如被 PULL_LIMIT 截断，
  // 或恰好在查询之后、取时间之前提交），下次 `updated_at > now` 会把它们跳过，
  // 且客户端再也无法察觉。取「最后一条」则天然可续：下一批从它之后继续。
  //
  // 【已知局限】`WHERE updated_at > ?` 是严格大于，同一毫秒内多条变更时，
  // 与游标同毫秒的其余行会被跳过。当前写入时间戳精度为毫秒且写事务串行化，
  // 同毫秒多行的概率极低；彻底解决需要复合游标（updated_at + id），当前尚未实现。
  const cursor = changes.length > 0 ? (changes[changes.length - 1]?.updated_at ?? sinceIso) : sinceIso;
  return { changes, server_cursor: cursor };
}

/** 应用单条 mutation。 */
async function applyOne(
  deps: SyncServiceDeps,
  userId: string,
  mutation: SyncMutation,
): Promise<SyncMutationResult> {
  if (mutation.entity === 'expense') {
    const planId = mutation.plan_id ?? String(mutation.payload['plan_id'] ?? '');
    if (!planId) {
      return { client_mutation_id: mutation.client_mutation_id, status: 'failed', message: '缺少 plan_id' };
    }
    const member = await deps.members.findByPlanAndUser(planId, userId);
    if (!member) {
      return { client_mutation_id: mutation.client_mutation_id, status: 'failed', message: '你不是该旅行的成员' };
    }
    const expenseDeps = { db: deps.db, expenses: deps.expenses, members: deps.members, logger: deps.logger };

    if (mutation.op === 'create') {
      // 与 REST 路由的 zod schema 保持同一口径：必须是安全整数（NaN / 小数 /
      // 超安全整数一律拒绝）；负数（退款）按数据契约合法，不拒绝。
      const amount = Number(mutation.payload['amount'] ?? 0);
      if (!Number.isSafeInteger(amount)) {
        return {
          client_mutation_id: mutation.client_mutation_id,
          status: 'failed',
          message: '金额必须是安全整数（单位：分）',
        };
      }

      // 付款人必须是**本计划的活动成员**：只校验 participants 不够 ——
      // payer_id 可被伪造成任意 id（含其它计划的成员），结算里会出现幽灵付款人。
      const payerId = String(mutation.payload['payer_id'] ?? member.member_id);
      const payer = await deps.members.findByPlanAndMember(planId, payerId);
      if (!payer || payer.status !== 'active') {
        return {
          client_mutation_id: mutation.client_mutation_id,
          status: 'failed',
          message: '付款人不是该旅行的成员',
        };
      }

      const created = await createExpense(expenseDeps, planId, member.member_id, {
        occurred_on: String(mutation.payload['occurred_on'] ?? nowIso().slice(0, 10)),
        category: String(mutation.payload['category'] ?? '其他'),
        payment_method: String(mutation.payload['payment_method'] ?? '现金'),
        payer_id: payerId,
        amount,
        unit_basis: String(mutation.payload['unit_basis'] ?? 'per_person'),
        split_mode: String(mutation.payload['split_mode'] ?? 'equal'),
        participants: Array.isArray(mutation.payload['participants'])
          ? (mutation.payload['participants'] as string[])
          : [member.member_id],
      });
      return { client_mutation_id: mutation.client_mutation_id, status: 'applied', rev: created.revision };
    }
    if (mutation.op === 'update') {
      const updated = await updateExpense(
        expenseDeps,
        planId,
        member.role,
        member.member_id,
        String(mutation.payload['id'] ?? ''),
        mutation.payload,
        mutation.base_rev ?? null,
      );
      return { client_mutation_id: mutation.client_mutation_id, status: 'applied', rev: updated.revision };
    }
    await deleteExpense(
      expenseDeps,
      planId,
      member.role,
      member.member_id,
      String(mutation.payload['id'] ?? ''),
    );
    return { client_mutation_id: mutation.client_mutation_id, status: 'applied', rev: 0 };
  }

  if (mutation.entity === 'plan') {
    const planId = mutation.plan_id ?? String(mutation.payload['id'] ?? '');
    const member = await deps.members.findByPlanAndUser(planId, userId);
    if (!member) {
      return { client_mutation_id: mutation.client_mutation_id, status: 'failed', message: '你不是该旅行的成员' };
    }
    const updated = await updatePlan(
      { db: deps.db, plans: deps.plans, members: deps.members, users: deps.users, itinerary: deps.itinerary, expenses: deps.expenses, logger: deps.logger },
      planId,
      member.role,
      mutation.payload,
      mutation.base_rev ?? null,
    );
    return { client_mutation_id: mutation.client_mutation_id, status: 'applied', rev: updated.revision };
  }

  return { client_mutation_id: mutation.client_mutation_id, status: 'unsupported', message: '不支持的实体类型' };
}
