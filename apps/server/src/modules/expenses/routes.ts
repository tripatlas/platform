/**
 * 记账域路由（E01–E08）。
 *
 * | # | 方法 | 路径 | 权限 |
 * |---|---|---|---|
 * | E01 | GET | `/api/plans/:planId/expenses` | C05（按角色裁剪） |
 * | E02 | POST | `/api/plans/:planId/expenses` | C05（幂等键） |
 * | E03 | PATCH | `/api/plans/:planId/expenses/:expenseId` | C06（participant 仅自己付款） |
 * | E04 | DELETE | `/api/plans/:planId/expenses/:expenseId` | C07（软删除） |
 * | E05 | POST | `/api/plans/:planId/expenses/:expenseId/restore` | C07 |
 * | E06 | GET | `/api/plans/:planId/expenses/summary` | C08（participant 仅 day + 自己） |
 * | E07 | GET | `/api/plans/:planId/settlement` | C10（participant 仅自己余额） |
 * | E08 | GET | `/api/plans/:planId/expenses/mine` | C11 |
 */
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';

import { requireAuth } from '../../middleware/auth.js';
import { requireCapability, type RbacDeps } from '../../middleware/rbac.js';
import { validateBody } from '../../middleware/validate.js';
import { AppError } from '../../lib/errors.js';
import type { MemberRepository } from '../members/repository.js';
import type { ExpenseFilters } from './repository.js';
import {
  createExpense,
  deleteExpense,
  getMine,
  getSettlement,
  listExpenses,
  restoreExpense,
  summarize,
  updateExpense,
  type ExpenseServiceDeps,
} from './service.js';

