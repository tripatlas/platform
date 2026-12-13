/**
 * 同源渲染宿主（**红线：同源渲染的唯一挂载点**）。
 * ---------------------------------------------------------------
 * 【红线】行程内容**只有一份实现** —— `@tripatlas/shared/renderer`。
 * 本组件**不做任何行程内容渲染**，只负责：
 * 1. 调用共享包的 `renderTripHtml()` 得到完整 HTML 文档；
 * 2. 通过 `src/lib/cssScope.ts` 给渲染器 CSS 加作用域，避免污染 App 外壳；
 * 3. 把 body 内容挂载到 DOM，并**执行共享包生成的同一段运行时脚本**
 *    （日期/方式筛选、Tab 激活态、侧栏折叠、地图数据交接）；
 * 4. 把渲染器输出的 `#map` 容器交给 `MapView`（地图本身不是渲染器的一部分）。
 *
 * ⛔ **绝不允许**在此处或任何页面里用 React 组件"重画"行程 HTML ——
 * 那会破坏「App 里看到的 = AI 侧预览的 = 导出的 HTML」这一核心承诺
 * 。
 */

import { useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { MapPayload, RenderLayout } from '@tripatlas/shared/renderer';
import type { StyleTokenMap } from '@tripatlas/shared/styles';
import type { TripData } from '@tripatlas/shared/types';
import { activateTripRuntime, buildTripArtifacts, mirrorBodyClass } from '../lib/tripRender';
import { MapView } from './MapView';

/** 同源渲染宿主属性。 */
export interface TripSurfaceProps {
  /** 行程数据（唯一真源）。 */
  data: TripData;
  /** 样式令牌覆盖（L3 层）。 */
  styleTokens?: StyleTokenMap;
  /** 需要聚焦的地点 key。 */
  focusKeys?: string[];
  /** 是否允许加载真实地图（分享页默认关闭）。 */
  enableMap?: boolean;
  /** 外部可用的宿主元素引用（用于驱动渲染器筛选）。 */
  hostRef?: RefObject<HTMLDivElement>;
  /** 高度样式。 */
  height?: string;
  /**
   * 渲染布局。
   * - `embedded`（默认）：页面内嵌 —— `#app` 填满宿主容器，隐藏渲染器自带的标题；
   * - `standalone`：完整双栏（用于独立预览 / 分享页整屏展示）。
   */
  layout?: RenderLayout;
}

/**
 * 解析渲染器输出的地图数据。
 *
 * @param text `#trip-map-data` 脚本内容
 * @returns 地图载荷（解析失败返回 null）
 */
export function parseMapPayload(text: string | null | undefined): MapPayload | null {
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && 'places' in (parsed as Record<string, unknown>)) {
      return parsed as MapPayload;
    }
    return null;
  } catch {
    return null;
  }
}

/** 同源渲染宿主。 */
export function TripSurface({
  data,
  styleTokens,
  focusKeys = [],
  enableMap = true,
  hostRef,
  height,
  layout = 'embedded',
}: TripSurfaceProps): JSX.Element {
  const internalRef = useRef<HTMLDivElement | null>(null);
  const targetRef = hostRef ?? internalRef;
  const [mapElement, setMapElement] = useState<HTMLElement | null>(null);
  const [payload, setPayload] = useState<MapPayload | null>(null);
  /**
   * 渲染器筛选（日期 chip）触发的聚焦点。
   *
   * 【为什么由宿主接这个事件】日期筛选的状态机在渲染器运行时里（唯一真源），
   * 它筛完会 `emit('trip:filter', {day_no})`。地图是宿主接管的部分，
   * 所以「筛到 D2 就把地图收到 D2 的范围」这件事只能在宿主做 ——
   * 不能让渲染器知道地图，也不能让地图自己再存一份筛选状态。
   */
  const [filterKeys, setFilterKeys] = useState<string[]>([]);

  // 渲染产物：fragment 是**共享包产出的原始 HTML**，一字不改。
  const artifacts = buildTripArtifacts(data, {
    layout,
    ...(styleTokens ? { styleTokens } : {}),
  });

  useEffect(() => {
    const host = targetRef.current;
    if (!host) return undefined;

    // 1) 挂载共享包产出的 body 内容。
    host.innerHTML = artifacts.fragment;

    // 2) 执行共享包生成的**同一段**运行时脚本（React 的 innerHTML 不会自动执行 script）。
    activateTripRuntime(host);

    // 3) 折叠态镜像：渲染器把状态写在 `document.body.collapsed` 上。
    const cleanupMirror = mirrorBodyClass(host);

    // 4) 取出地图数据并清空地图占位（地图由 MapView 接管）。
    const mapScript = host.querySelector('#trip-map-data');
    setPayload(parseMapPayload(mapScript?.textContent));
    const mapContainer = host.querySelector<HTMLElement>('#map');
    if (mapContainer) {
      mapContainer.innerHTML = '';
      setMapElement(mapContainer);
    } else {
      setMapElement(null);
    }

    return () => {
      cleanupMirror();
      host.innerHTML = '';
      setMapElement(null);
    };
  }, [artifacts.fragment, targetRef]);

  /** 监听渲染器的筛选事件 → 算出当天涉及的地点，交给地图聚焦。 */
  useEffect(() => {
    if (!payload) return undefined;
    const onFilter = (event: Event): void => {
      const detail = (event as CustomEvent<{ day_no?: number }>).detail;
      const dayNo = detail?.day_no;
      if (!dayNo) {
        setFilterKeys([]);
        return;
      }
      const keys = new Set<string>();
      for (const segment of payload.segments) {
        if (segment.day_no !== dayNo) continue;
        keys.add(segment.from_key);
        keys.add(segment.to_key);
      }
      setFilterKeys([...keys]);
    };
    document.addEventListener('trip:filter', onFilter);
    return () => document.removeEventListener('trip:filter', onFilter);
  }, [payload]);

  return (
    <>
      {/*
        渲染器 CSS（已加 `.trip-render-host` 作用域前缀）。
        必须是宿主的**兄弟节点**：挂载时会整体替换宿主的 innerHTML。
      */}
      <style data-testid="trip-scoped-css" dangerouslySetInnerHTML={{ __html: artifacts.scopedCss }} />
      <div
        ref={targetRef}
        className="trip-render-host"
        data-testid="trip-render-host"
        style={height ? { height } : undefined}
      />
      {mapElement
        ? createPortal(
            <MapView
              payload={payload}
              focusKeys={filterKeys.length > 0 ? filterKeys : focusKeys}
              enableMap={enableMap}
            />,
            mapElement,
          )
        : null}
    </>
  );
}

export default TripSurface;
