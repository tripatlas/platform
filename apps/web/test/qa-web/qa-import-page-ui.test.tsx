/**
 * QA 独立复核 · 导入页端到端 UI（任务 C 的 UI 层收口）。
 * ---------------------------------------------------------------
 * 走完整链路：登录态 → 导入页 → 粘贴 AI 产出的 HTML → 点「解析」
 * → 断言预检面板里**恰好 2 条**待确认，且 8 条 CONTENT_TRANSIT_MISSING
 * **一条都不刷屏**。
 *
 * 【与后台无关的设置】
 * - `fetch` 被 stub 成失败 → 数据层稳定落在「本地模式」；
 * - 本地库的播种标记被预先置位 → 不依赖 fixture 播种路径
 *   （QA 复核期间源码侧发生过一次 fixture 并发改名）。
 */

import 'fake-indexeddb/auto';
import { describe, expect, it, vi, beforeAll, afterEach } from 'vitest';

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


import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { parseImport } from '@tripatlas/shared/parser';
import { migrateLegacy } from '@tripatlas/shared/migrate';
import { renderTripHtml } from '@tripatlas/shared/renderer';
import type { LegacyBundle } from '@tripatlas/shared/migrate';
import { db } from '../../src/data/db';
import { SessionProvider } from '../../src/hooks/useSession';
import { ImportPage } from '../../src/pages/ImportPage';

/* ── 参考 fixture（路径不写死） ── */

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

const trip = migrateLegacy(legacy, {
  travelers: 3,
  title: '示例行程',
  year: 2027,
});
const aiHtml = renderTripHtml(trip);

/** 预置会话与播种标记，让导入页在本地模式下可直接使用。 */
beforeAll(async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new Error('QA: 后端不可用（本地模式）');
    }),
  );
  await db.settings.put({ key: 'seeded:v1', value: true });
  await db.settings.put({
    key: 'session:v1',
    value: {
      token: 'local_qa',
      user: {
        id: 'u_qa',
        email: 'demo@trip.local',
        display_name: 'QA',
        platform_role: 'user',
        status: 'active',
        created_at: '2027-01-01T00:00:00.000Z',
      },
    },
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('QA · 导入页端到端：L1 静默不刷屏', () => {
  it('解析参考行程后，预检面板恰好 2 条待确认，8 条 CONTENT_TRANSIT_MISSING 全部静默', async () => {
    render(
      <MemoryRouter initialEntries={['/plans/plan_demo_yunnan/import']}>
        <SessionProvider>
          <Routes>
            <Route path="/plans/:planId/import" element={<ImportPage />} />
          </Routes>
        </SessionProvider>
      </MemoryRouter>,
    );

    // 数据层就绪 → 表单出现
    const textarea = await screen.findByTestId('import-textarea', undefined, { timeout: 5000 });

    // 粘贴 AI 产出的完整 HTML 文档
    fireEvent.change(textarea, { target: { value: aiHtml } });
    fireEvent.click(screen.getByTestId('import-parse'));

    // 解析结果出现，判定级别为 L2
    await waitFor(() => expect(screen.getByTestId('import-result')).toBeTruthy());
    const level = screen.getByTestId('import-level').textContent ?? '';
    expect(level).toContain('L2');

    // 数量摘要与独立复算一致
    const summary = screen.getByTestId('import-summary').textContent ?? '';
    expect(summary).toContain('9 天');
    expect(summary).toContain('32 个地点');
    expect(summary).toContain('38 段交通');
    expect(summary).toContain('38 条预算');
    expect(summary).toContain('3 个阶段');
    expect(summary).toContain('27 条餐食');
    expect(summary).toContain('24 条口碑');

    // 预检面板：恰好 2 条
    const panel = await screen.findByTestId('import-precheck-panel');
    const items = screen.getAllByTestId('precheck-item');
    expect(items).toHaveLength(2);
    expect(screen.getByTestId('precheck-count').textContent ?? '').toContain('2 处需确认');

    // 两条都是孤儿口碑
    const panelText = panel.textContent ?? '';
    expect(panelText).toContain('XREF_ORPHAN_RATING');
    expect(panelText).toContain('湄公河星光夜市');
    expect(panelText).toContain('六国水上市场');

    // 8 条 CONTENT_TRANSIT_MISSING 一条都不进面板
    const allIssues = parseImport(aiHtml).issues;
    const transitIssues = allIssues.filter((i) => i.code === 'CONTENT_TRANSIT_MISSING');
    expect(transitIssues).toHaveLength(8);
    for (const issue of transitIssues) {
      expect(panelText).not.toContain(issue.location.path);
      expect(panelText).not.toContain('CONTENT_TRANSIT_MISSING');
    }
    // 但只给一行静默汇总
    expect(screen.getByTestId('precheck-silent-note').textContent ?? '').toContain(
      '8 处内容缺失',
    );

    // 面板外也不出现任何 transit 缺失明细
    expect(document.body.textContent ?? '').not.toContain('CONTENT_TRANSIT_MISSING');
  });
});
