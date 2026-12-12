/**
 * 票据域路由（R01–R02）。
 *
 * | # | 方法 | 路径 | 权限 |
 * |---|---|---|---|
 * | R01 | POST | `/api/plans/:planId/receipts` | C05（multipart，≤5MB，≤3 张/笔） |
 * | R02 | GET | `/api/receipts/:receiptId` | 需登录（分享永不返回票据 URL） |
 */
import { createReadStream } from 'node:fs';
import { statSync } from 'node:fs';

import { Router, type Request, type Response } from 'express';
import multer from 'multer';

import { requireAuth } from '../../middleware/auth.js';
import { requireCapability, type RbacDeps } from '../../middleware/rbac.js';
import { AppError } from '../../lib/errors.js';
import type { MemberRepository } from '../members/repository.js';
import type { ReceiptServiceDeps } from './service.js';
import { readReceipt, saveReceipt } from './service.js';

/** 允许的票据 MIME 类型。 */
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf']);

/** 票据路由依赖。 */
export interface ReceiptRouteDeps extends ReceiptServiceDeps {
  /** 成员仓储。 */
  memberRepo: MemberRepository;
}

/**
 * 创建票据域路由。
 *
 * @param deps 依赖。
 * @param rbac RBAC 依赖。
 * @returns Express Router。
 */
export function createReceiptsRouter(deps: ReceiptRouteDeps, rbac: RbacDeps): Router {
  const router = Router();

  const upload = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => {
        cb(null, `${deps.dataDir}/uploads`);
      },
      filename: (_req, file, cb) => {
        const ext = file.originalname.includes('.') ? file.originalname.slice(file.originalname.lastIndexOf('.')) : '';
        cb(null, `${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`);
      },
    }),
    limits: { fileSize: 5 * 1024 * 1024, files: 3 },
    fileFilter: (_req, file, cb) => {
      if (!ALLOWED_MIME.has(file.mimetype)) {
        cb(new AppError(400, 'VALIDATION_FAILED', { mime: file.mimetype }, '不支持的票据文件类型'));
        return;
      }
      cb(null, true);
    },
  });

  // R01 上传票据
  router.post(
    '/plans/:planId/receipts',
    requireAuth(rbac),
    requireCapability(rbac, 'expense:create'),
    upload.array('files', 3),
    async (req: Request, res: Response) => {
      const files = (req.files as Express.Multer.File[] | undefined) ?? [];
      if (files.length === 0) {
        throw AppError.validation({ files: '至少上传一个文件' }, '至少上传一个票据文件');
      }
      const member = await deps.memberRepo.findByPlanAndUser(String(req.params['planId']), req.user!.id);
      if (!member) throw AppError.forbidden({ capability: 'plan:membership' }, '你不是该旅行的成员');

      const expenseId = typeof req.body?.['expense_id'] === 'string' ? req.body['expense_id'] : null;
      const created = [];
      for (const file of files) {
        created.push(
          await saveReceipt(
            deps,
            String(req.params['planId']),
            member.member_id,
            { originalname: file.originalname, mimetype: file.mimetype, size: file.size, path: file.path },
            expenseId,
          ),
        );
      }
      res.status(201).json(expenseId ? created[0] : created);
    },
  );

  // R02 下载票据（**必须登录**）
  router.get(
    '/receipts/:receiptId',
    requireAuth(rbac),
    async (req: Request, res: Response) => {
      const receipt = await readReceipt(deps, String(req.params['receiptId']), req.user!.id);
      let size = receipt.size_bytes ?? 0;
      try {
        size = statSync(receipt.storage_path).size;
      } catch {
        throw AppError.notFound('票据文件已丢失');
      }
      res.setHeader('Content-Type', receipt.mime ?? 'application/octet-stream');
      res.setHeader('Content-Length', String(size));
      res.setHeader('Content-Disposition', `inline; filename="${receipt.id}"`);
      createReadStream(receipt.storage_path).pipe(res);
    },
  );

  return router;
}
