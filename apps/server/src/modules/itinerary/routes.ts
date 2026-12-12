/**
 * 行程域路由（I01–I06 + I06 阶段覆盖）。
 *
 * | # | 方法 | 路径 | 权限 | 幂等 |
 * |---|---|---|---|---|
 * | I01 | GET | `/api/plans/:planId/itinerary` | C01 | 是 |
 * | I02 | GET | `/api/plans/:planId/itinerary/versions/:versionId` | C01 | 是 |
 * | I03 | POST | `/api/plans/:planId/itinerary/versions` | C03 | 幂等键 `client_mutation_id` |
 * | I04 | POST | `/api/plans/:planId/itinerary/versions/:versionId/activate` | C03 | 是 |
 * | I05 | DELETE | `/api/plans/:planId/itinerary/versions/:versionId` | C03 | 是 |
 * | I06 | PUT | `/api/plans/:planId/phases` | C03 | revision 乐观锁 |
 */
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';

import { requireAuth } from '../../middleware/auth.js';
import { requireCapability, type RbacDeps } from '../../middleware/rbac.js';
import { validateBody } from '../../middleware/validate.js';
import type { ItineraryServiceDeps } from './service.js';
import {
  activateVersion,
  createVersion,
  deleteVersion,
  getItinerary,
  getVersion,
  setPhases,
} from './service.js';

/** 阶段 schema（与 `@tripatlas/shared` 的 `Phase` 对齐）。 */
const phaseSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    city: z.string().optional(),
    start_day_no: z.number().int().min(1),
    end_day_no: z.number().int().min(1),
    nights: z.number().int().min(0).optional(),
    source: z.enum(['auto_derived', 'manual']),
    budget_total_low: z.number().optional(),
    budget_total_high: z.number().optional(),
  })
  .strict();

/** 创建版本 schema（I03）。 */
const createVersionSchema = z
  .object({
    payload: z.record(z.unknown()),
    source: z.enum(['import', 'manual', 'legacy']).optional(),
    import_level: z.enum(['L0', 'L1', 'L2']).optional(),
    import_report: z.record(z.unknown()).optional(),
    client_mutation_id: z.string().trim().min(1).max(128).optional(),
  })
  .strict();

/** 阶段覆盖 schema（I06）。 */
const phasesSchema = z
  .object({
    phases: z.array(phaseSchema),
    revision: z.number().int().min(0).optional(),
  })
  .strict();

/**
 * 创建行程域路由。
 *
 * @param deps 行程服务依赖。
 * @param rbac RBAC 依赖。
 * @returns Express Router。
 */
export function createItineraryRouter(deps: ItineraryServiceDeps, rbac: RbacDeps): Router {
  const router = Router();

  // I01 读取行程
  router.get(
    '/:planId/itinerary',
    requireAuth(rbac),
    requireCapability(rbac, 'itinerary:read'),
    async (req: Request, res: Response) => {
      const result = await getItinerary(deps, String(req.params['planId']));
      res.status(200).json(result);
    },
  );

  // I02 读取指定版本
  router.get(
    '/:planId/itinerary/versions/:versionId',
    requireAuth(rbac),
    requireCapability(rbac, 'itinerary:read'),
    async (req: Request, res: Response) => {
      const result = await getVersion(deps, String(req.params['planId']), String(req.params['versionId']));
      res.status(200).json(result);
    },
  );

  // I03 创建版本（幂等键）
  router.post(
    '/:planId/itinerary/versions',
    requireAuth(rbac),
    requireCapability(rbac, 'itinerary:write'),
    validateBody(createVersionSchema),
    async (req: Request, res: Response) => {
      const body = req.body as z.infer<typeof createVersionSchema>;
      const result = await createVersion(deps, String(req.params['planId']), req.user!.id, body);
      res.status(201).json(result);
    },
  );

  // I04 激活版本
  router.post(
    '/:planId/itinerary/versions/:versionId/activate',
    requireAuth(rbac),
    requireCapability(rbac, 'itinerary:write'),
    async (req: Request, res: Response) => {
      const result = await activateVersion(deps, String(req.params['planId']), String(req.params['versionId']));
      res.status(200).json(result);
    },
  );

  // I05 删除版本
  router.delete(
    '/:planId/itinerary/versions/:versionId',
    requireAuth(rbac),
    requireCapability(rbac, 'itinerary:write'),
    async (req: Request, res: Response) => {
      await deleteVersion(deps, String(req.params['planId']), String(req.params['versionId']));
      res.status(204).end();
    },
  );

  // I06 覆盖阶段
  router.put(
    '/:planId/phases',
    requireAuth(rbac),
    requireCapability(rbac, 'itinerary:write'),
    validateBody(phasesSchema),
    async (req: Request, res: Response) => {
      const body = req.body as z.infer<typeof phasesSchema>;
      const result = await setPhases(deps, String(req.params['planId']), body.phases, body.revision ?? null);
      res.status(200).json(result);
    },
  );

  return router;
}
