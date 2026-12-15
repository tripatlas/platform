/**
 * 草稿评审与预览（R6 / M5）测试。
 * ---------------------------------------------------------------
 * 要证明的事：
 * 1. 影响范围**按天分组**，只列改过的天；
 * 2. 三视图（改后 / 改前 / 滑动对照）都能渲染，且都用平台原生渲染；
 * 3. 点改过的天 → 对应 `article.daycard` 被加高亮类；
 * 4. 打回生成**可直接粘贴**的回话（含被拒的部分 / 基准版本），复制走 clipboard；
 * 5. 过期草稿顶部提示「已过期」且禁用采纳；
 * 6. 页面文本不出现内部术语（P1/P2/P3、L0–L3、JSON Patch、ops、MCP、连接器）。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { DraftReviewPage } from '../src/pages/DraftReviewPage';
import { draftsApi, type DraftView } from '../src/api/drafts';
import { getVersionDetail, listVersions } from '../src/data/repository';
import { copyText } from '../src/lib/clipboard';
import type { ItineraryVersion } from '../src/data/types';
import type { TripData } from '@tripatlas/shared/types';

vi.setConfig({ testTimeout: 30000, hookTimeout: 30000 });

vi.mock('../src/lib/clipboard', () => ({
  copyText: vi.fn(async () => true),
}));

vi.mock('../src/data/repository', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/data/repository')>();
  return { ...actual, listVersions: vi.fn(), getVersionDetail: vi.fn() };
});

vi.mock('../src/api/drafts', () => ({
  draftsApi: {
    get: vi.fn(),
    adopt: vi.fn(async () => ({ draft: { id: 'draft_1' }, version: { id: 'iv_new', version_no: 8 } })),
    reject: vi.fn(async () => ({ id: 'draft_1', status: 'rejected' })),
    create: vi.fn(),
    list: vi.fn(async () => []),
  },
}));

/** 构造一份 4 天的行程（标题刻意不含「第 N 天」，避免与影响范围文案混淆）。 */
function buildTrip(days = 4): TripData {
  return {
    contract_version: '1.0',
    renderer_version: '1.1',
    title: '评审样例',
    subtitle: '昆明出发 · 4 天',
    meta: {
      travelers: 2,
      origin: '昆明',
      destinations: ['大理'],
      date_from: '2031-05-01',
      date_to: '2031-05-04',
      days,
      nights: days - 1,
    },
    overview: { kpis: [], route: [], decisions: [] },
    stays: [],
    reminders: [],
    days: Array.from({ length: days }, (_, index) => ({
      day_no: index + 1,
      date: `2031-05-0${index + 1}`,
      title: `D${index + 1} 的安排`,
      place_keys: [],
      slots: { morning: '出发', afternoon: '游览', evening: '' },
    })),
    places: [],
    place_infos: {},
    ratings: {},
    meals: {},
    segments: [],
    transit_details: {},
    budget_items: [],
  };
}

/** 构造一个版本记录。 */
function makeVersion(versionNo: number): ItineraryVersion {
  return {
    id: `iv_${versionNo}`,
    plan_id: 'plan_1',
    version_no: versionNo,
    data: buildTrip(4),
    phases: [],
    created_at: '2031-05-01T00:00:00.000Z',
    source: 'import',
    is_active: true,
  };
}

/** 构造一份草稿（默认 4 天里只改第 3、4 天 + 预算）。 */
function makeDraft(overrides: Partial<DraftView> = {}): DraftView {
  return {
    id: 'draft_1',
    plan_id: 'plan_1',
    base_version_no: 5,
    status: 'pending',
    source_channel: 'inbox_html',
    created_at: '2031-05-01T16:02:00.000Z',
    expires_at: '2031-06-01T00:00:00.000Z',
    expired: false,
    adopted_version_id: null,
    issues_count: 0,
    payload: buildTrip(4),
    issues: [],
    reply: null,
    created_by: 'u1',
    conflict: null,
    impact: {
      summary: '第 3、4 天与预算有改动',
      days: [
        { day_no: 1, changed: false, changes: [] },
        { day_no: 3, changed: true, changes: ['时段改', '新增地点 2 个'] },
        { day_no: 4, changed: true, changes: ['交通方式改'] },
      ],
      budget_changed: true,
    },
    ...overrides,
  };
}

