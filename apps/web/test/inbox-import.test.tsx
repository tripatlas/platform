/**
 * 导入页 = 检查站（R4 / M4b）测试。
 * ---------------------------------------------------------------
 * 要证明的事：
 * 1. 只给三档结论（能采纳 / 要确认 / 认不出），界面不出现内部术语；
 * 2. 「认不出」也不丢原文，能一键下载；
 * 3. 采用时先建**草稿**再采纳；后端不可用时退回本机保存（不把功能做没）；
 * 4. 拖入后立刻有「识别中」反馈（整页可拖，不要求拖到小方框）。
 */

import 'fake-indexeddb/auto';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { SessionProvider } from '../src/hooks/useSession';
import { ImportPage } from '../src/pages/ImportPage';
import { draftsApi } from '../src/api/drafts';
import { isRemoteAvailable, saveItineraryVersion } from '../src/data/repository';
import type { TripData } from '@tripatlas/shared/types';

vi.setConfig({ testTimeout: 30000, hookTimeout: 30000 });

/**
 * 权限打桩：把当前用户当作拥有者，`can()` 恒为 true。
 * 目的：隔离「是否登录/是否拥有者」这一维，专注验证检查站自身的判定与采纳、
 * 退回本机、拖拽反馈等行为。**不**修改页面里的 C03 判断（那是红线）。
 */
vi.mock('../src/hooks/usePermissions', () => ({
  usePermissions: () => ({
    role: 'owner',
    isMember: true,
    isOwner: true,
    isAdmin: false,
    isParticipant: false,
    isSuperAdmin: false,
    capabilities: [],
    can: () => true,
    canEditExpense: () => true,
    canDeleteExpense: () => true,
    members: [],
    loading: false,
    refresh: async () => undefined,
  }),
}));


vi.mock('../src/data/repository', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/data/repository')>();
  return {
    ...actual,
    getPlan: vi.fn(async () => ({
      id: 'plan_m4b',
      title: '样例计划',
      origin: '昆明',
      destinations: ['大理'],
      travelers: 2,
      date_from: '2031-05-01',
      date_to: '2031-05-03',
    })),
    isRemoteAvailable: vi.fn(() => true),
    saveItineraryVersion: vi.fn(async () => ({ id: 'iv_local', version_no: 1 })),
  };
});

vi.mock('../src/api/drafts', () => ({
  draftsApi: {
    create: vi.fn(async () => ({ id: 'draft_1', base_version_no: 3, status: 'pending' })),
    adopt: vi.fn(async () => ({ draft: { id: 'draft_1' }, version: { id: 'iv_1', version_no: 4 } })),
    get: vi.fn(),
    list: vi.fn(async () => []),
    reject: vi.fn(),
  },
}));

/** 一份干净的小行程（能采纳档）。 */
function cleanTrip(): TripData {
  return {
    contract_version: '1.0',
    renderer_version: '1.1',
    title: '大理三日',
    subtitle: '昆明出发 · 3 天',
    meta: {
      travelers: 2,
      origin: '昆明',
      destinations: ['大理'],
      date_from: '',
      date_to: '',
      days: 1,
      nights: 0,
    },
    overview: { kpis: [], route: [], decisions: [] },
    stays: [],
    reminders: [],
    days: [
      {
        day_no: 1,
        title: '抵达大理',
        place_keys: [],
        slots: { morning: '集合', afternoon: '古城', evening: '夜游' },
      },
    ],
    places: [],
    place_infos: {},
    ratings: {},
    meals: {},
    segments: [],
    transit_details: {},
    budget_items: [],
  };
}

