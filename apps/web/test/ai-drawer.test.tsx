/**
 * 「和 AI 改」抽屉 + 任务包。
 * ---------------------------------------------------------------
 * 验收口径（规格 §2.7 / §2.9）：
 * 1. 场景卡 + 范围 → 开场白含「第 2 天」「太赶」；
 * 2. 取消「预算估算」→ 生成的 html 数据区 `budget_items` 为空，清单该项 `included:false`；
 * 3. 「生成材料」→ `createObjectURL` / `clipboard.writeText` 各调用 1 次；
 * 4. `l1=false` 不出现「直接连」，`l1=true` 出现；任何情况下都不含 `MCP` / `连接器` / `Action`；
 * 5. `taskPackage.ts` 纯函数：`scope='style'` 产物 `days` 为空但样式令牌仍在；`fileName` 带标题。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { extractDataRegion } from '@tripatlas/shared/contract';
import type { TripData } from '@tripatlas/shared/types';
import type { Permissions } from '../src/hooks/usePermissions';

/** 可变的通道分级（每个用例前重置）。 */
const aiMock = vi.hoisted(() => ({
  channels: {
    l1: false,
    l2: true,
    l3: true,
    l4: true,
    mcp_endpoint: null as string | null,
    notes: [] as string[],
  },
  txt: '# 只读行程\n第 1 天 抵达大理',
}));

vi.mock('../src/api/ai', () => ({
  getAiChannels: vi.fn(async () => aiMock.channels),
  getAiTxt: vi.fn(async () => aiMock.txt),
}));

const { AiDrawer } = await import('../src/components/AiDrawer');
const { buildTaskPackage, clipTripForScope } = await import('../src/lib/taskPackage');
const { buildEditTrip } = await import('./support/editHarness');

/** 浏览器桩：剪贴板 + ObjectURL（downloadText 依赖）。 */
let writeTextMock: ReturnType<typeof vi.fn>;
let createObjectURLMock: ReturnType<typeof vi.fn>;
let lastBlob: Blob | null;

/** 取材权限：itinerary:read + itinerary:write。 */
function makeMaterialPermissions(): Permissions {
  return {
    role: 'owner',
    isMember: true,
    isOwner: true,
    isAdmin: false,
    isParticipant: false,
    isSuperAdmin: false,
    capabilities: ['itinerary:read', 'itinerary:write'],
    can: (id) => id === 'itinerary:read' || id === 'itinerary:write',
    canEditExpense: () => false,
    canDeleteExpense: () => false,
    members: [],
    userId: 'user-owner',
    loading: false,
    error: null,
    refresh: async () => undefined,
  };
}

/** 解析单文件 HTML 数据区里的 `trip`。 */
function parseTripFromHtml(html: string): TripData {
  const region = extractDataRegion(html);
  expect(region.found).toBe(true);
  const parsed = JSON.parse(region.raw ?? '{}') as { trip?: TripData };
  if (!parsed.trip) throw new Error('数据区缺少 trip');
  return parsed.trip;
}

/** 读取 Blob 文本（jsdom 的 Blob 没有 `.text`，走 FileReader）。 */
function blobText(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('读取 Blob 失败'));
    reader.readAsText(blob);
  });
}

/** 渲染抽屉（open）。 */
function renderDrawer(trip: TripData = buildEditTrip()): HTMLElement {
  const { container } = render(
    <AiDrawer
      open
      onClose={() => undefined}
      trip={trip}
      planId="plan_edit"
      permissions={makeMaterialPermissions()}
    />,
  );
  return container;
}

