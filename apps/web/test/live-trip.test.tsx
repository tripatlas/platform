import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';

import { LiveTripPage } from '../src/pages/LiveTripPage';
import { buildReferenceTrip } from '../src/data/referenceTrip';
import type { Permissions } from '../src/hooks/usePermissions';

vi.mock('../src/api/client', () => ({
  api: {
    listExpenses: vi.fn().mockResolvedValue([]),
    createExpense: vi.fn(),
    updatePlan: vi.fn(),
  },
}));

vi.mock('../src/hooks/usePermissions', () => ({
  usePermissions: (): Partial<Permissions> => ({ myMemberId: 'member-1', can: () => true }),
}));

describe('「在路上」当天展开', () => {
  it('Web 端完整展开当天的所有时段节点，不提供切换控件', () => {
    localStorage.clear();
    const trip = buildReferenceTrip();
    render(<LiveTripPage planId="plan-1" trip={trip} />);

    // 当天节点全部在页面上（Web 端不需要逐节点/逐时段切换）。
    expect(document.querySelectorAll('[data-live-node]').length).toBeGreaterThan(1);

    // 不再渲染任何时段切换 / 上一个 / 下一个控件。
    for (const id of ['live-progress', 'live-current-label', 'live-prev', 'live-next']) {
      expect(document.querySelector(`[data-testid="${id}"]`)).toBeNull();
    }
    expect(document.querySelector('.ta-board__slots')).toBeNull();
  });

  it('当天节点按时段分组展示，当前节点有定位标记', () => {
    localStorage.clear();
    const trip = buildReferenceTrip();
    render(<LiveTripPage planId="plan-1" trip={trip} />);

    // 逐条定位（点某一条会把它设为当前）。
    const rows = document.querySelectorAll<HTMLElement>('[data-live-node]');
    fireEvent.click(rows[0]!);
    expect(
      document.querySelectorAll('.ta-board__row--current, .ta-board__lead--current').length,
    ).toBeGreaterThan(0);
  });
});
