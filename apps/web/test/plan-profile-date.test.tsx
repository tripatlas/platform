/**
 * 补充计划资料页：日期字段走平台日历控件，选择结果按 `YYYY-MM-DD` 保存。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import dayjs from 'dayjs';
import type { Plan } from '../src/data/types';
import { PlanProfilePage } from '../src/pages/PlanProfilePage';
import { getPlan, updatePlan } from '../src/data/repository';

vi.mock('../src/data/repository', () => ({
  getPlan: vi.fn(),
  updatePlan: vi.fn(),
}));

const basePlan: Plan = {
  id: 'plan-1',
  title: '十二月出行',
  origin: '杭州',
  destinations: ['婺源'],
  travelers: 2,
  preferences: [],
  accommodation_standard: '',
  member_roles: [],
  notes: '',
  owner_user_id: 'u1',
  created_at: '2026-12-01T00:00:00.000Z',
  updated_at: '2026-12-01T00:00:00.000Z',
};

/** 渲染资料页并等待表单出现。 */
async function renderProfile(plan: Plan): Promise<void> {
  vi.mocked(getPlan).mockResolvedValue(plan);
  render(
    <MemoryRouter initialEntries={['/plans/plan-1/profile']}>
      <Routes>
        <Route path="/plans/:planId/profile" element={<PlanProfilePage />} />
      </Routes>
    </MemoryRouter>,
  );
  await screen.findByTestId('profile-title');
}

describe('PlanProfilePage · 日期控件', () => {
  beforeEach(() => {
    vi.mocked(getPlan).mockReset();
    vi.mocked(updatePlan).mockReset();
    vi.mocked(updatePlan).mockResolvedValue(undefined);
  });

  it('通过日历选择出发 / 返回日期并保存为 YYYY-MM-DD', async () => {
    await renderProfile(basePlan);
    const month = dayjs().format('YYYY-MM');

    const buttons = screen.getAllByRole('button', { name: /选择日期/ });
    fireEvent.click(buttons[0]!);
    fireEvent.click(screen.getByRole('gridcell', { name: '15' }));
    expect((screen.getByTestId('profile-date-from') as HTMLInputElement).value).toBe(
      `${dayjs().format('YYYY年MM月')}15日`,
    );

    // 返回日期不早于出发日期：15 日之前的日期不可选。
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getAllByRole('button', { name: /选择日期/ })[1]!);
    expect((screen.getByRole('gridcell', { name: '14' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('gridcell', { name: '20' }));
    expect((screen.getByTestId('profile-date-to') as HTMLInputElement).value).toBe(
      `${dayjs().format('YYYY年MM月')}20日`,
    );

    fireEvent.click(screen.getByRole('button', { name: '仅保存' }));
    await waitFor(() => expect(updatePlan).toHaveBeenCalled());
    expect(updatePlan).toHaveBeenCalledWith(
      'plan-1',
      expect.objectContaining({ date_from: `${month}-15`, date_to: `${month}-20` }),
    );
  });

  it('返回日期早于出发日期时保存仍给出校验提示', async () => {
    await renderProfile({ ...basePlan, date_from: '2026-12-16', date_to: '2026-12-10' });
    expect((screen.getByTestId('profile-date-from') as HTMLInputElement).value).toBe(
      '2026年12月16日',
    );
    expect((screen.getByTestId('profile-date-to') as HTMLInputElement).value).toBe(
      '2026年12月10日',
    );

    fireEvent.click(screen.getByRole('button', { name: '仅保存' }));
    expect(await screen.findByText('返回日期不能早于出发日期')).toBeTruthy();
    expect(updatePlan).not.toHaveBeenCalled();
  });
});
