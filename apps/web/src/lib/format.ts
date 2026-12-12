/**
 * 通用工具函数（展示层）。
 * ---------------------------------------------------------------
 * **金额计算一律走 `@tripatlas/shared/money`**，本文件只做「格式化」，
 * 不做任何加减乘除，避免在前端重新实现业务口径。
 */

import { formatCents, formatYuan } from '@tripatlas/shared/money';

// 纯函数本体在共享包；这里保留 Web 的既有函数名，避免大面积改调用点。
export { newId, percentText, truncate } from '@tripatlas/shared/format';

/** 分 → 展示文本（¥1,234.56）。 */
export function money(cents: number): string {
  return formatCents(cents);
}

/** 元 → 展示文本（¥1,234）。 */
export function yuan(value: number): string {
  return formatYuan(value);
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
