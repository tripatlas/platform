/**
 * 通用工具函数（展示层）。
 * ---------------------------------------------------------------
 * **金额计算一律走 `@tripatlas/shared/money`**，本文件只做「格式化」，
 * 不做任何加减乘除，避免在前端重新实现业务口径。
 */

import { formatCents, formatYuan } from '@tripatlas/shared/money';

/** 分 → 展示文本（¥1,234.56）。 */
export function money(cents: number): string {
  return formatCents(cents);
}

/** 元 → 展示文本（¥1,234）。 */
export function yuan(value: number): string {
  return formatYuan(value);
}

/** 生成一个本地唯一 id（不依赖 crypto.randomUUID，兼容非安全上下文）。 */
export function newId(prefix: string): string {
  const random = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${random}`;
}

/** 截断长文本。 */
export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - 1))}…`;
}

/** 百分比展示（0.931 → 93.1%）。 */
export function percentText(ratio: number): string {
  if (!Number.isFinite(ratio)) return '—';
  return `${(ratio * 100).toFixed(1)}%`;
}

/** 安全的除法（分母为 0 时返回 null，避免 NaN 泄漏到界面）。 */
export function safeRatio(numerator: number, denominator: number): number | null {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator === 0) {
    return null;
  }
  return numerator / denominator;
}

/** 深拷贝（结构化数据，无函数/循环引用）。 */
export function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