beforeEach(() => {
  aiMock.channels = { l1: false, l2: true, l3: true, l4: true, mcp_endpoint: null, notes: [] };

  writeTextMock = vi.fn(async () => undefined);
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: writeTextMock },
  });

  lastBlob = null;
  createObjectURLMock = vi.fn((blob: Blob) => {
    lastBlob = blob;
    return 'blob:mock';
  });
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURLMock });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
  // downloadText 会 `anchor.click` 触发下载；jsdom 不支持真实导航，桩掉避免 stderr 噪音。
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('场景卡 + 范围', () => {
  it('点「这天太赶了」+ 范围「某一天 D2」→ 开场白含「第 2 天」与「太赶」', async () => {
    renderDrawer();

    fireEvent.click(screen.getByTestId('ai-scenario-tired'));
    fireEvent.click(screen.getByTestId('ai-scope-day'));

    const daySelect = await screen.findByTestId('ai-day-select');
    fireEvent.change(daySelect, { target: { value: '2' } });

    fireEvent.click(screen.getByTestId('ai-generate'));

    await waitFor(() => expect(writeTextMock).toHaveBeenCalledTimes(1));
    const opening = writeTextMock.mock.calls[0]![0] as string;
    expect(opening).toContain('第 2 天');
    expect(opening).toContain('太赶');
  });
});

describe('带走清单', () => {
  it('取消「预算估算」→ html 里 budget_items 为空，清单该项 included:false', async () => {
    // 先给数据补几条预算，才能验证「清空」而不是「本来就没有」。
    const trip = buildEditTrip();
    trip.budget_items = [
      { day_no: 1, category: '门票', item: '洱海骑行', low: 50, high: 80 },
      { day_no: 2, category: '餐饮', item: '烤鱼', low: 80, high: 120 },
    ];
    renderDrawer(trip);

    fireEvent.click(screen.getByTestId('ai-check-budget'));
    fireEvent.click(screen.getByTestId('ai-generate'));

    await waitFor(() => expect(createObjectURLMock).toHaveBeenCalledTimes(1));
    expect(lastBlob).not.toBeNull();
    const html = await blobText(lastBlob as Blob);
    const parsed = parseTripFromHtml(html);
    expect(parsed.budget_items).toHaveLength(0);

    const budgetItem = await screen.findByTestId('ai-check-item-budget');
    expect(budgetItem.getAttribute('data-included')).toBe('false');
  });
});

describe('下载与复制', () => {
  it('「生成材料」→ createObjectURL / clipboard.writeText 各调用 1 次', async () => {
    renderDrawer();
    fireEvent.click(screen.getByTestId('ai-generate'));

    await waitFor(() => expect(createObjectURLMock).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(writeTextMock).toHaveBeenCalledTimes(1));
    expect(createObjectURLMock).toHaveBeenCalledTimes(1);
    expect(writeTextMock).toHaveBeenCalledTimes(1);
  });
});

describe('通道分级（可见文案）', () => {
  it('l1=false 时不出现「直接连」', async () => {
    aiMock.channels.l1 = false;
    renderDrawer();
    await waitFor(() => expect(screen.getByTestId('ai-generate')).toBeTruthy());
    expect(screen.queryByTestId('ai-direct-line')).toBeNull();
  });

  it('l1=true 时出现「直接连」，且任何情况下不含 MCP / 连接器 / Action', async () => {
    aiMock.channels.l1 = true;
    const container = renderDrawer();

    const line = await screen.findByTestId('ai-direct-line');
    expect(line.textContent).toContain('直接连');

    const text = container.ownerDocument.body.textContent ?? '';
    expect(text).not.toContain('MCP');
    expect(text).not.toContain('连接器');
    expect(text).not.toContain('Action');
  });
});

describe('taskPackage 纯函数', () => {
  it("scope='style'：days 为空但样式令牌仍在；fileName 带标题", () => {
    const trip = buildEditTrip();
    const clipped = clipTripForScope(trip, 'style', undefined, true);
    expect(clipped.days).toHaveLength(0);

    const pkg = buildTaskPackage({
      trip,
      scope: 'style',
      scenario: 'recolor',
      includeBudget: true,
      includeMembers: false,
    });
    // 样式令牌（`:root` CSS 变量）由同源渲染器恒定输出。
    expect(pkg.html).toContain('<style id="trip-tokens">');
    expect(pkg.fileName).toContain(trip.title);
    expect(pkg.fileName).toContain('-给AI改.html');

    // 开场白不含任何界面禁用词。
    expect(pkg.opening).not.toContain('MCP');
    expect(pkg.opening).not.toContain('连接器');
    expect(pkg.opening).not.toContain('Action');
  });
});
