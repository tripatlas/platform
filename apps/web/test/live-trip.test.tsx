/**
 * 「在路上」必须逐节点推进，而不是把一天平铺成长页。
 * ---------------------------------------------------------------
 * 轻量 mock 掉仓储与权限：本用例只验证节点定位与上一/下一个交互，
 * 记账口径由服务端与共享包测试覆盖。
 */
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';

import { LiveTripPage } from '../src/pages/LiveTripPage';
import { buildReferenceTrip } from '../src/data/referenceTrip';
import type { Permissions } from '../src/hooks/usePermissions';

vi.mock('../src/data/repository', () => ({
  computeShares: vi.fn(() => []),
  createExpense: vi.fn(async () => undefined),
  listExpenses: vi.fn(async () => []),
  listMembers: vi.fn(async () => [
    {
      id: 'member-1',
      plan_id: 'plan-1',
      user_id: 'user-1',
      role: 'owner',
      display_name: '我',
      status: 'active',
      seq: 0,
      joined_at: '2031-01-01T00:00:00.000Z',
    },
  ]),
  sharesToRecord: vi.fn(() => []),
}));

vi.mock('../src/hooks/usePermissions', () => ({
  usePermissions: (): Partial<Permissions> => ({ myMemberId: 'member-1', can: () => true }),
}));

describe('「在路上」节点切换', () => {
  it('只展示当前节点，并支持上一个 / 下一个推进', () => {
    localStorage.clear();
    const trip = buildReferenceTrip();
    render(<LiveTripPage planId="plan-1" trip={trip} />);

    const progress = (): string => document.querySelector('[data-testid="live-progress"]')?.textContent ?? '';
    const indexOf = (): number => Number(/第 (\d+) \//.exec(progress())?.[1] ?? '0');
    const firstIndex = indexOf();
    expect(firstIndex).toBeGreaterThan(0);
    const firstLabel = document.querySelector('[data-testid="live-current-label"]')?.textContent ?? '';
    expect(firstLabel.length).toBeGreaterThan(0);

    fireEvent.click(document.querySelector('[data-testid="live-next"]')!);
    expect(indexOf()).toBe(firstIndex + 1);
    const secondLabel = document.querySelector('[data-testid="live-current-label"]')?.textContent ?? '';
    expect(secondLabel).not.toBe(firstLabel);

    fireEvent.click(document.querySelector('[data-testid="live-prev"]')!);
    expect(indexOf()).toBe(firstIndex);
    expect(document.querySelector('[data-testid="live-current-label"]')?.textContent).toBe(firstLabel);
  });

  it('「接下来」只列后续节点，不把当天全部节点平铺', () => {
    localStorage.clear();
    const trip = buildReferenceTrip();
    render(<LiveTripPage planId="plan-1" trip={trip} />);

    const leads = document.querySelectorAll('[data-testid="live-current-text"]');
    expect(leads.length).toBe(1);
    const upcoming = document.querySelectorAll('[data-testid="live-upcoming-item"]');
    expect(upcoming.length).toBeLessThanOrEqual(5);
  });
});
