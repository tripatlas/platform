/**
 * 行程域服务（I01–I06）。
 *
 * 【行程域 ≠ 记账域】导入只覆盖行程域；账单永不被导入影响（上传 HTML 与 App 数据的双向同步（谁是真源））。
 * 【幂等】I03 接受 `client_mutation_id`，重复提交返回首次结果。
 */
import { CONTRACT_VERSION, RENDERER_VERSION } from '@tripatlas/shared';
import { derivePhasesForTrip } from '@tripatlas/shared/parser';
import type { Phase, TripData } from '@tripatlas/shared';

import type { Database } from '../../db/driver/types.js';
import { canonicalJson } from '../../lib/canonical.js';
import { sha256 } from '../../lib/crypto.js';
import { AppError } from '../../lib/errors.js';
import { findIdempotentResult, recordIdempotentResult } from '../../lib/idempotency.js';
import { newId, nowIso } from '../../lib/ids.js';
import type { Logger } from '../../logger.js';
import type { PlanRepository } from '../plans/repository.js';
import { ItineraryRepository, type ItineraryVersionRow } from './repository.js';

/** 行程服务依赖。 */
export interface ItineraryServiceDeps {
  /** 数据库句柄。 */
  db: Database;
  /** 行程仓储。 */
  itinerary: ItineraryRepository;
  /** 计划仓储。 */
  plans: PlanRepository;
  /** 日志器。 */
  logger: Logger;
}

/** 行程版本摘要。 */
export interface ItineraryVersionSummary {
  id: string;
  version_no: number;
  source: string;
  import_level: string | null;
  fingerprint: string;
  contract_version: string;
  renderer_version: string;
  is_active: boolean;
  created_by: string | null;
  created_at: string;
}

/** 行程版本详情。 */
export interface ItineraryVersionView extends ItineraryVersionSummary {
  data: TripData | Record<string, unknown>;
  phases: Phase[];
  import_report: unknown;
}

/** 行程读取结果（I01）。 */
export interface ItineraryView {
  versions: ItineraryVersionSummary[];
  active: ItineraryVersionSummary | null;
  data: TripData | Record<string, unknown> | null;
  phases: Phase[];
}

/**
 * 记账域字段黑名单 —— 出现在导入载荷里时**剥离**并记录 `UNKNOWN_FIELD_IGNORED`，
 * 而不是直接拒绝整个导入（服务端接口清单「I03 的入参」说明）。
 */
export const LEDGER_DOMAIN_FIELDS: ReadonlySet<string> = new Set([
  'amount',
  'amount_cny',
  'balances',
  'due',
  'expenses',
  'members',
  'net',
  'paid',
  'payer',
  'payer_id',
  'participants',
  'receipts',
  'settlement',
  'settlements',
  'shares',
  'split_mode',
  'transfers',
]);

/** 行程摘要化。 */
function toSummary(row: ItineraryVersionRow): ItineraryVersionSummary {
  return {
    id: row.id,
    version_no: row.version_no,
    source: row.source,
    import_level: row.import_level,
    fingerprint: row.fingerprint,
    contract_version: row.contract_version,
    renderer_version: row.renderer_version,
    is_active: row.is_active === 1,
    created_by: row.created_by,
    created_at: row.created_at,
  };
}

