/**
 * QA 独立复核 · 分享隔离的**递归深度**（主理人追加的深挖项 1）。
 * ---------------------------------------------------------------
 * 主理人要求：除了账单字段，还要查「成员姓名、联系方式、备注、票据路径」
 * 有没有可能从分享 DTO 里漏出去。
 *
 * 【本文件查出一个真实缺陷】
 *   BUG-09：「包含备注」开关**无效** —— `includeNotes=false` 时，
 *          行程日的 `note` 仍被原样写进分享响应（9 天备注全部泄漏）。
 *   根因：src/data/publicDto.ts 的 `buildPublicPlanDto` 只把 includeNotes
 *          反射到 `public_meta.include_notes`，而 `itinerary.days` 是
 *          `trip.days` 的**原样引用**，从未按开关剥离 `note`。
 *   影响：src/pages/TeamTab.tsx 的「包含备注」勾选框形同虚设 ——
 *          用户取消勾选后备注照样对外可见。
 */

import { describe, expect, it, vi } from 'vitest';

/**
 * 【超时上限】本文件部分用例会渲染完整页面 + 读写 IndexedDB，
 * 在 CI 满负载下可能超过 vitest 默认的单用例 5 秒上限而被误判为失败
 * （实测在并行负载下会出现整片 `timed out in 5000ms`，单独重跑则全绿）。
 *
 * 这里在**模块级**放宽到 30s —— 只影响本文件。
 * ⚠️ 两点注意：
 *  1. 必须在**模块级**（文件顶部）调用才有效：模块级调用发生在 collection 阶段，
 *     早于任务创建；而放进 `beforeEach` 就太晚了（任务已全部创建完）。
 *  2. **同步**用例体永远无法被超时打断（事件循环被阻塞）——
 *     用同步探针验证「超时是否生效」会得到假阴性，判断机制要用带 `await` 的异步用例。
 *
 * 配置层 `vite.config.ts` 里另有一层项目级 30s 兜底（全仓生效），两者语义一致、不冲突。
 */
vi.setConfig({ testTimeout: 30000, hookTimeout: 30000 });


import { migrateLegacy } from '@tripatlas/shared/migrate';
import { derivePhases, deriveStayBases } from '@tripatlas/shared/phase';
import type { LegacyBundle } from '@tripatlas/shared/migrate';
import type { Member } from '@tripatlas/shared/types';
import { buildPublicPlanDto } from '../../src/data/publicDto';

/* ── 参考样例（路径不写死，文件名可能被上游改） ── */

const fixtureModules = import.meta.glob('../../src/data/fixtures/*.json', { eager: true });
const fixturePaths = Object.keys(fixtureModules).sort();
if (fixturePaths.length !== 1) {
  throw new Error(`src/data/fixtures/ 下应恰好 1 个参考样例，实际 ${fixturePaths.length} 个`);
}
const fixtureModule = fixtureModules[fixturePaths[0] as string] as
  | { default?: unknown }
  | undefined;
const legacy = (fixtureModule && 'default' in fixtureModule
  ? fixtureModule.default
  : fixtureModule) as LegacyBundle;

const trip = migrateLegacy(legacy, { travelers: 3, title: '参考行程' });
const phases = derivePhases(deriveStayBases(trip), trip.days);

const MEMBERS: Member[] = [
  {
    id: 'mem_a',
    user_id: 'u_a',
    plan_id: 'plan_x',
    display_name: '成员甲',
    role: 'owner',
    contact: 'phone',
    joined_at: '2027-01-01T00:00:00.000Z',
    status: 'active',
  },
  {
    id: 'mem_b',
    user_id: 'u_b',
    plan_id: 'plan_x',
    display_name: '成员乙',
    role: 'participant',
    contact: 'email',
    joined_at: '2027-01-01T00:00:00.000Z',
    status: 'active',
  },
];

/** 构造 DTO。 */
function build(includeNotes: boolean): ReturnType<typeof buildPublicPlanDto> {
  return buildPublicPlanDto({
    shareId: 'share_depth_1',
    includeBudget: true,
    showMembers: true,
    includeNotes,
    trip,
    phases,
    members: MEMBERS,
    generatedAt: '2027-01-01T00:00:00.000Z',
  });
}

/** 递归收集所有字符串值。 */
function allStrings(node: unknown, acc: string[] = []): string[] {
  if (node === null || node === undefined) return acc;
  if (Array.isArray(node)) {
    for (const item of node) allStrings(item, acc);
    return acc;
  }
  if (typeof node === 'object') {
    for (const value of Object.values(node as Record<string, unknown>)) {
      allStrings(value, acc);
    }
    return acc;
  }
  if (typeof node === 'string') acc.push(node);
  return acc;
}

