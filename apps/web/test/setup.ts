/**
 * Vitest 全局准备。
 * ---------------------------------------------------------------
 * - 清理 React 树（Testing Library 的自动清理在部分版本需要显式开启）；
 * - 提供 jsdom 缺失的浏览器 API 桩（MutationObserver 已由 jsdom 内置）。
 */

import { afterEach, vi } from 'vitest';
import { cleanup } from '@testing-library/react';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
