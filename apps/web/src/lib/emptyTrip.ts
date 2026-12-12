/**
 * 空行程骨架（模板生成页用）。
 * ---------------------------------------------------------------
 * 「空白模板」= 一份**数据区为空**的契约包 —— 骨架、样式令牌、渲染器脚本
 * 全部来自共享包，AI 只需要填数据区。
 *
 * 【红线】这里**只构造空数据**，不实现任何业务规则；
 * 渲染与导出都由 `@tripatlas/shared` 完成。
 */

import { CONTRACT_VERSION, RENDERER_VERSION } from '@tripatlas/shared/contract';
import type { TripData } from '@tripatlas/shared/types';

/**
 * 构造一份空行程骨架。
 *
 * @param title 标题（模板预览用）
 * @returns 空 `TripData`
 */
export function buildEmptyTrip(title = '行程模板'): TripData {
  return {
    contract_version: CONTRACT_VERSION,
    renderer_version: RENDERER_VERSION,
    title,
    subtitle: '出发地 · 天数 · 日期范围',
    meta: {
      travelers: 1,
      origin: '',
      destinations: [],
      date_from: '',
      date_to: '',
      days: 0,
      nights: 0,
    },
    overview: { kpis: [], route: [], decisions: [] },
    stays: [],
    reminders: [],
    days: [],
    places: [],
    place_infos: {},
    ratings: {},
    meals: {},
    segments: [],
    transit_details: {},
    budget_items: [],
  };
}
