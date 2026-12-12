/**
 * 地图适配器（**供应商可替换**）。
 * ---------------------------------------------------------------
 * 【红线 · 地图可降级】
 * - 高德 JS API 2.0 的 key 来自 `VITE_AMAP_KEY`；
 * - key 缺失 / SDK 加载失败 / 初始化异常时，`createMap()` 返回 `null`，
 *   页面降级为「地点列表视图」，**不报错、不阻断浏览**；
 * - 地图供应商**不写死**：任何实现 `MapAdapter` 的对象都能通过
 *   `registerMapAdapter()` 顶替（不做数据迁移，不绑定任何一家厂商）。
 *
 * 【配色】线段颜色取自渲染器给出的 `payload.mode_colors`
 * （来自共享包的受保护令牌表），**不在此处硬编码**。
 */

import type { MapPayload } from '@tripatlas/shared/renderer';

/** 地图实例。 */
export interface MapInstance {
  /** 聚焦若干地点（沿用参考模板的 `fitZoom` 语义：两端必须都在视野内）。 */
  focus: (keys: string[]) => void;
  /** 销毁实例。 */
  destroy: () => void;
}

/** 地图适配器接口。 */
export interface MapAdapter {
  /** 适配器 id。 */
  readonly id: string;
  /** 展示名。 */
  readonly displayName: string;
  /** 是否已配置（没有 key 就直接降级，不发任何网络请求）。 */
  isConfigured: () => boolean;
  /**
   * 创建地图实例。
   *
   * @param container 容器元素
   * @param payload 渲染器输出的地图序列化数据
   * @returns 地图实例；任何失败都返回 `null`（降级到地点列表）
   */
  createMap: (container: HTMLElement, payload: MapPayload) => Promise<MapInstance | null>;
}

/** 高德 JS API 2.0 的最小类型声明（只用到本项目需要的部分）。 */
interface AMapLike {
  Map: new (
    container: HTMLElement,
    options: Record<string, unknown>,
  ) => AMapMapInstance;
  Marker: new (options: Record<string, unknown>) => AMapOverlay;
  Polyline: new (options: Record<string, unknown>) => AMapOverlay;
  LngLat: new (lng: number, lat: number) => unknown;
}

interface AMapOverlay {
  setMap?: (map: unknown) => void;
}

interface AMapMapInstance {
  add: (overlay: unknown) => void;
  setFitView: (overlays?: unknown[]) => void;
  getZoom: () => number;
  setZoom: (zoom: number) => void;
  destroy: () => void;
}

/** 高德 JS API 加载状态。 */
let amapPromise: Promise<AMapLike | null> | null = null;

/** 读取高德 key。 */
export function getAmapKey(): string {
  return (import.meta.env.VITE_AMAP_KEY as string | undefined)?.trim() ?? '';
}

/**
 * 动态加载高德 JS API 2.0。
 *
 * @returns SDK 对象；加载失败返回 `null`（调用方降级）。
 */
function loadAmap(): Promise<AMapLike | null> {
  if (amapPromise) return amapPromise;
  const key = getAmapKey();
  if (!key) {
    amapPromise = Promise.resolve(null);
    return amapPromise;
  }
  amapPromise = new Promise<AMapLike | null>((resolve) => {
    if (typeof window === 'undefined') {
      resolve(null);
      return;
    }
    const existing = (window as unknown as { AMap?: AMapLike }).AMap;
    if (existing) {
      resolve(existing);
      return;
    }
    const script = document.createElement('script');
    script.src = `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(key)}`;
    script.async = true;
    script.onload = () => {
      resolve((window as unknown as { AMap?: AMapLike }).AMap ?? null);
    };
    script.onerror = () => resolve(null);
    document.head.appendChild(script);
  });
  return amapPromise;
}

/** 高德适配器。 */
export const amapAdapter: MapAdapter = {
  id: 'amap',
  displayName: '高德地图',
  isConfigured: () => getAmapKey().length > 0,
  createMap: async (container: HTMLElement, payload: MapPayload): Promise<MapInstance | null> => {
    const sdk = await loadAmap();
    if (!sdk) return null;
    try {
      const map = new sdk.Map(container, {
        zoom: 9,
        viewMode: '2D',
        mapStyle: 'amap://styles/whitesmoke',
      });
      const markers: unknown[] = [];
      for (const place of payload.places) {
        if (place.lat === undefined || place.lng === undefined) continue;
        const marker = new sdk.Marker({
          position: new sdk.LngLat(place.lng, place.lat),
          title: place.name,
        });
        map.add(marker);
        markers.push(marker);
      }
      for (const segment of payload.segments) {
        if (segment.from.lat === undefined || segment.from.lng === undefined) continue;
        if (segment.to.lat === undefined || segment.to.lng === undefined) continue;
        const polyline = new sdk.Polyline({
          path: [
            new sdk.LngLat(segment.from.lng, segment.from.lat),
            new sdk.LngLat(segment.to.lng, segment.to.lat),
          ],
          strokeColor: payload.mode_colors[segment.mode] ?? '#64748b',
          strokeWeight: 4,
          strokeOpacity: 0.85,
        });
        map.add(polyline);
      }
      if (markers.length > 0) map.setFitView(markers);
      return {
        focus: (keys: string[]): void => {
          const wanted = new Set(keys);
          const targets = payload.places.filter(
            (place) =>
              wanted.has(place.key) &&
              place.lat !== undefined &&
              place.lng !== undefined,
          );
          if (targets.length === 0) return;
          const overlays = targets.map(
            (place) =>
              new sdk.Marker({
                position: new sdk.LngLat(place.lng as number, place.lat as number),
                title: place.name,
              }),
          );
          map.add(overlays);
          map.setFitView(overlays);
        },
        destroy: () => map.destroy(),
      };
    } catch {
      // 初始化异常一律降级，不抛给页面。
      return null;
    }
  },
};

/** 适配器注册表。 */
const registry = new Map<string, MapAdapter>([[amapAdapter.id, amapAdapter]]);

/** 当前使用的适配器 id。 */
let activeAdapterId = amapAdapter.id;

/**
 * 注册一个地图适配器（**供应商可替换**的入口）。
 *
 * @param adapter 适配器
 */
export function registerMapAdapter(adapter: MapAdapter): void {
  registry.set(adapter.id, adapter);
}

/**
 * 切换当前使用的地图适配器。
 *
 * @param id 适配器 id
 * @returns 是否切换成功（id 不存在时返回 false）
 */
export function setMapAdapter(id: string): boolean {
  if (!registry.has(id)) return false;
  activeAdapterId = id;
  return true;
}

/** 取当前适配器。 */
export function getMapAdapter(): MapAdapter {
  return registry.get(activeAdapterId) ?? amapAdapter;
}