/** 渲染评审页（带一个假的行程页作为跳转落点）。 */
function renderPage(): ReturnType<typeof render> {
  return render(
    <MemoryRouter initialEntries={['/plans/plan_1/drafts/draft_1']}>
      <Routes>
        <Route path="/plans/:planId/drafts/:draftId" element={<DraftReviewPage />} />
        <Route path="/plans/:planId/itinerary" element={<div>行程页落点</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(draftsApi.get).mockResolvedValue(makeDraft());
  // 基准 v5 存在；当前最新 v7。
  vi.mocked(listVersions).mockResolvedValue([makeVersion(7), makeVersion(6), makeVersion(5)]);
  // 基准版本详情（页面由摘要命中 v5 后再取 I02）。
  vi.mocked(getVersionDetail).mockResolvedValue(makeVersion(5));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('R6 · 影响范围按天分组', () => {
  it('只列改过的天（第 3、4 天），没改的第 1 天不出现', async () => {
    renderPage();
    const card = await screen.findByTestId('draft-review-impact');

    await waitFor(() => expect(screen.getByTestId('impact-day-3')).toBeTruthy());
    expect(screen.getByTestId('impact-day-4')).toBeTruthy();
    expect(screen.queryByTestId('impact-day-1')).toBeNull();

    expect(card.textContent).toContain('第 3 天');
    expect(card.textContent).toContain('第 4 天');
    // 预算改动用单独一行展示。
    expect(screen.getByTestId('impact-budget').textContent).toContain('预算');
  });
});

describe('R6 · 三视图预览', () => {
  it('改后 / 改前 / 滑动对照都能渲染（都用平台原生渲染）', async () => {
    renderPage();
    await screen.findByTestId('preview-pane');

    // 默认改后。
    expect(screen.getByTestId('preview-after')).toBeTruthy();

    // 改前：用 mock 的基准版本内容渲染。
    fireEvent.click(screen.getByTestId('preview-view-before'));
    expect(await screen.findByTestId('preview-before')).toBeTruthy();

    // 滑动对照：左右两侧容器都在。
    fireEvent.click(screen.getByTestId('preview-view-slider'));
    expect(await screen.findByTestId('preview-slider-base')).toBeTruthy();
    expect(screen.getByTestId('preview-slider-after')).toBeTruthy();
    expect(screen.getByTestId('preview-slider-range')).toBeTruthy();
  });
});

describe('R6 · 变更高亮', () => {
  it('点「第 3 天」→ 对应 daycard 被加高亮类', async () => {
    const scrollSpy = vi.fn();
    // jsdom 通常没有 scrollIntoView，先打桩。
    Object.assign(Element.prototype, { scrollIntoView: scrollSpy });

    const { container } = renderPage();
    const chip = await screen.findByTestId('changed-day-3');
    fireEvent.click(chip);

    const card = container.querySelector('article.daycard[data-d="3"]');
    expect(card).not.toBeNull();
    expect(card?.classList.contains('ta-draft-changed')).toBe(true);
    expect(scrollSpy).toHaveBeenCalled();
  });
});

describe('R6 · 打回话术', () => {
  it('生成可直接粘贴的回话，并调用打回接口、复制走 clipboard', async () => {
    renderPage();
    await screen.findByTestId('draft-review-reject');
    fireEvent.click(screen.getByTestId('draft-review-reject'));

    fireEvent.change(screen.getByTestId('reject-reason'), { target: { value: '太赶了' } });
    fireEvent.change(screen.getByTestId('reject-expected'), {
      target: { value: '每天最多 3 个地点，晚上不要排活动' },
    });
    fireEvent.click(screen.getByTestId('reject-generate'));

    const reply = (await screen.findByTestId('reject-reply')) as HTMLTextAreaElement;
    expect(reply.value).toContain('被拒的部分');
    expect(reply.value).toContain('基准版本 v5');
    expect(reply.value).toContain('太赶了');
    expect(reply.value).toContain('每天最多 3 个地点');

    // 生成的同时打回（草稿保留）。
    await waitFor(() =>
      expect(draftsApi.reject).toHaveBeenCalledWith('draft_1', expect.stringContaining('被拒的部分')),
    );

    fireEvent.click(screen.getByTestId('reject-copy'));
    await waitFor(() => expect(copyText).toHaveBeenCalledTimes(1));
    expect(vi.mocked(copyText).mock.calls[0]?.[0]).toContain('这版我先不用了');
  });
});

describe('R6 · 过期草稿', () => {
  it('顶部提示已过期，仍可查看改后但禁用采纳', async () => {
    vi.mocked(draftsApi.get).mockResolvedValue(makeDraft({ expired: true }));
    renderPage();

    expect(await screen.findByTestId('draft-review-expired-banner')).toBeTruthy();
    const adopt = screen.getByTestId('draft-review-adopt') as HTMLButtonElement;
    expect(adopt.disabled).toBe(true);
    // 仍可看改后。
    expect(screen.getByTestId('preview-after')).toBeTruthy();
  });
});

describe('R6 · 文案门禁', () => {
  it('页面文本不出现内部术语', async () => {
    const { container } = renderPage();
    await screen.findByTestId('draft-review-impact');

    // 去掉 style / script（渲染器 CSS 与运行时脚本不是「界面文本」）。
    const clone = container.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('style, script').forEach((node) => node.remove());
    const text = clone.textContent ?? '';

    for (const word of ['P1', 'P2', 'P3', 'L0', 'L1', 'L2', 'L3', 'JSON Patch', 'ops', 'MCP', '连接器']) {
      expect(text).not.toContain(word);
    }
  });
});
