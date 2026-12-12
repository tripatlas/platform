/**
 * 公开分享 DTO 构造器（**白名单**）。
 * ---------------------------------------------------------------
 * 【红线 · 分享数据的物理隔离】
 * 分享响应**只含行程域**。本文件是**唯一**构造 `PublicPlanDTO` 的地方，
 * 规则：
 * 1. **逐字段挑选**，绝不 `...spread` 业务对象 —— 否则一个字段新增就可能
 *    把账单信息带进分享响应；
 * 2. 顶层字段集固定为 `{plan_public, itinerary, budget_items, public_meta}`；
 * 3. `budget_items` **仅当** `include_budget = true` 时出现，否则整个键不存在；
 * 4. 成员**只给昵称**（无 id / 无联系方式 / 无财务信息），且**仅当**
 *    `show_members = true` 时出现；
 * 5. 账单 / 结算 / 票据 / 联系方式**一律不出现**。
 *
 * 【开关自查表】每个开关都必须**真裁剪**，不能只把状态记进 `public_meta`：
 *
 * | 开关 | 作用对象 | 关闭时的裁剪方式 |
 * |---|---|---|
 * | `includeBudget` | `budget_items` | **整个键不存在** |
 * | `showMembers` | `plan_public.members` | **整个键不存在**（只含昵称，无 id / 无联系方式） |
 * | `includeNotes` | `days[].note`、`budget_items[].note` | **不产出 `note` 键**（不是空串 / undefined 占位） |
 *
 * 另有几类**行程内容本身**，不归「备注」开关管，刻意保留：
 * `places[].open_note`（营业时间）、`segments[].alert`（特别提醒）、
 * `ratings[].evidence` / `risk_flag`（口碑依据与风险标记）——
 * 它们是行程信息而非备注，裁掉会让分享内容失去意义。
 */

import type { Member, Phase, TripData } from '@tripatlas/shared/types';
import type { PublicPlanDTO } from './types';

/** 构造公开分享 DTO 的输入。 */
export interface PublicPlanInput {
  /** 分享链接 id。 */
  shareId: string;
  /** 是否包含预算估算。 */
  includeBudget: boolean;
  /** 是否显示同行人名单。 */
  showMembers: boolean;
  /** 是否包含备注。 */
  includeNotes: boolean;
  /** 行程数据（行程域）。 */
  trip: TripData;
  /** 派生阶段。 */
  phases: Phase[];
  /** 团队成员（**只取昵称**）。 */
  members: ReadonlyArray<Member>;
  /** 生成时间（ISO 8601）。 */
  generatedAt?: string;
}

/**
 * 构造公开分享 DTO。
 *
 * @param input 输入
 * @returns 公开分享 DTO
 */
export function buildPublicPlanDto(input: PublicPlanInput): PublicPlanDTO {
  const { trip } = input;
  return {
    plan_public: {
      title: trip.title,
      subtitle: trip.subtitle,
      meta: {
        headcount: trip.meta.travelers,
        origin: trip.meta.origin,
        destinations: [...trip.meta.destinations],
        ...(trip.meta.date_from ? { start_date: trip.meta.date_from } : {}),
        ...(trip.meta.date_to ? { end_date: trip.meta.date_to } : {}),
        days: trip.meta.days,
        nights: trip.meta.nights,
      },
      // ★ 成员只给昵称（无 id / 无联系方式 / 无财务信息）
      ...(input.showMembers
        ? {
            members: input.members.map((member) => ({
              display_name: member.display_name,
            })),
          }
        : {}),
    },
    itinerary: {
      contract_version: trip.contract_version,
      renderer_version: trip.renderer_version,
      title: trip.title,
      subtitle: trip.subtitle,
      meta: trip.meta,
      overview: trip.overview,
      stays: trip.stays,
      reminders: trip.reminders,
      // ★ 「包含备注」开关：关闭时**结构层**就不带 `note` 键（而不只是清空值），
      //   否则备注原文仍会随响应泄漏出去。
      days: input.includeNotes ? trip.days : withoutNotes(trip.days),
      places: trip.places,
      place_infos: trip.place_infos,
      ratings: trip.ratings,
      meals: trip.meals,
      segments: trip.segments,
      transit_details: trip.transit_details,
      phases: input.phases,
    },
    // ★ 仅当 include_budget = true 时才出现这个键
    ...(input.includeBudget
      ? {
          budget_items: input.includeNotes
            ? trip.budget_items
            : withoutNotes(trip.budget_items),
        }
      : {}),
    public_meta: {
      share_id: input.shareId,
      generated_at: input.generatedAt ?? new Date().toISOString(),
      includes_budget: input.includeBudget,
      show_members: input.showMembers,
      include_notes: input.includeNotes,
      renderer_version: trip.renderer_version,
      contract_version: trip.contract_version,
      read_only: true,
    },
  };
}

/**
 * 把公开分享 DTO 还原成可渲染的 `TripData`（供同源渲染器使用）。
 *
 * 预算估算取自 `budget_items`（分享开关关闭时为空数组 → 费用 Tab 显示「无数据」）。
 *
 * @param dto 公开分享 DTO
 * @returns 行程数据
 */
export function publicDtoToTrip(dto: PublicPlanDTO): TripData {
  const it = dto.itinerary;
  return {
    contract_version: it.contract_version,
    renderer_version: it.renderer_version,
    title: it.title,
    subtitle: it.subtitle,
    meta: it.meta,
    overview: it.overview,
    stays: it.stays,
    reminders: it.reminders,
    days: it.days,
    places: it.places,
    place_infos: it.place_infos,
    ratings: it.ratings,
    meals: it.meals,
    segments: it.segments,
    transit_details: it.transit_details,
    budget_items: dto.budget_items ?? [],
  };
}

/**
 * 按「包含备注」开关裁掉备注字段。
 *
 * 【为什么要结构层剔除而不只是清空值】分享响应里如果还留着 `note: ''`，
 * 键本身就说明「这里本来有备注」；而更关键的是 —— 清空值不等于不泄漏，
 * 任何遗漏都会把备注原文带进响应。因此这里直接**不产出该键**。
 *
 * 【纯数据变换】本函数不产生任何界面内容，只做字段裁剪，
 * 与「把行程内容用 React 重画一遍」是两回事。
 *
 * @param items 带备注字段的条目
 * @returns 裁掉备注后的新数组（原数组不被修改）
 */
function withoutNotes<T extends { note?: string }>(items: readonly T[]): T[] {
  const result: T[] = [];
  for (const item of items) {
    if (item.note === undefined) {
      result.push(item);
      continue;
    }
    const { note: _note, ...rest } = item;
    result.push(rest as T);
  }
  return result;
}