describe('QA · 分享隔离 · 备注开关（BUG-09）', () => {
  it('参考样例里确实存在行程日备注（否则这条断言会空过）', () => {
    const notes = trip.days.map((day) => day.note).filter(Boolean);
    expect(notes.length).toBeGreaterThan(0);
  });

  it('includeNotes = false 时，分享响应里不应出现任何行程日备注', () => {
    const dto = build(false);
    expect(dto.public_meta.include_notes).toBe(false);

    // 收集样例里全部备注文本
    const noteTexts = trip.days.map((day) => day.note ?? '').filter(Boolean);

    // 1) 结构层：itinerary.days 里不该再有 note 键
    for (const day of dto.itinerary.days) {
      expect(
        'note' in day,
        `行程日 ${day.day_no} 仍带有 note 字段 —— 「包含备注」开关未生效`,
      ).toBe(false);
    }

    // 1b) 结构层：预算项里的 note 同样是备注类字段，也必须被剔除
    for (const item of dto.budget_items ?? []) {
      expect(
        'note' in item,
        `预算项「${item.item}」仍带有 note 字段 —— 「包含备注」开关未生效`,
      ).toBe(false);
    }

    // 2) 值层：一条备注文本都不许出现在整个 DTO 的任何字符串值里
    const blob = allStrings(dto).join('\n');
    for (const text of noteTexts) {
      expect(
        blob.includes(text),
        `备注文本泄漏进分享响应：「${text.slice(0, 24)}…」——「包含备注」开关未生效`,
      ).toBe(false);
    }
  });

  it('对照：预算项里的 note 也属于备注类字段，关闭开关后同样必须消失', () => {
    const budgetNotes = trip.budget_items
      .map((item) => item.note)
      .filter((note): note is string => Boolean(note));
    expect(budgetNotes.length, '参考样例里应当存在带 note 的预算项').toBeGreaterThan(0);

    const dto = build(false);
    const blob = allStrings(dto).join('\n');
    for (const note of budgetNotes) {
      expect(
        blob.includes(note),
        `预算项备注泄漏进分享响应：「${note.slice(0, 24)}…」`,
      ).toBe(false);
    }
  });

  it('对照组：includeNotes = true 时备注应当保留', () => {
    const dto = build(true);
    expect(dto.public_meta.include_notes).toBe(true);
    const notes = dto.itinerary.days.map((day) => day.note).filter(Boolean);
    expect(notes.length).toBeGreaterThan(0);
  });
});

describe('QA · 分享隔离 · 联系方式 / 票据路径 / 成员角色', () => {
  const dto = build(true);

  it('成员联系方式（contact / phone / email）的值不出现在分享响应里', () => {
    const blob = allStrings(dto).join('\n');
    for (const forbidden of ['phone', 'email', 'none']) {
      // 'none' 是 contact 的合法枚举值；若 DTO 里有 contact 字段就一定会出现
      expect(blob.includes(forbidden), `分享响应里出现了联系方式取值「${forbidden}」`).toBe(false);
    }
  });

  it('成员 id / user_id 不出现在分享响应里', () => {
    const blob = allStrings(dto).join('\n');
    for (const member of MEMBERS) {
      expect(blob.includes(member.id), `成员 id 泄漏：${member.id}`).toBe(false);
      expect(blob.includes(member.user_id), `平台用户 id 泄漏：${member.user_id}`).toBe(false);
    }
  });

  it('成员角色（role）不出现在分享响应里', () => {
    const blob = allStrings(dto).join('\n');
    for (const role of ['owner', 'admin', 'participant']) {
      expect(blob.includes(role), `成员角色泄漏：${role}`).toBe(false);
    }
  });

  it('票据路径（receipts）不出现在分享响应里 —— 递归键名扫描', () => {
    const hits: string[] = [];
    const walk = (node: unknown, path: string): void => {
      if (node === null || node === undefined) return;
      if (Array.isArray(node)) {
        node.forEach((item, index) => walk(item, `${path}[${index}]`));
        return;
      }
      if (typeof node === 'object') {
        for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
          if (/receipt|invoice|attachment|file_path|local_path/i.test(key)) {
            hits.push(`${path}.${key}`);
          }
          walk(value, `${path}.${key}`);
        }
      }
    };
    walk(dto, '');
    expect(hits).toEqual([]);
  });

  it('分享响应里不存在任何「分摊份额 / 付款人 / 结算」类字段', () => {
    // 用**精确键名**而不是正则 —— `public_meta.share_id`（分享链接 id）是合法字段，
    // 不能被 `share` 前缀误伤。
    const FORBIDDEN_KEYS = new Set([
      'shares',
      'payer',
      'payer_id',
      'due',
      'paid',
      'net',
      'settlement',
      'transfers',
      'balance',
      'balances',
      'expenses',
    ]);
    const hits: string[] = [];
    const walk = (node: unknown, path: string): void => {
      if (node === null || node === undefined) return;
      if (Array.isArray(node)) {
        node.forEach((item, index) => walk(item, `${path}[${index}]`));
        return;
      }
      if (typeof node === 'object') {
        for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
          if (FORBIDDEN_KEYS.has(key)) hits.push(`${path}.${key}`);
          walk(value, `${path}.${key}`);
        }
      }
    };
    walk(dto, '');
    expect(hits).toEqual([]);
  });
});
