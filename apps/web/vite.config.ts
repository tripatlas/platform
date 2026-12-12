import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

/**
 * Vite 配置（Web 前端）。
 *
 * - `@tripatlas/shared` 通过 npm workspaces 本地链接消费（走其 `exports` 字段），
 *   **不在前端重新实现任何业务逻辑**。
 * - Tailwind 的 preflight 被关闭（架构 §6）：同源渲染器自持 `renderer.css`，
 *   第三方 reset 会污染导出产物与 App 的一致性。
 */
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: false,
  },
  preview: {
    port: 4173,
    strictPort: false,
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
    chunkSizeWarningLimit: 1500,
  },
  test: {
    // 测试目录约定：apps/web/test/**（详见 apps/web/README.md）
    include: ['test/**/*.test.ts', 'test/**/*.test.tsx', 'src/**/*.test.ts', 'src/**/*.test.tsx'],
    environment: 'jsdom',
    globals: false,
    setupFiles: ['./test/setup.ts'],
    restoreMocks: true,
    /**
     * 超时上限统一配在配置层：单一真相源，对所有文件（含测试专用目录）生效。
     *
     * 【为什么要放宽】部分用例要渲染完整页面并读写 IndexedDB，
     * 在 CI 满负载下可能超过 vitest 默认的**单用例 5 秒**上限而被误判为失败
     * （实测在并行负载下会出现整片 `timed out in 5000ms`，单独重跑则全绿）。
     * 30s 只是上限，正常用例仍是毫秒级完成，不会拖慢整体。
     *
     * ⚠️ 关于「验证超时是否生效」：per-file 的 `vi.setConfig({ testTimeout })`
     *    对**异步**用例体同样有效（注册顺序无所谓），但**同步**用例体永远无法被超时打断 ——
     *    用同步探针验证会得到**假阴性**（误以为超时配置没生效）。
     *    验证时必须用带 `await` 的异步用例。
     */
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
