/**
 * 地图视图（可降级）。
 * ---------------------------------------------------------------
 * 【红线 · 地图可降级】
 * - 首选：高德 JS API 2.0（key 来自 `VITE_AMAP_KEY`）；
 * - 降级顺序：`key 缺失` → `SDK 加载失败` → `初始化异常` → **自带示意图** → **地点列表**；
 *   降级**不报错、不阻断浏览**。
 * - 供应商可替换：实际渲染委托给 `src/lib/mapAdapter.ts` 的适配器。
 *
 * 【降级为什么给示意图而不是列表】只给一串「地点 · 坐标」时，用户看到的是清单
 * 而不是地图，会以为地图坏了。因此先给**自带示意图**（`SketchMap`，纯 SVG、
 * 零外部请求、离线可用），列表退成可切换的第二视图，并写明「为什么没有真实地图」。
 *
 * 【数据来源】地图数据来自同源渲染器输出的 `MapPayload`
 * （`#trip-map-data`），**不是**前端另算的一份。
 */

import { useEffect, useRef, useState } from 'react';
import type { MapPayload } from '@tripatlas/shared/renderer';
import { PLACE_TYPE_LABELS } from '@tripatlas/shared/constants';
import type { PlaceType } from '@tripatlas/shared/types';
import { getMapAdapter, type MapInstance } from '../lib/mapAdapter';
import { SketchMap } from './SketchMap';

/** 地图视图属性。 */
export interface MapViewProps {
  /** 渲染器输出的地图序列化数据。 */
  payload: MapPayload | null;
  /** 需要聚焦的地点 key。 */
  focusKeys?: string[];
  /** 渲染器当前的日期 / 方式筛选（降级示意图据此只画相关线段）。 */
  filter?: { day_no?: number; mode?: string };
  /** 是否允许加载真实地图（false 时直接使用公开瓦片示意图）。 */
  enableMap?: boolean;
  /** 地点被点击时的回调。 */
  onSelectPlace?: (key: string) => void;
}

/** 地点列表视图（降级形态之一）。 */
export function PlaceListView({
  payload,
  reason,
  onSelectPlace,
}: {
  payload: MapPayload | null;
  /** 降级原因（写清楚为什么不是地图）。 */
  reason?: string;
  onSelectPlace?: (key: string) => void;
}): JSX.Element {
  const places = payload?.places ?? [];
  if (places.length === 0) {
    return (
      <div className="ta-map-fallback" data-testid="map-fallback">
        <div className="ta-map-fallback__head">地点列表（本次行程没有可落点的地点）</div>
      </div>
    );
  }
  return (
    <div className="ta-map-fallback" data-testid="map-fallback">
      <div className="ta-map-fallback__head">
        {reason ?? '地点列表'} · 坐标系统：GCJ-02 · 共 {places.length} 个地点
      </div>
      <ul className="ta-map-fallback__list">
        {places.map((place) => (
          <li key={place.key} className="ta-map-fallback__item">
            <span
              className="ta-map-fallback__dot"
              style={{
                background: payload?.mode_colors['within'] ?? 'var(--muted)',
              }}
            />
            <span style={{ flex: 1 }}>{place.name}</span>
            <span className="ta-muted ta-small">
              {PLACE_TYPE_LABELS[place.type as PlaceType] ?? place.type}
              {place.lat !== undefined && place.lng !== undefined
                ? ` · ${place.lat.toFixed(3)}, ${place.lng.toFixed(3)}`
                : ' · 无坐标'}
            </span>
            {onSelectPlace ? (
              <button
                type="button"
                className="ta-small"
                style={{ color: 'var(--accent)', background: 'none', border: 'none', cursor: 'pointer' }}
                onClick={() => onSelectPlace(place.key)}
              >
                聚焦
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 地图视图。 */
export function MapView({
  payload,
  focusKeys = [],
  filter,
  enableMap = true,
  onSelectPlace,
}: MapViewProps): JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useRef<MapInstance | null>(null);
  const [degraded, setDegraded] = useState(false);
  const [reason, setReason] = useState('');
  /** 降级后的第二视图：示意图 or 列表。 */
  const [fallbackView, setFallbackView] = useState<'sketch' | 'list'>('sketch');

  /** 初始化地图（只初始化一次；Tab 切换只改显隐，不销毁实例）。 */
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !payload) return undefined;
    const adapter = getMapAdapter();
    if (!enableMap) {
      setDegraded(true);
      setReason('本页关闭了在线地图，使用公开瓦片示意图');
      return undefined;
    }
    if (!adapter.isConfigured()) {
      setDegraded(true);
      setReason('未配置在线地图凭证：下面是示意图 + 高德公开瓦片（不需要 key）');
      return undefined;
    }
    let cancelled = false;
    void adapter
      .createMap(container, payload)
      .then((instance) => {
        if (cancelled) {
          instance?.destroy();
          return;
        }
        if (!instance) {
          setDegraded(true);
          setReason('在线底图加载失败（离线或网络受限）：下面是示意图 + 公开瓦片');
          return;
        }
        instanceRef.current = instance;
        setDegraded(false);
      })
      .catch(() => {
        // 适配器内部一般自己兜住了；万一漏了也不能让页面白屏
        if (!cancelled) {
          setDegraded(true);
          setReason('在线底图初始化异常，下面是自带示意图');
        }
      });
    return () => {
      cancelled = true;
      instanceRef.current?.destroy();
      instanceRef.current = null;
    };
  }, [payload, enableMap]);

  /** 聚焦请求。 */
  useEffect(() => {
    if (focusKeys.length === 0) return;
    instanceRef.current?.focus(focusKeys);
  }, [focusKeys]);

  if (!payload) {
    return (
      <div className="ta-map-fallback" data-testid="map-fallback">
        <div className="ta-map-fallback__head">暂无地点数据</div>
      </div>
    );
  }

  if (degraded) {
    return (
      <div className="ta-map-degraded">
        <div className="ta-map-degraded__bar">
          <span className="ta-map-degraded__reason">{reason}</span>
          <button
            type="button"
            className="ta-map-degraded__switch"
            onClick={() => setFallbackView(fallbackView === 'sketch' ? 'list' : 'sketch')}
          >
            {fallbackView === 'sketch' ? '看列表' : '看示意图'}
          </button>
        </div>
        {fallbackView === 'sketch' ? (
          <SketchMap
            payload={payload}
            focusKeys={focusKeys}
            {...(filter ? { filter } : {})}
            onSelectPlace={onSelectPlace}
          />
        ) : (
          <PlaceListView payload={payload} reason="地点列表" onSelectPlace={onSelectPlace} />
        )}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      data-testid="map-canvas"
      style={{ width: '100%', height: '100%', minHeight: 240, background: 'var(--bg)' }}
    />
  );
}

export default MapView;
