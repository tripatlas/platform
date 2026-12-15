/**
 * AI 配置路由。
 *
 * | 方法 | 路径 | 权限 | 说明 |
 * |---|---|---|---|
 * | GET | `/api/me/ai-config` | 登录 | 个人配置（Key 只返回末四位提示） |
 * | PUT | `/api/me/ai-config` | 登录 | 保存个人配置（Key 缺省 = 保留旧 Key） |
 * | DELETE | `/api/me/ai-config` | 登录 | 删除个人配置 |
 * | POST | `/api/me/ai-config/test` | 登录 | 测试连通（可测未保存表单） |
 * | GET | `/api/admin/ai-config` | 超管 | 平台全局配置 |
 * | PUT | `/api/admin/ai-config` | 超管 | 保存平台配置（写审计） |
 * | DELETE | `/api/admin/ai-config` | 超管 | 清除平台配置（写审计） |
 * | POST | `/api/admin/ai-config/test` | 超管 | 测试平台配置（写审计） |
 */
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';

import { AI_PROTOCOLS } from '@tripatlas/shared/ai';

import { requireAuth } from '../../middleware/auth.js';
import { requireSuperAdmin } from '../../middleware/superAdmin.js';
import { validateBody } from '../../middleware/validate.js';
import type { RbacDeps } from '../../middleware/rbac.js';
import {
  deletePlatformConfig,
  deleteUserConfig,
  getPlatformConfigView,
  getUserConfigView,
  listPlatformModels,
  listUserModels,
  savePlatformConfig,
  saveUserConfig,
  testPlatformConfig,
  testUserConfig,
  type AiConfigActor,
  type AiSettingsDeps,
} from './settingsService.js';

/** 个人 / 平台公共配置 schema（`api_key` 省略或空串 = 保留已保存 Key）。 */
const aiConfigSchema = z
  .object({
    protocol: z.enum(AI_PROTOCOLS),
    base_url: z.string().trim().min(1, 'Base URL 必填').max(500),
    model: z.string().trim().min(1, '模型名称必填').max(200),
    api_key: z.string().trim().max(4096).optional(),
  })
  .strict();

/** 模型列表查询 schema（不需要已选模型）。 */
const aiModelsSchema = z
  .object({
    protocol: z.enum(AI_PROTOCOLS),
    base_url: z.string().trim().min(1, 'Base URL 必填').max(500),
    api_key: z.string().trim().max(4096).optional(),
  })
  .strict();

/** 平台配置 schema。 */
const platformAiConfigSchema = aiConfigSchema.extend({
  enabled: z.boolean(),
  daily_limit: z.number().int().min(1, '每日次数至少 1').max(100, '每日次数最多 100'),
  max_concurrency: z.number().int().min(1, '并发至少 1').max(5, '并发最多 5'),
});

/** 路由依赖。 */
export interface AiSettingsRouteDeps extends AiSettingsDeps, RbacDeps {}

/** 操作者上下文。 */
function actorOf(req: Request): AiConfigActor {
  return {
    userId: req.user!.id,
    platformRole: req.user!.platform_role,
    ip: req.ip ?? 'unknown',
    userAgent: req.header('user-agent') ?? null,
    requestId: req.requestId,
  };
}

/**
 * 创建 AI 配置路由。
 *
 * @param deps 依赖。
 */
export function createAiSettingsRouter(deps: AiSettingsRouteDeps): Router {
  const router = Router();
  const auth = requireAuth({ db: deps.db, users: deps.users, sessions: deps.sessions });
  const guard = requireSuperAdmin({ db: deps.db });

  /* ── 个人配置 ─────────────────────────────────────────── */

  router.get('/me/ai-config', auth, async (req: Request, res: Response) => {
    res.status(200).json(await getUserConfigView(deps, req.user!.id));
  });

  router.put('/me/ai-config', auth, validateBody(aiConfigSchema), async (req: Request, res: Response) => {
    const body = req.body as z.infer<typeof aiConfigSchema>;
    res.status(200).json(await saveUserConfig(deps, req.user!.id, body));
  });

  router.delete('/me/ai-config', auth, async (req: Request, res: Response) => {
    await deleteUserConfig(deps, req.user!.id);
    res.status(204).end();
  });

  router.post('/me/ai-config/test', auth, validateBody(aiConfigSchema), async (req: Request, res: Response) => {
    const body = req.body as z.infer<typeof aiConfigSchema>;
    res.status(200).json(await testUserConfig(deps, req.user!.id, body));
  });

  router.post('/me/ai-models', auth, validateBody(aiModelsSchema), async (req: Request, res: Response) => {
    const body = req.body as z.infer<typeof aiModelsSchema>;
    res.status(200).json(await listUserModels(deps, req.user!.id, body));
  });

  /* ── 平台全局配置 ─────────────────────────────────────── */

  router.get('/admin/ai-config', auth, guard, async (_req: Request, res: Response) => {
    res.status(200).json(await getPlatformConfigView(deps));
  });

  router.put(
    '/admin/ai-config',
    auth,
    guard,
    validateBody(platformAiConfigSchema),
    async (req: Request, res: Response) => {
      const body = req.body as z.infer<typeof platformAiConfigSchema>;
      res.status(200).json(await savePlatformConfig(deps, actorOf(req), body));
    },
  );

  router.delete('/admin/ai-config', auth, guard, async (req: Request, res: Response) => {
    await deletePlatformConfig(deps, actorOf(req));
    res.status(204).end();
  });

  router.post(
    '/admin/ai-config/test',
    auth,
    guard,
    validateBody(aiConfigSchema),
    async (req: Request, res: Response) => {
      const body = req.body as z.infer<typeof aiConfigSchema>;
      res.status(200).json(await testPlatformConfig(deps, actorOf(req), body));
    },
  );

  router.post(
    '/admin/ai-models',
    auth,
    guard,
    validateBody(aiModelsSchema),
    async (req: Request, res: Response) => {
      const body = req.body as z.infer<typeof aiModelsSchema>;
      res.status(200).json(await listPlatformModels(deps, body));
    },
  );

  return router;
}
