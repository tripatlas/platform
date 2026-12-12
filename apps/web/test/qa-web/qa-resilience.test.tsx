/**
 * QA 独立复核 · 启动健壮性（复核期间实际撞到的一个真实缺陷）。
 * ---------------------------------------------------------------
 * 缺陷 BUG-08：数据层初始化失败时，整个 App **永久卡在「正在准备本地数据…」**
 *              的转圈状态，既没有错误提示，也没有重试入口。
 *
 * 源码位置：
 *   src/hooks/useSession.tsx:51-58
 *     ```
 *     const bootstrap = useCallback(async (): Promise<void> => {
 *       await initDataLayer();          // ← 没有 try/catch
 *       setMode(getDataMode());
 *       const restored = await loadSession();
 *       if (restored) applySession(restored);
 *       setSession(restored);
 *       setLoading(false);              // ← 抛错时永远走不到
 *     }, []);
 *     ```
 *   `initDataLayer()` 内部 `ensureSeedData()` 会动态 `import('./seed')`；
 *   播种数据缺失 / 解析失败时该 import 抛错 → `initDataLayer` reject →
 *   `bootstrap` reject → `loading` 永远为 true → 登录页与所有页面都卡在转圈。
 *
 * 复核期间的实际触发：源码侧把参考 fixture 改名而未同步 `seed.ts` 的 import，
 * 于是 `seed.ts` 解析失败 → 全站白屏转圈，无任何错误提示。
 */

import 'fake-indexeddb/auto';
import { describe, expect, it, vi, beforeEach } from 'vitest';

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


import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

// 让数据层初始化必定失败（模拟播种 / 探测异常）
vi.mock('../../src/data/repository', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/data/repository')>();
  return {
    ...actual,
    initDataLayer: async (): Promise<boolean> => {
      throw new Error('QA: 数据层初始化失败（模拟播种异常）');
    },
  };
});

const { LoginPage } = await import('../../src/pages/LoginPage');
const { SessionProvider } = await import('../../src/hooks/useSession');

describe('缺陷 BUG-08 · 数据层初始化失败时 App 永久卡在转圈状态', () => {
  beforeEach(() => {
    cleanup();
  });

  it('初始化失败时不应只有转圈：应出现错误提示或重试入口', async () => {
    render(
      <MemoryRouter initialEntries={['/login']}>
        <SessionProvider>
          <LoginPage />
        </SessionProvider>
      </MemoryRouter>,
    );

    // 等一拍，让 bootstrap 的异常发生
    await new Promise((resolve) => setTimeout(resolve, 200));

    const body = document.body.textContent ?? '';
    const stillLoading = body.includes('正在准备本地数据');

    expect(
      stillLoading,
      '数据层初始化失败后，界面仍停留在「正在准备本地数据…」——既无错误提示也无重试入口（应改为错误态 + 重试）',
    ).toBe(false);

    // 应能看到某种错误反馈
    expect(
      body.includes('错误') || body.includes('失败') || body.includes('重试'),
      '数据层初始化失败时应给出错误提示或重试入口',
    ).toBe(true);
  });
});
