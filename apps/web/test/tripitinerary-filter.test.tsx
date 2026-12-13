/**
 * 行程筛选 chip → 下方日卡片联动。
 * ---------------------------------------------------------------
 * `trip:filter` 事件只由渲染器运行时派发；本用例直接点击渲染器产出的 chip，
 * 证明日期 / 方式确实会重新渲染 `#daylist`，而不只是改变地图聚焦。
 */
import { describe, expect, it } from 'vitest';
import { fireEvent, render } from '@testing-library/react';

import { TripSurface } from '../src/components/TripSurface';
import { buildReferenceTrip } from '../src/data/referenceTrip';

/** 当前渲染出的日卡片编号。 */
function renderedDays(host: HTMLElement): number[] {
  return [...host.querySelectorAll('.daycard')].map((card) => Number(card.getAttribute('data-d')));
}

describe('行程筛选 chip 联动', () => {
  it('点击 D2 → 只保留 D2 的日卡片', () => {
    const trip = buildReferenceTrip();
    const { container } = render(<TripSurface data={trip} enableMap={false} />);
    const host = container.querySelector<HTMLElement>('.trip-render-host');
    expect(host).not.toBeNull();
    expect(renderedDays(host!).length).toBe(trip.days.length);

    fireEvent.click(host!.querySelector('#daybar button[data-day="2"]')!);
    expect(renderedDays(host!)).toEqual([2]);
  });

  it('点击「方式」→ 只保留含该方式交通段的日子', () => {
    const trip = buildReferenceTrip();
    const { container } = render(<TripSurface data={trip} enableMap={false} />);
    const host = container.querySelector<HTMLElement>('.trip-render-host');
    expect(host).not.toBeNull();

    const mode = trip.segments[0]!.mode;
    const expected = trip.days
      .filter((day) => trip.segments.some((segment) => segment.day_no === day.day_no && segment.mode === mode))
      .map((day) => day.day_no);
    expect(expected.length).toBeGreaterThan(0);

    fireEvent.click(host!.querySelector(`#typebar button[data-mode="${mode}"]`)!);
    expect(renderedDays(host!)).toEqual(expected);
    expect(expected.length).toBeLessThan(trip.days.length);
  });

  it('日期 + 方式同时生效，再点「全部」恢复完整列表', () => {
    const trip = buildReferenceTrip();
    const { container } = render(<TripSurface data={trip} enableMap={false} />);
    const host = container.querySelector<HTMLElement>('.trip-render-host');
    expect(host).not.toBeNull();

    fireEvent.click(host!.querySelector('#daybar button[data-day="2"]')!);
    const mode = trip.segments.find((segment) => segment.day_no === 2)!.mode;
    fireEvent.click(host!.querySelector(`#typebar button[data-mode="${mode}"]`)!);
    expect(renderedDays(host!)).toEqual([2]);

    fireEvent.click(host!.querySelector('#daybar button[data-day="0"]')!);
    fireEvent.click(host!.querySelector('#typebar button[data-mode=""]')!);
    expect(renderedDays(host!)).toEqual(trip.days.map((day) => day.day_no));
  });
});
