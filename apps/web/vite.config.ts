import { defineConfig } from 'vitest/config';
import { loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * 地图 key 启动提示插件。
 *
 * 【只在都没配时给一句友好提示】地图 key 可配置（平台内与导出 HTML 都要能看图）：
 * 配了 key 走真底图，没配就走示意图 —— 两者都不影响行程与记账。这里**不 throw、
 * 不阻塞启动**，仅在两个高德变量都为空时 `console.info` 一行中文，免得开发者以为
 * 「地图坏了」。腾讯 `_TMapSecurityConfig` 是**运行时**注入（预览代理），配置期看不到，
 * 因此这里只检查构建期可读的两个高德变量。
 */
function mapKeyHintPlugin() {
  return {
    name: 'tripatlas-map-key-hint',
    config(_config: unknown, env: { mode: string }): void {
      // 用 `'.'` 作 envDir（运行时解析为 cwd），避免在只含 `vite/client` 类型的环境里
      // 触碰未声明的 `process`（镜像内构建会 TS2591 失败，见下方 sourcemap 注释）。
      const loaded = loadEnv(env.mode, '.', '');
      const amapKey = (loaded['VITE_AMAP_KEY'] ?? '').trim();
      const amapCode = (loaded['VITE_AMAP_SECURITY_CODE'] ?? '').trim();
      if (!amapKey && !amapCode) {
        console.info('未配置地图 key，地图将使用示意图（不影响行程与记账）');
      }
    },
  };
}

/**
 * Vite 配置（Web 前端）。
 *
 * - `@tripatlas/shared` 通过 npm workspaces 本地链接消费（走其 `exports` 字段），
 *   **不在前端重新实现任何业务逻辑**。
 * - Tailwind 的 preflight 被关闭（架构 §6）：同源渲染器自持 `renderer.css`，
 *   第三方 reset 会污染导出产物与 App 的一致性。
 */
export default defineConfig({
  plugins: [react(), mapKeyHintPlugin()],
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
    /**
     * 【生产不开 sourcemap】产物会随镜像分发到**用户自托管的机器**上，带 map 等于
     * 把完整源码交付出去；且实测 map 占产物 4.2MB 里的 3.49MB，对 300MB 的镜像预算
     * 毫无意义地膨胀。需要排障时**临时**把这里改成 `true` 单独构建一次即可。
     *
     * 【为什么不写成 `process.env.xxx === 'true'`】本文件的 `types` 只含 `vite/client`
     * （见 tsconfig.json），`process` 不是全局声明 —— 本地靠上层 `@types/node` 侥幸能过，
     * 但镜像内 `npm run build` 会直接报 `TS2591: Cannot find name 'process'` 而构建失败。
     */
    sourcemap: false,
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
    /**
     * 【测试环境固定清空地图凭证 + API 基地址】
     * 地图 key / 安全密钥存在 `.env.local`（本机私有）。如果让测试读到真实 key，
     * 用例会真的去加载高德 SDK：jsdom 里加载不完成 → 地图区域既不渲染示意图也不渲染列表，
     * 断言随「谁的机器」而变。这里固定为空，需要 key 的用例自己 `vi.stubEnv`。
     * `VITE_API_BASE_URL` 同理：本机一填，`API_BASE_URL` 就随机器漂移，测试断言跟着变。
     */
    env: {
      VITE_AMAP_KEY: '',
      VITE_AMAP_SECURITY_CODE: '',
      VITE_API_BASE_URL: '',
    },
  },
});
