/**
 * 分享页的联动与 App 内 / 导出 HTML 必须一致：
 * 费用筛选 → 明细 + 地图；看点 / 交通 → 地图；地图点击看板可用。
 * 分享页仍只读、只含行程域，且不再出现预算估算看板。
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

import { SharePage } from '../src/pages/SharePage';
import { buildPublicPlanDto } from '../src/data/publicDto';
import { getPublicPlan } from '../src/data/repository';
import { buildReferenceTrip } from '../src/data/referenceTrip';

vi.mock('../src/data/repository', async () => {
  const actual = await vi.importActual<typeof import('../src/data/repository')>(
    '../src/data/repository',
  );
  return { ...actual, getPublicPlan: vi.fn() };
});

/** 渲染分享路由。 */
function renderShare(): ReturnType<typeof render> {
  return render(
    <MemoryRouter initialEntries={['/share/tok']}>
      <Routes>
        <Route path="/share/:token" element={<SharePage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('分享页同源联动', () => {
  it('费用/看点/交通都联动地图，且不显示预算估算看板', async () => {
    const trip = buildReferenceTrip();
    const dto = buildPublicPlanDto({
      shareId: 'tok',
      includeBudget: true,
      showMembers: false,
      includeNotes: true,
      trip,
      phases: [],
      members: [],
      generatedAt: '2031-01-01T00:00:00.000Z',
    });
    vi.mocked(getPublicPlan).mockResolvedValue(dto);

    const view = renderShare();
    expect(await screen.findByText('你正在查看只读分享视图')).toBeTruthy();
    expect(screen.queryByText(/行程预算估算/)).toBeNull();

    // 每次现查，避免拿到尚未 portal 完成的 #map 引用。
    const lineCount = (): number =>
      view.container.querySelectorAll('#map .ta-sketch__canvas line').length;
    await waitFor(() => expect(lineCount()).toBeGreaterThan(1));
    const host = view.container.querySelector<HTMLElement>('.trip-render-host')!;
    const allLines = lineCount();

    const category = host.querySelector<HTMLButtonElement>(
      '#costtypebar button[data-ctype]:not([data-ctype=""])',
    )!;
    const beforeRows = host.querySelectorAll('#costdetail tr:not(.daygrp):not(.sum)').length;
    fireEvent.click(category);
    await waitFor(() => {
      expect(host.querySelectorAll('#costdetail tr:not(.daygrp):not(.sum)').length).toBeLessThan(
        beforeRows,
      );
      expect(lineCount()).toBeLessThan(allLines);
    });

    const spot = host.querySelector<HTMLElement>('.spot[data-key]')!;
    fireEvent.click(spot);
    expect(await screen.findByTestId('map-info-card')).toBeTruthy();

    const mini = host.querySelector<HTMLElement>('.mini[data-segment-id]')!;
    fireEvent.click(mini);
    await waitFor(() => {
      expect(lineCount()).toBeGreaterThan(0);
      expect(lineCount()).toBeLessThan(allLines);
    });
  });
});
