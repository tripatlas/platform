/**
 * 日期 / 方式筛选 → 地图聚焦的联动测试。
 * ---------------------------------------------------------------
 * - 纯函数：日期、方式可各自单独生效，两者皆空则视为无筛选；
 * - 集成：TripSurface 的 `trip:filter` 消费者必须同时读 day_no 与 mode，
 *   并把算出的地点 key 交给 MapView 聚焦。
 */
import { describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import type { MapPayload } from '@tripatlas/shared/renderer';

import { hasTripFilter, segmentsForFilter, TripSurface } from '../src/components/TripSurface';
import { buildReferenceTrip } from '../src/data/referenceTrip';

/** 抓取 TripSurface 传给 MapView 的 focusKeys（不依赖真实地图实现）。 */
const captured = vi.hoisted(() => ({ focusKeys: undefined as string[] | undefined }));
vi.mock('../src/components/MapView', () => ({
  MapView: (props: { focusKeys?: string[] }) => {
    captured.focusKeys = props.focusKeys;
    return <div data-testid="mock-map" />;
  },
}));

/** 最小地图载荷：4 段、2 天、3 种方式。 */
function makePayload(): MapPayload {
  return {
    coordinate_system: 'GCJ-02',
    places: [
      { key: 'a', name: 'A', type: 'city', lat: 1, lng: 2 },
      { key: 'b', name: 'B', type: 'air', lat: 3, lng: 4 },
      { key: 'c', name: 'C', type: 'spot', lat: 5, lng: 6 },
      { key: 'd', name: 'D', type: 'spot', lat: 7, lng: 8 },
      { key: 'e', name: 'E', type: 'spot', lat: 9, lng: 10 },
    ],
    segments: [
      { id: 's1', day_no: 1, mode: 'air', from_key: 'a', to_key: 'b', from: {}, to: {} },
      { id: 's2', day_no: 2, mode: 'air', from_key: 'c', to_key: 'd', from: {}, to: {} },
      { id: 's3', day_no: 1, mode: 'within', from_key: 'b', to_key: 'e', from: {}, to: {} },
      { id: 's4', day_no: 2, mode: 'road', from_key: 'd', to_key: 'e', from: {}, to: {} },
    ],
    mode_colors: { air: '#f00', road: '#0f0', city: '#00f', walk: '#ff0', within: '#0ff' },
  };
}

describe('segmentsForFilter（Web）', () => {
  const payload = makePayload();

  it('仅选方式：筛出该方式的所有段，不限日期', () => {
    expect(segmentsForFilter(payload, { mode: 'air' }).map((s) => s.id)).toEqual(['s1', 's2']);
  });

  it('仅选日期：筛出该天的所有段，不限方式', () => {
    expect(segmentsForFilter(payload, { day_no: 1 }).map((s) => s.id)).toEqual(['s1', 's3']);
  });

  it('日期 + 方式：取交集', () => {
    expect(segmentsForFilter(payload, { day_no: 2, mode: 'air' }).map((s) => s.id)).toEqual(['s2']);
  });

  it('都为空：返回全部段，但 hasTripFilter 判定为无筛选', () => {
    expect(segmentsForFilter(payload, {})).toBe(payload.segments);
    expect(hasTripFilter({})).toBe(false);
    expect(hasTripFilter({ mode: 'air' })).toBe(true);
    expect(hasTripFilter({ day_no: 2 })).toBe(true);
  });
});

describe('TripSurface.onFilter', () => {
  it('派发 mode 事件后，只把该方式端点的 key 交给地图聚焦', () => {
    const trip = buildReferenceTrip();
    render(<TripSurface data={trip} focusKeys={['fallback']} />);

    act(() => {
      document.dispatchEvent(new CustomEvent('trip:filter', { detail: { mode: 'air' } }));
    });

    // 期望值直接由原始 trip 数据算出，不复用被测函数。
    const expected = [...new Set(
      trip.segments.filter((s) => s.mode === 'air').flatMap((s) => [s.from_key, s.to_key]),
    )];
    expect(expected.length).toBeGreaterThan(0);
    expect(captured.focusKeys).toEqual(expected);
  });

  it('日期 + 方式组合生效；两者都为空时回退到默认 focusKeys', () => {
    const trip = buildReferenceTrip();
    render(<TripSurface data={trip} focusKeys={['fallback']} />);

    const airOnDay1 = trip.segments.filter((s) => s.mode === 'air' && s.day_no === 1);
    const day1 = trip.days.find((d) => d.day_no === 1);
    act(() => {
      document.dispatchEvent(new CustomEvent('trip:filter', { detail: { day_no: 1, mode: 'air' } }));
    });
    const expected = [
      ...new Set([
        ...airOnDay1.flatMap((s) => [s.from_key, s.to_key]),
        ...(day1?.place_keys ?? []),
      ]),
    ];
    expect(captured.focusKeys).toEqual(expected);

    act(() => {
      document.dispatchEvent(new CustomEvent('trip:filter', { detail: {} }));
    });
    expect(captured.focusKeys).toEqual(['fallback']);
  });
});
