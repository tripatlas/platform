/**
 * 票据域服务（R01–R02）。
 *
 * 【分享永不返回票据 URL】分享 DTO 里没有任何票据字段，票据下载接口也**必须登录**。
 * 【本地磁盘】`data/uploads/` —— 生产化路径是对象存储（S3/COS）+ CDN。
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import type { Database } from '../../db/driver/types.js';
import { AppError } from '../../lib/errors.js';
import { newId, nowIso } from '../../lib/ids.js';
import type { Logger } from '../../logger.js';
import type { MemberRepository } from '../members/repository.js';
import { ReceiptRepository, type ReceiptRow } from './repository.js';

/** 票据服务依赖。 */
export interface ReceiptServiceDeps {
  /** 数据库句柄。 */
  db: Database;
  /** 票据仓储。 */
  receipts: ReceiptRepository;
  /** 成员仓储（校验下载权限）。 */
  members: MemberRepository;
  /** 数据目录（票据落盘位置）。 */
  dataDir: string;
  /** 单笔账单允许的票据数量上限。 */
  maxReceiptsPerExpense?: number;
  /** 日志器。 */
  logger: Logger;
}

/** 票据视图。 */
export interface ReceiptView {
  id: string;
  plan_id: string;
  expense_id: string | null;
  mime: string | null;
  size_bytes: number | null;
  created_at: string;
  /** 下载路径（**仅登录用户**可见；分享面永不暴露）。 */
  url: string;
}

/**
 * 保存票据（R01）。
 *
 * @param deps 依赖。
 * @param planId 计划 id。
 * @param memberId 上传者成员 id。
 * @param file 上传文件。
 * @param expenseId 关联账单 id（可空）。
 */
export async function saveReceipt(
  deps: ReceiptServiceDeps,
  planId: string,
  memberId: string,
  file: { originalname: string; mimetype: string; size: number; path: string },
  expenseId: string | null,
): Promise<ReceiptView> {
  const uploadDir = join(deps.dataDir, 'uploads');
  mkdirSync(uploadDir, { recursive: true });

  if (expenseId) {
    const existing = await deps.receipts.listByPlan(planId);
    const forExpense = existing.filter((row) => row.expense_id === expenseId);
    const limit = deps.maxReceiptsPerExpense ?? 3;
    if (forExpense.length >= limit) {
      throw AppError.conflict({ reason: 'max_receipts_per_expense', limit }, `每笔账单最多 ${limit} 张票据`);
    }
  }

  const id = newId('rcpt');
  const createdAt = nowIso();
  const storagePath = file.path;

  await deps.receipts.create({
    id,
    planId,
    expenseId,
    storagePath,
    mime: file.mimetype,
    sizeBytes: file.size,
    createdAt,
  });

  if (expenseId) {
    const result = await deps.db.query<{ receipts_json: string | null }>(
      'SELECT receipts_json FROM expenses WHERE plan_id = ? AND id = ?',
      [planId, expenseId],
    );
    let current: string[] = [];
    try {
      const parsed = JSON.parse(result.rows[0]?.receipts_json ?? '[]') as unknown;
      if (Array.isArray(parsed)) current = parsed.filter((item): item is string => typeof item === 'string');
    } catch {
      current = [];
    }
    await deps.db.exec('UPDATE expenses SET receipts_json = ?, updated_at = ? WHERE plan_id = ? AND id = ?', [
      JSON.stringify([...current, id]),
      createdAt,
      planId,
      expenseId,
    ]);
  }

  return {
    id,
    plan_id: planId,
    expense_id: expenseId,
    mime: file.mimetype,
    size_bytes: file.size,
    created_at: createdAt,
    url: `/api/receipts/${id}`,
  };
}

/**
 * 读取票据（R02）—— **必须登录**，且必须是该计划的成员。
 *
 * @param deps 依赖。
 * @param receiptId 票据 id。
 * @param userId 当前用户。
 */
export async function readReceipt(
  deps: ReceiptServiceDeps,
  receiptId: string,
  userId: string,
): Promise<ReceiptRow> {
  const receipt = await deps.receipts.findById(receiptId);
  if (!receipt) throw AppError.notFound('票据不存在');
  const member = await deps.members.findByPlanAndUser(receipt.plan_id, userId);
  if (!member) throw AppError.forbidden({ capability: 'receipt:read' }, '你不是该旅行的成员');
  return receipt;
}