/** 新建账单 schema（E02）。 */
const createExpenseSchema = z
  .object({
    occurred_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, '日期格式应为 YYYY-MM-DD'),
    phase_id: z.string().nullish(),
    phase_auto: z.boolean().optional(),
    category: z.string().min(1).max(32),
    payment_method: z.string().min(1).max(32),
    payer_id: z.string().min(1, '必须指定付款人'),
    amount: z.number().int('金额必须是整数分'),
    currency: z.string().max(8).optional(),
    fx_rate: z.number().positive().nullish(),
    unit_basis: z.enum(['per_person', 'per_group', 'per_item']),
    unit_price: z.number().int().nullish(),
    quantity: z.number().nullish(),
    split_mode: z.enum(['equal', 'by_amount', 'by_ratio', 'exclude_all']),
    participants: z.array(z.string()).max(200).optional(),
    shares: z.record(z.number().int()).optional(),
    ratios: z.record(z.number().positive()).optional(),
    note: z.string().max(2000).nullish(),
    related_expense_id: z.string().nullish(),
    client_mutation_id: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

/** 更新账单 schema（E03）。 */
const updateExpenseSchema = z
  .object({
    occurred_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    phase_id: z.string().nullish(),
    phase_auto: z.boolean().optional(),
    category: z.string().min(1).max(32).optional(),
    payment_method: z.string().min(1).max(32).optional(),
    payer_id: z.string().min(1).optional(),
    amount: z.number().int().optional(),
    currency: z.string().max(8).optional(),
    fx_rate: z.number().positive().nullish(),
    unit_basis: z.enum(['per_person', 'per_group', 'per_item']).optional(),
    unit_price: z.number().int().nullish(),
    quantity: z.number().nullish(),
    split_mode: z.enum(['equal', 'by_amount', 'by_ratio', 'exclude_all']).optional(),
    participants: z.array(z.string()).max(200).optional(),
    shares: z.record(z.number().int()).optional(),
    note: z.string().max(2000).nullish(),
    related_expense_id: z.string().nullish(),
    revision: z.number().int().min(0).optional(),
  })
  .strict();

/** 汇总维度 schema（E06）。 */
const summaryQuerySchema = z
  .object({ group: z.enum(['day', 'phase', 'category', 'method']).default('day') })
  .strip();

/** 账单列表查询 schema（E01）。 */
const listQuerySchema = z
  .object({
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    phase: z.string().optional(),
    category: z.string().optional(),
    method: z.string().optional(),
    member: z.string().optional(),
    page: z.coerce.number().int().min(1).optional(),
    pageSize: z.coerce.number().int().min(1).max(200).optional(),
  })
  .strip();

/** 记账路由依赖。 */
export interface ExpenseRouteDeps extends ExpenseServiceDeps {
  /** 成员仓储（解析当前成员 id）。 */
  members: MemberRepository;
}

/**
 * 创建记账域路由。
 *
 * @param deps 依赖。
 * @param rbac RBAC 依赖。
 * @returns Express Router。
 */
export function createExpensesRouter(deps: ExpenseRouteDeps, rbac: RbacDeps): Router {
  const router = Router();

  /** 解析当前用户在计划内的成员 id。 */
  const resolveMemberId = async (req: Request): Promise<string> => {
    const planId = String(req.params['planId']);
    const member = await deps.members.findByPlanAndUser(planId, req.user!.id);
    if (!member) throw AppError.forbidden({ capability: 'plan:membership' }, '你不是该旅行的成员');
    return member.member_id;
  };

  // E06 汇总（先注册，避免被 /expenses/:expenseId 抢走）
  router.get(
    '/:planId/expenses/summary',
    requireAuth(rbac),
    requireCapability(rbac, 'expense:team_summary'),
    async (req: Request, res: Response) => {
      const group = summaryQuerySchema.parse(req.query)['group'];
      const memberId = await resolveMemberId(req);
      const result = await summarize(deps, String(req.params['planId']), req.planRole!, memberId, group);
      res.status(200).json(result);
    },
  );

  // E08 我的账目
  router.get(
    '/:planId/expenses/mine',
    requireAuth(rbac),
    requireCapability(rbac, 'settlement:self'),
    async (req: Request, res: Response) => {
      const memberId = await resolveMemberId(req);
      const result = await getMine(deps, String(req.params['planId']), memberId);
      res.status(200).json(result);
    },
  );

  // E01 账单列表
  router.get(
    '/:planId/expenses',
    requireAuth(rbac),
    requireCapability(rbac, 'expense:create'),
    async (req: Request, res: Response) => {
      const filters = listQuerySchema.parse(req.query) as ExpenseFilters;
      const memberId = await resolveMemberId(req);
      const items = await listExpenses(deps, String(req.params['planId']), req.planRole!, memberId, filters);
      res.status(200).json(items);
    },
  );

  // E02 新建账单
  router.post(
    '/:planId/expenses',
    requireAuth(rbac),
    requireCapability(rbac, 'expense:create'),
    validateBody(createExpenseSchema),
    async (req: Request, res: Response) => {
      const body = req.body as z.infer<typeof createExpenseSchema>;
      const memberId = await resolveMemberId(req);
      const payer = await deps.members.findByPlanAndMember(String(req.params['planId']), body.payer_id);
      if (!payer || payer.status !== 'active') {
        throw AppError.validation({ fields: { payer_id: '付款人必须是该计划的有效成员' } }, '付款人无效');
      }
      const result = await createExpense(deps, String(req.params['planId']), memberId, body);
      res.status(201).json(result);
    },
  );

  // E03 编辑账单
  router.patch(
    '/:planId/expenses/:expenseId',
    requireAuth(rbac),
    requireCapability(rbac, 'expense:update'),
    validateBody(updateExpenseSchema),
    async (req: Request, res: Response) => {
      const body = req.body as z.infer<typeof updateExpenseSchema>;
      const { revision, ...patch } = body;
      const memberId = await resolveMemberId(req);
      const result = await updateExpense(
        deps,
        String(req.params['planId']),
        req.planRole!,
        memberId,
        String(req.params['expenseId']),
        patch as Record<string, unknown>,
        revision ?? null,
      );
      res.status(200).json(result);
    },
  );

  // E04 删除账单（软删除）
  router.delete(
    '/:planId/expenses/:expenseId',
    requireAuth(rbac),
    requireCapability(rbac, 'expense:delete'),
    async (req: Request, res: Response) => {
      const memberId = await resolveMemberId(req);
      await deleteExpense(deps, String(req.params['planId']), req.planRole!, memberId, String(req.params['expenseId']));
      res.status(204).end();
    },
  );

  // E05 恢复账单
  router.post(
    '/:planId/expenses/:expenseId/restore',
    requireAuth(rbac),
    requireCapability(rbac, 'expense:delete'),
    async (req: Request, res: Response) => {
      const memberId = await resolveMemberId(req);
      const result = await restoreExpense(
        deps,
        String(req.params['planId']),
        req.planRole!,
        memberId,
        String(req.params['expenseId']),
      );
      res.status(200).json(result);
    },
  );

  // E07 结算
  router.get(
    '/:planId/settlement',
    requireAuth(rbac),
    requireCapability(rbac, 'settlement:self'),
    async (req: Request, res: Response) => {
      const memberId = await resolveMemberId(req);
      const result = await getSettlement(deps, String(req.params['planId']), req.planRole!, memberId);
      res.status(200).json(result);
    },
  );

  return router;
}