/** 渲染导入页（带一个假的行程页作为跳转落点）。 */
function renderPage(): void {
  render(
    <MemoryRouter initialEntries={['/plans/plan_m4b/import']}>
      <SessionProvider>
        <Routes>
          <Route path="/plans/:planId/import" element={<ImportPage />} />
          <Route path="/plans/:planId/itinerary" element={<div>行程页落点</div>} />
        </Routes>
      </SessionProvider>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(isRemoteAvailable).mockReturnValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('检查站 · 三档结论', () => {
  it('干净的行程文件 → 能采纳，点「用这版」先建草稿再采纳并跳转', async () => {
    renderPage();
    const textarea = await screen.findByTestId('import-textarea');
    fireEvent.change(textarea, { target: { value: JSON.stringify({ trip: cleanTrip() }) } });

    await waitFor(() => expect(screen.getByTestId('inbox-tier').textContent).toBe('能采纳'));
    fireEvent.click(screen.getByTestId('inbox-adopt'));

    await waitFor(() => expect(draftsApi.create).toHaveBeenCalledTimes(1));
    expect(draftsApi.adopt).toHaveBeenCalledWith('draft_1');
    await waitFor(() => expect(screen.getByText('行程页落点')).toBeTruthy());
  });

  it('散文 → 认不出，且原文可以一键下载', async () => {
    renderPage();
    const textarea = await screen.findByTestId('import-textarea');
    fireEvent.change(textarea, {
      target: { value: '今天天气不错，我们去吃了碗米线，回来路上买了点水果。' },
    });

    await waitFor(() => expect(screen.getByTestId('inbox-tier').textContent).toBe('认不出'));
    // 认不出时不提供「用这版」
    expect(screen.queryByTestId('inbox-adopt')).toBeNull();

    const createObjectUrl = vi.fn(() => 'blob:mock');
    const revokeObjectUrl = vi.fn();
    Object.assign(URL, { createObjectURL: createObjectUrl, revokeObjectURL: revokeObjectUrl });
    fireEvent.click(screen.getByTestId('inbox-download'));
    expect(createObjectUrl).toHaveBeenCalledTimes(1);
  });

  it('自然语言日程 → 要确认，并列出缺什么', async () => {
    renderPage();
    const textarea = await screen.findByTestId('import-textarea');
    fireEvent.change(textarea, { target: { value: 'D1 上午 昆明出发，下午到大理' } });

    await waitFor(() => expect(screen.getByTestId('inbox-tier').textContent).toBe('要确认'));
    expect(screen.getByTestId('inbox-issues').textContent).toContain('地点');
  });

  it('拖入文件后立刻出现「识别中」', async () => {
    renderPage();
    const drop = await screen.findByTestId('inbox-drop');
    const file = new File([JSON.stringify({ trip: cleanTrip() })], 'trip.json', {
      type: 'application/json',
    });
    // jsdom 的 File 没有 text()：补一个，模拟浏览器能力
    Object.assign(file, { text: async () => JSON.stringify({ trip: cleanTrip() }) });

    fireEvent.dragOver(drop);
    fireEvent.drop(drop, { dataTransfer: { files: [file] } });
    expect(screen.getByTestId('inbox-recognizing')).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId('inbox-tier').textContent).toBe('能采纳'));
  });
});

describe('检查站 · 后端不可用时退回本机保存', () => {
  it('本机模式：不建草稿，直接落本机版本并给出提示', async () => {
    vi.mocked(isRemoteAvailable).mockReturnValue(false);
    renderPage();
    const textarea = await screen.findByTestId('import-textarea');
    fireEvent.change(textarea, { target: { value: JSON.stringify({ trip: cleanTrip() }) } });

    await waitFor(() => expect(screen.getByTestId('inbox-tier').textContent).toBe('能采纳'));
    fireEvent.click(screen.getByTestId('inbox-adopt'));

    await waitFor(() => expect(saveItineraryVersion).toHaveBeenCalledTimes(1));
    expect(draftsApi.create).not.toHaveBeenCalled();
  });
});

describe('检查站 · 文案门禁', () => {
  it('页面上不出现内部术语', async () => {
    renderPage();
    const textarea = await screen.findByTestId('import-textarea');
    fireEvent.change(textarea, { target: { value: JSON.stringify({ trip: cleanTrip() }) } });
    await waitFor(() => expect(screen.getByTestId('inbox-tier')).toBeTruthy());

    const body = document.body.textContent ?? '';
    for (const word of ['P1', 'P2', 'P3', 'L0', 'L1', 'L2', 'L3', '降级通道', '契约包', '指纹', 'JSON Patch']) {
      expect(body).not.toContain(word);
    }
  });
});
