/**
 * 地图视图（可降级）。
 * ---------------------------------------------------------------
 * 【红线 · 地图可降级】
 * - 首选：高德 / 腾讯在线地图（由 `src/lib/mapAdapter.ts` 的适配器决定，靠凭证启用）；
 * - 降级形态**唯一**：`key 缺失 / SDK 初始化失败 / 5s 未就绪 / 离线` 一律渲染
 *   **自带示意图**（`SketchMap`：公开瓦片 + SVG 点线），**不白屏、不报错**；
 *   瓦片也拉不到时只剩 SVG 点线，仍可看行程。
 * - 供应商可替换：实际渲染委托给 `src/lib/mapAdapter.ts` 的适配器。
 *
 * 【为什么降级只留示意图（不再给「地点列表」）】只给一串「地点 · 坐标」时，
 * 用户看到的是清单而不是地图，会以为地图坏了。示意图即使瓦片被拦也仍有
 * 点线骨架，是「像地图」的最小保底形态。故已**删除**「看列表/看示意图」切换。
 *
 * 【数据来源】地图数据来自同源渲染器输出的 `MapPayload`
 * （`#trip-map-data`），**不是**前端另算的一份。
 */

import { useEffect, useRef, useState } from 'react';
import type { MapPayload } from '@tripatlas/shared/renderer';
import type { PlaceCard } from '@tripatlas/shared/renderer';
import {
  getMapAdapter,
  isMapConfigured,
  type MapFilter,
  type MapInstance,
} from '../lib/mapAdapter';
import { SketchMap } from './SketchMap';

/** 地图视图属性。 */
export interface MapViewProps {
  /** 渲染器输出的地图序列化数据。 */
  payload: MapPayload | null;
  /** 需要聚焦的地点 key。 */
  focusKeys?: string[];
  /** 渲染器当前的日期 / 方式 / 费用类型筛选（降级示意图据此只画相关线段）。 */
  filter?: MapFilter;
  /** 单点聚焦（点击「看点」时传入地点 key）。 */
  spotKey?: string;
  /** 点击当日交通段时的两个端点（地图聚焦这一段）。 */
  segmentKeys?: string[];
  /** 地图点击看板内容（由共享渲染器构建，宿主只摆放纯文本）。 */
  placeCard?: PlaceCard;
  /** 清除单点聚焦，回到筛选视野。 */
  onClearSpot?: () => void;
  /** 是否允许加载真实地图（false 时直接使用公开瓦片示意图）。 */
  enableMap?: boolean;
  /** 地点被点击时的回调。 */
  onSelectPlace?: (key: string) => void;
}

/** 地图视图。 */
export function MapView({
  payload,
  focusKeys = [],
  filter,
  spotKey = '',
  segmentKeys = [],
  placeCard,
  onClearSpot,
  enableMap = true,
  onSelectPlace,
}: MapViewProps): JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const instanceRef = useRef<MapInstance | null>(null);
  /** 最新聚焦参数：建图完成时 effect 不会重跑，需要从这里取当前值。 */
  const focusRef = useRef<{
    focusKeys: string[];
    spotKey: string;
    segmentKeys: string[];
  }>({ focusKeys, spotKey, segmentKeys });
  const filterRef = useRef<MapFilter | undefined>(filter);
  filterRef.current = filter;

  /** 点落点 → 单点聚焦 + 看板（点击回调由宿主保存筛选状态）。 */
  const selectPlace = (key: string): void => {
    onSelectPlace?.(key);
  };

  /** 聚焦优先级：单点看点 > 交通段两端 > 日期/方式筛选。 */
  const focusTarget = (): string[] => {
    if (spotKey) return [spotKey];
    if (segmentKeys.length > 0) return segmentKeys;
    return focusKeys;
  };
  const [degraded, setDegraded] = useState(false);
  const [reason, setReason] = useState('');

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
    // 统一口径：只看「当前适配器是否配置好」（不允许各处自己判断 key）。
    if (!isMapConfigured()) {
      setDegraded(true);
      setReason('未配置在线地图凭证：下面是示意图 + 高德公开瓦片（不需要 key）');
      return undefined;
    }
    let cancelled = false;
    void adapter
      .createMap(container, payload, selectPlace)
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
        // 首次建图时把当前筛选/看点视野补上：focus effect 不依赖 ref 变化。
        instance.applyFilter?.(filterRef.current ?? null);
        const current = focusRef.current;
        instance.focus(
          current.spotKey
            ? [current.spotKey]
            : current.segmentKeys.length > 0
              ? current.segmentKeys
              : current.focusKeys,
        );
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

  /** 聚焦请求（空数组 = 回到全程视野；单点看点优先于筛选）。 */
  useEffect(() => {
    focusRef.current = { focusKeys, spotKey, segmentKeys };
    instanceRef.current?.focus(focusTarget());
  }, [focusKeys, spotKey, segmentKeys]);

  /** 筛选变化：真实底图与降级示意图一样，都收敛可见路段。 */
  useEffect(() => {
    instanceRef.current?.applyFilter?.(filter ?? null);
  }, [filter, degraded]);

  /** 地图点击看板：文案由共享渲染器 buildPlaceCard 产出，这里只摆纯文本节点。 */
  const infoCard = spotKey && placeCard?.title ? (
    <div className="ta-map-popup" data-testid="map-info-card" role="dialog" aria-label={`${placeCard.title} 看板`}>
      <div className="ta-map-popup__head">
        <b>{placeCard.title}</b>
        {onClearSpot ? (
          <button type="button" onClick={onClearSpot} aria-label="关闭看板">
            ✕
          </button>
        ) : null}
      </div>
      {placeCard.lines.map((line, index) => (
        <div className="ta-map-popup__row" key={`${spotKey}-line-${index}`}>
          {line}
        </div>
      ))}
      {placeCard.link ? (
        <div className="ta-map-popup__row">
          <a href={placeCard.link.href} target="_blank" rel="noreferrer">
            {placeCard.link.label}
          </a>
        </div>
      ) : null}
    </div>
  ) : null;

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
        {infoCard}
        <div className="ta-map-degraded__bar">
          <span className="ta-map-degraded__reason">{reason}</span>
        </div>
        <SketchMap
          payload={payload}
          focusKeys={focusKeys}
          segmentKeys={segmentKeys}
          {...(filter ? { filter } : {})}
          {...(spotKey ? { spotKey } : {})}
          {...(onClearSpot ? { onClearSpot } : {})}
          onSelectPlace={selectPlace}
        />
      </div>
    );
  }

  return (
    <>
      <div
        ref={containerRef}
        data-testid="map-canvas"
        style={{ width: '100%', height: '100%', minHeight: 240, background: 'var(--bg)' }}
      />
      {infoCard}
    </>
  );
}

export default MapView;
