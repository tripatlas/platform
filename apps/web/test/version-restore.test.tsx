/**
 * R1 · 版本语义（Web 侧）。
 * ---------------------------------------------------------------
 * 验收口径（规格 R1）：
 * - 切到历史版本 → 页头常驻横幅「你正在查看 vN（历史版本）· 当前为 vM」；
 * - 「设为当前」→ 版本列表多一条「回退自 vN」，且回退后自动切到新的当前版本；
 * - 没有 C03 的用户看不到「设为当前」。
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { App } from '../src/App';
import { db } from '../src/data/db';
import { buildReferenceTrip } from '../src/data/referenceTrip';
import { saveItineraryVersion } from '../src/data/repository';
import { VersionSwitcher } from '../src/components/VersionSwitcher';
import type { ItineraryVersion } from '../src/data/types';

/** 清空本地库。 */
async function resetDatabase(): Promise<void> {
  await db.open();
  await Promise.all(db.tables.map((table) => table.clear()));
}

/** 本地模式登录。 */
async function loginAs(email: string): Promise<void> {
  render(<App />);
  await waitFor(() => expect(screen.getByTestId('login-email')).toBeTruthy(), { timeout: 8000 });
  fireEvent.change(screen.getByTestId('login-email'), { target: { value: email } });
  fireEvent.change(screen.getByTestId('login-password'), { target: { value: 'local-pass' } });
  fireEvent.click(screen.getByTestId('login-submit'));
}

/** 造一个只有必要字段的版本（供纯组件用例使用）。 */
function fakeVersion(versionNo: number, source: ItineraryVersion['source'] = 'import'): ItineraryVersion {
  return {
    id: `iv_${versionNo}`,
    plan_id: 'plan_test',
    version_no: versionNo,
    data: buildReferenceTrip(),
    phases: [],
    created_at: '2031-05-01T00:00:00.000Z',
    source,
    ...(source === 'restore' ? { note: `回退自 v${versionNo - 1}` } : {}),
  };
}

beforeEach(async () => {
  await resetDatabase();
  window.history.pushState({}, '', '/login');
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new Error('后端不可用（本地模式）');
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('R1 · 版本横幅与「设为当前」', () => {
  it('切到历史版本 → 横幅出现；设为当前 → 版本列表多一条「回退自 v1」', { timeout: 30000 }, async () => {
    await loginAs('owner@example.com');

    // 建计划（真实 UI 路径，保证成员记录与权限都对）
    await waitFor(() => expect(screen.getByTestId('create-plan-button')).toBeTruthy(), {
      timeout: 10000,
    });
    fireEvent.click(screen.getByTestId('create-plan-button'));
    await waitFor(() => expect(screen.getByTestId('wizard-title')).toBeTruthy(), { timeout: 8000 });
    fireEvent.change(screen.getByTestId('wizard-title'), { target: { value: '版本语义' } });
    fireEvent.click(screen.getByTestId('wizard-submit'));
    // 等计划真正落库再取 id（`/plans/new` 是表单路由，不能当 id 用）
    let planId = '';
    await waitFor(
      async () => {
        const plans = await db.plans.toArray();
        expect(plans.length).toBe(1);
        planId = plans[0]!.id;
      },
      { timeout: 10000 },
    );
    expect(planId).not.toBe('');

    // 直接写两个版本（v1 / v2），v2 是当前
    const trip = buildReferenceTrip();
    const v1 = await saveItineraryVersion({ planId, trip, source: 'import' });
    const v2 = await saveItineraryVersion({
      planId,
      trip: { ...trip, title: '第二版' },
      source: 'import',
    });

    // 走真实导航进「行程」Tab（路由实例在模块加载时创建，裸 pushState 不会生效）
    fireEvent.click(screen.getAllByText('我的计划')[0]!);
    await waitFor(() => expect(screen.getByTestId('open-itinerary')).toBeTruthy(), {
      timeout: 10000,
    });
    fireEvent.click(screen.getByTestId('open-itinerary'));

    await waitFor(() => expect(screen.getByTestId('version-switcher')).toBeTruthy(), {
      timeout: 10000,
    });
    const switcher = screen.getByTestId('version-switcher') as HTMLSelectElement;
    // 默认看最新的 v2 → 不是历史版本，没有横幅
    expect(switcher.value).toBe(v2.id);
    expect(screen.queryByTestId('version-history-banner')).toBeNull();

    // 切到 v1（只改查看视角）
    fireEvent.change(switcher, { target: { value: v1.id } });
    const banner = await screen.findByTestId('version-history-banner');
    expect(banner.textContent).toContain('你正在查看 v1');
    expect(banner.textContent).toContain('当前为 v2');

    // 设为当前 → 落新版本
    fireEvent.click(screen.getByTestId('banner-restore'));
    await waitFor(
      () => {
        const options = [...(screen.getByTestId('version-switcher') as HTMLSelectElement).options];
        expect(options.some((option) => option.textContent?.includes('回退自 v1'))).toBe(true);
      },
      { timeout: 10000 },
    );

    // 回退后自动切到新的当前版本 → 横幅消失
    await waitFor(() => expect(screen.queryByTestId('version-history-banner')).toBeNull());

    const versions = await db.itineraryVersions.where('plan_id').equals(planId).toArray();
    expect(versions).toHaveLength(3);
    const restored = versions.find((item) => item.source === 'restore');
    expect(restored?.note).toBe('回退自 v1');
    expect(restored?.version_no).toBe(3);
  });
});

describe('R1 · 入口按权限显隐', () => {
  it('没有 onRestore（无 C03）时不渲染「设为当前」', () => {
    render(
      <VersionSwitcher
        versions={[fakeVersion(2), fakeVersion(1)]}
        currentVersionId="iv_1"
        activeVersionId="iv_2"
        onChange={() => undefined}
      />,
    );
    expect(screen.queryByTestId('version-restore')).toBeNull();
  });

  it('查看历史版本且有 onRestore 时渲染「设为当前」', () => {
    render(
      <VersionSwitcher
        versions={[fakeVersion(2), fakeVersion(1)]}
        currentVersionId="iv_1"
        activeVersionId="iv_2"
        onChange={() => undefined}
        onRestore={() => undefined}
      />,
    );
    expect(screen.getByTestId('version-restore')).toBeTruthy();
  });

  it('正在看当前版本时不渲染「设为当前」', () => {
    render(
      <VersionSwitcher
        versions={[fakeVersion(2), fakeVersion(1)]}
        currentVersionId="iv_2"
        activeVersionId="iv_2"
        onChange={() => undefined}
        onRestore={() => undefined}
      />,
    );
    expect(screen.queryByTestId('version-restore')).toBeNull();
  });
});
