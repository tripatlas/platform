/**
 * 渲染器自包含辅助函数。
 * ---------------------------------------------------------------
 * 【重要约束】本文件中的函数会被**内联**进导出 HTML 的运行时脚本
 * （见 `../runtime.ts` 的 `Function.prototype.toString()` 机制），
 * 因此它们必须**不引用任何模块级外部标识符**，否则浏览器端会 ReferenceError。
 *
 * 判定方式：函数体里只允许出现参数、局部变量、以及同文件内定义的函数。
 */

import { formatYuan } from '../money/index.js';

/**
 * HTML 转义。
 * @param value 原始文本
 * @returns 转义后的文本（可安全放进标签内容或属性值）
 */
export function escapeHtml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export { formatYuan };

/**
 * 需要内联进运行时脚本的辅助函数清单。
 * 这些函数全部来自**单一实现**（`../money` 与本文件），浏览器端与 Node 端跑的是同一份代码。
 */
export const RUNTIME_HELPERS: ReadonlyArray<(...args: never[]) => unknown> = [
  escapeHtml,
  formatYuan,
] as const;
