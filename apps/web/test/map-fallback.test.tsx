/**
 * 地图降级路径测试（红线 2：地图可降级）。
 * ---------------------------------------------------------------
 * - 未配置 `VITE_AMAP_KEY` → 降级为「地点列表视图」，**不报错、不阻断浏览**；
 * - 分享页 `enableMap=false` → 纯列表（省访客侧配额）；
 * - 地图供应商可替换（适配器注册表）。
 */

import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { MapPayload } from '@tripatlas/shared/renderer';
import { MapView, PlaceListView } from '../src/components/MapView';
import {


  amapAdapter,
  getMapAdapter,
  registerMapAdapter,
  setMapAdapter,
} from '../src/lib/mapAdapter';

/** 构造一份地图载荷。 */
const PAYLOAD: MapPayload = {
  coordinate_system: 'GCJ-02',
  places: [
    { key: 'csx', name: '杭州萧山国际机场 T3/T4', lat: 28.18855, lng: 113.226041, type: 'air' },
    { key: 'gz', name: '屯溪老街·黎阳民宿（住宿）', lat: 22.008005, lng: 100.822412, type: 'hotel' },
    { key: 'noxy', name: '无坐标景点', type: 'spot' },
  ],
  segments: [
    {
      id: 's1',
      day_no: 1,
      mode: 'air',
      from_key: 'csx',
      to_key: 'gz',
      from: { lat: 28.18855, lng: 113.226041 },
      to: { lat: 22.008005, lng: 100.822412 },
    },
  ],
  mode_colors: {
    air: '#2563eb',
    road: '#0f766e',
    city: '#b45309',
    walk: '#64748b',
    within: '#7c3aed',
  },
};

describe('地图降级', () => {
  it('未配置 key 时降级为地点列表视图（不报错）', () => {
    expect(amapAdapter.isConfigured()).toBe(false);
    render(<MapView payload={PAYLOAD} />);
    const fallback = screen.getByTestId('map-fallback');
    expect(fallback.textContent).toContain('离线：显示地点列表');
    expect(fallback.textContent).toContain('杭州萧山国际机场 T3/T4');
    expect(fallback.textContent).toContain('屯溪老街·黎阳民宿（住宿）');
    expect(screen.queryByTestId('map-canvas')).toBeNull();
  });

  it('分享页关闭地图时只显示列表', () => {
    render(<MapView payload={PAYLOAD} enableMap={false} />);
    expect(screen.getByTestId('map-fallback')).toBeTruthy();
    expect(screen.queryByTestId('map-canvas')).toBeNull();
  });

  it('没有地图数据时给出提示而不是崩溃', () => {
    render(<MapView payload={null} />);
    expect(screen.getByTestId('map-fallback').textContent).toContain('暂无地点数据');
  });

  it('地点列表标出无坐标的地点', () => {
    render(<PlaceListView payload={PAYLOAD} />);
    const text = screen.getByTestId('map-fallback').textContent ?? '';
    expect(text).toContain('无坐标景点');
    expect(text).toContain('无坐标');
  });

  it('地图供应商可替换（适配器注册表）', () => {
    const original = getMapAdapter();
    expect(original.id).toBe('amap');

    const fakeAdapter = {
      id: 'fake',
      displayName: '测试适配器',
      isConfigured: () => true,
      createMap: async () => null,
    };
    registerMapAdapter(fakeAdapter);
    expect(setMapAdapter('fake')).toBe(true);
    expect(getMapAdapter().id).toBe('fake');

    // 未注册的 id 不允许切换
    expect(setMapAdapter('not-exist')).toBe(false);
    expect(getMapAdapter().id).toBe('fake');

    // 还原
    expect(setMapAdapter(original.id)).toBe(true);
  });
});
