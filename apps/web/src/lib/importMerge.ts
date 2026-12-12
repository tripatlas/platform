/**
 * 导入合并规则（Web 适配层）。
 * ---------------------------------------------------------------
 * 规则本体在共享包 `@tripatlas/shared/merge`（**唯一实现**，App 端同一份），
 * 这里只做一件事：把平台的 `Plan` 实体适配成共享包的 `PlanBasics`。
 */

import { mergeImportedTrip as mergeShared, type ImportMergeResult } from '@tripatlas/shared/merge';
import type { TripData } from '@tripatlas/shared/types';
import type { Plan } from '../data/types';

export type { ImportMergeResult };

/**
 * 把导入的行程与计划基础资料合并（导入不覆盖计划资料）。
 *
 * @param plan 计划（基础资料真源）
 * @param trip 导入解析出的行程
 * @returns 合并后的行程 + 提示
 */
export function mergeImportedTrip(plan: Plan, trip: TripData): ImportMergeResult {
  return mergeShared(
    {
      title: plan.title,
      origin: plan.origin,
      destinations: plan.destinations,
      travelers: plan.travelers,
      ...(plan.date_from ? { date_from: plan.date_from } : {}),
      ...(plan.date_to ? { date_to: plan.date_to } : {}),
    },
    trip,
  );
}