/** 安全解析 JSON。 */
function parseJson<T>(text: string | null | undefined, fallback: T): T {
  if (!text) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

/**
 * 读取行程（I01）。
 *
 * @param deps 依赖。
 * @param planId 计划 id。
 */
export async function getItinerary(deps: ItineraryServiceDeps, planId: string): Promise<ItineraryView> {
  const rows = await deps.itinerary.listByPlan(planId);
  const versions = rows.map(toSummary);
  const activeRow = rows.find((row) => row.is_active === 1);
  return {
    versions,
    active: activeRow ? toSummary(activeRow) : null,
    data: activeRow ? parseJson<Record<string, unknown>>(activeRow.data_json, {}) : null,
    phases: activeRow ? parseJson<Phase[]>(activeRow.phases_json, []) : [],
  };
}

/**
 * 读取指定版本（I02）。
 *
 * @param deps 依赖。
 * @param planId 计划 id。
 * @param versionId 版本 id。
 */
export async function getVersion(
  deps: ItineraryServiceDeps,
  planId: string,
  versionId: string,
): Promise<ItineraryVersionView> {
  const row = await deps.itinerary.findByPlanAndId(planId, versionId);
  if (!row) throw AppError.notFound('行程版本不存在');
  return {
    ...toSummary(row),
    data: parseJson<Record<string, unknown>>(row.data_json, {}),
    phases: parseJson<Phase[]>(row.phases_json, []),
    import_report: parseJson<unknown>(row.import_report_json, null),
  };
}

/**
 * 创建行程版本（I03）。
 *
 * @param deps 依赖。
 * @param planId 计划 id。
 * @param userId 操作者。
 * @param input 入参。
 */
export async function createVersion(
  deps: ItineraryServiceDeps,
  planId: string,
  userId: string,
  input: {
    payload: Record<string, unknown>;
    source?: string;
    import_level?: string | null;
    import_report?: unknown;
    client_mutation_id?: string;
  },
): Promise<ItineraryVersionView> {
  const payload = input.payload;
  const unknownFields = Object.keys(payload).filter((key) => !isKnownTripField(key));

  // 未知字段里若混入了记账域字段 → 剥离并记录；其余未知字段 → 严格拒绝。
  const ledgerFields = unknownFields.filter((key) => LEDGER_DOMAIN_FIELDS.has(key));
  const fatalFields = unknownFields.filter((key) => !LEDGER_DOMAIN_FIELDS.has(key));
  if (fatalFields.length > 0) {
    throw AppError.validation(
      { unknown_fields: fatalFields },
      `导入载荷包含未知字段：${fatalFields.join(', ')}`,
    );
  }

  const sanitized: Record<string, unknown> = { ...payload };
  for (const key of ledgerFields) delete sanitized[key];

  const data = sanitized as unknown as TripData;
  const phases = safeDerivePhases(data);
  const fingerprint = `sha256:${sha256(canonicalJson(sanitized))}`;

  const reportInput =
    typeof input.import_report === 'object' && input.import_report !== null
      ? (input.import_report as Record<string, unknown>)
      : {};
  const existingIssues = Array.isArray(reportInput['issues']) ? (reportInput['issues'] as unknown[]) : [];
  const importReport: Record<string, unknown> = {
    ...reportInput,
    issues: [
      ...existingIssues,
      ...(ledgerFields.length > 0 ? [{ code: 'UNKNOWN_FIELD_IGNORED', fields: ledgerFields }] : []),
    ],
  };

  const versionId = newId('itin');
  const createdAt = nowIso();

  const result = await deps.db.transaction(async (tx) => {
    if (input.client_mutation_id) {
      // 幂等：命中已执行的键 → 直接返回首次执行的结果，不重复创建。
      const existing = await findIdempotentResult(tx, input.client_mutation_id);
      if (existing) return existing;
    }
    const versionNo = await deps.itinerary.nextVersionNo(planId);
    await deps.itinerary.create({
      id: versionId,
      planId,
      versionNo,
      dataJson: JSON.stringify(sanitized),
      phasesJson: JSON.stringify(phases),
      fingerprint,
      contractVersion: typeof sanitized['contract_version'] === 'string' ? (sanitized['contract_version'] as string) : CONTRACT_VERSION,
      rendererVersion: typeof sanitized['renderer_version'] === 'string' ? (sanitized['renderer_version'] as string) : RENDERER_VERSION,
      source: input.source ?? 'import',
      importLevel: input.import_level ?? null,
      importReportJson: JSON.stringify(importReport),
      createdBy: userId,
      createdAt,
      isActive: false,
    });
    if (input.client_mutation_id) {
      await recordIdempotentResult(tx, input.client_mutation_id, userId, planId, versionId);
    }
    return versionId;
  });

  const resolvedId = result ?? versionId;
  const row = await deps.itinerary.findByPlanAndId(planId, resolvedId);
  if (!row) throw AppError.notFound('行程版本不存在');
  return {
    ...toSummary(row),
    data: parseJson<Record<string, unknown>>(row.data_json, {}),
    phases: parseJson<Phase[]>(row.phases_json, []),
    import_report: parseJson<unknown>(row.import_report_json, null),
  };
}

/**
 * 激活某个版本（I04）。
 *
 * @param deps 依赖。
 * @param planId 计划 id。
 * @param versionId 版本 id。
 */
export async function activateVersion(
  deps: ItineraryServiceDeps,
  planId: string,
  versionId: string,
): Promise<ItineraryVersionView> {
  const row = await deps.itinerary.findByPlanAndId(planId, versionId);
  if (!row) throw AppError.notFound('行程版本不存在');

  await deps.db.transaction(async (tx) => {
    await deps.itinerary.clearActive(planId);
    await deps.itinerary.markActive(versionId);
    await tx.exec('UPDATE plans SET active_version_id = ?, updated_at = ? WHERE id = ?', [versionId, nowIso(), planId]);
  });

  const updated = await deps.itinerary.findByPlanAndId(planId, versionId);
  if (!updated) throw AppError.notFound('行程版本不存在');
  return {
    ...toSummary(updated),
    data: parseJson<Record<string, unknown>>(updated.data_json, {}),
    phases: parseJson<Phase[]>(updated.phases_json, []),
    import_report: parseJson<unknown>(updated.import_report_json, null),
  };
}

/**
 * 删除版本（I05）。
 *
 * @param deps 依赖。
 * @param planId 计划 id。
 * @param versionId 版本 id。
 */
export async function deleteVersion(deps: ItineraryServiceDeps, planId: string, versionId: string): Promise<void> {
  const row = await deps.itinerary.findByPlanAndId(planId, versionId);
  if (!row) return; // 幂等：不存在即视为已删除
  await deps.db.transaction(async (tx) => {
    await deps.itinerary.delete(versionId);
    await tx.exec('UPDATE plans SET active_version_id = NULL, updated_at = ? WHERE id = ? AND active_version_id = ?', [
      nowIso(),
      planId,
      versionId,
    ]);
  });
}

/**
 * 覆盖阶段定义（I06，乐观锁）。
 *
 * @param deps 依赖。
 * @param planId 计划 id。
 * @param phases 阶段数组。
 * @param revision 乐观锁版本。
 */
export async function setPhases(
  deps: ItineraryServiceDeps,
  planId: string,
  phases: Phase[],
  revision: number | null,
): Promise<Phase[]> {
  const active = await deps.itinerary.findActive(planId);
  if (!active) throw AppError.notFound('当前计划没有生效的行程版本，无法设置阶段');

  const ok = await deps.itinerary.bumpPlanRevision(planId, revision);
  if (!ok) {
    const plan = await deps.plans.findById(planId);
    throw AppError.conflict(
      { reason: 'revision_mismatch', expected_revision: revision, server_revision: plan?.revision ?? null },
      '计划已被他人修改，请合并后再提交',
    );
  }
  await deps.itinerary.updatePhases(active.id, JSON.stringify(phases));
  return phases;
}

/** 行程载荷的合法顶层字段白名单。 */
const TRIP_TOP_LEVEL_FIELDS: ReadonlySet<string> = new Set([
  'contract_version',
  'renderer_version',
  'title',
  'subtitle',
  'meta',
  'overview',
  'stays',
  'reminders',
  'days',
  'places',
  'place_infos',
  'ratings',
  'meals',
  'segments',
  'transit_details',
  'budget_items',
]);

/** 判断字段是否为行程域合法顶层字段。 */
function isKnownTripField(key: string): boolean {
  return TRIP_TOP_LEVEL_FIELDS.has(key);
}

/** 安全推导阶段（数据不完整时降级为空数组，不让导入整体失败）。 */
function safeDerivePhases(data: TripData): Phase[] {
  try {
    return derivePhasesForTrip(data);
  } catch {
    return [];
  }
}
