import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // 测试目录约定：packages/shared/test/<module>/*.test.ts（架构设计 §17.1）
    include: ['test/**/*.test.ts'],
    environment: 'node',
    globals: false,
    setupFiles: ['./test/helpers/zlib-zstd-shim.ts'],
  },
});
