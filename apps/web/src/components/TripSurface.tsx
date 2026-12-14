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
import {
  annotateEditableAnchors,
  buildPlaceCard,
  type MapPayload,
  type RenderLayout,
} from '@tripatlas/shared/renderer';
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
  /** 是否允许加载真实地图（分享页也开启；无 key 时自动降级为公开瓦片示意图）。 */
  enableMap?: boolean;
  /**
   * 是否渲染地图区域（默认 true）。
   *
   * 【为什么需要】分享链接有「在地图上看」这个**链接级开关**（R8）：
   * 关掉时分享页只留行程文字。地图列是渲染器骨架的一部分，宿主要是不管它，
   * 就会留下一条 420px 左栏 + 一片空白地图列。因此关掉时隐藏地图容器、
   * 让左栏吃满整行，并且**不再挂载** `MapView`（不做无意义的地图请求）。
   */
  showMapArea?: boolean;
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

/** 渲染器 `trip:filter` 事件的 detail（day_no / mode / category 都可能缺省）。 */
export interface TripFilterDetail {
  day_no?: number;
  mode?: string;
  /** 费用页的「类型」筛选。 */
  category?: string;
  /** 费用页的「日期」筛选（与类型取交集）。 */
  cost_day_no?: number;
  /**
   * 费用筛选允许的日期集合（宿主算出，供降级示意图收敛线段）。
   * 字段**存在**即表示费用筛选在生效：空数组 = 类型与日期交集为空（不放松约束）。
   */
  days?: number[];
}

/** 是否带有效筛选条件：day_no 为正数，或 mode / category / cost_day_no 非空。 */
export function hasTripFilter(filter: TripFilterDetail | undefined | null): boolean {
  return (
    (typeof filter?.day_no === 'number' && filter.day_no > 0) ||
    (typeof filter?.mode === 'string' && filter.mode !== '') ||
    (typeof filter?.category === 'string' && filter.category !== '') ||
    (typeof filter?.cost_day_no === 'number' && filter.cost_day_no > 0)
  );
}

/**
 * 按日期 / 方式筛选交通段 —— 与客户端 `TripHtmlView` 保持同一套规则。
 *
 * - `day_no` 有效：只保留该天的段；
 * - `mode` 有效：只保留该方式的段；
 * - 两者都无效：返回全部段。
 */
export function segmentsForFilter(
  payload: MapPayload,
  filter: TripFilterDetail | undefined | null,
): MapPayload['segments'] {
  const byDay = typeof filter?.day_no === 'number' && filter.day_no > 0;
  const byMode = typeof filter?.mode === 'string' && filter.mode !== '';
  // `days` 字段存在即表示费用筛选在生效：空数组 = 类型与日期交集为空，一条段都不留。
  const hasDays = Array.isArray(filter?.days);
  const daySet = new Set(hasDays ? filter.days : []);
  if (!byDay && !byMode && !hasDays) return payload.segments;
  return payload.segments.filter(
    (segment) =>
      (!byDay || segment.day_no === filter.day_no) &&
      (!byMode || segment.mode === filter.mode) &&
      (!hasDays || daySet.has(segment.day_no)),
  );
}

/** 同源渲染宿主。 */
export function TripSurface({
  data,
  styleTokens,
  focusKeys = [],
  enableMap = true,
  showMapArea = true,
  hostRef,
  height,
  layout = 'embedded',
}: TripSurfaceProps): JSX.Element {
  const internalRef = useRef<HTMLDivElement | null>(null);
  const targetRef = hostRef ?? internalRef;
  const [mapElement, setMapElement] = useState<HTMLElement | null>(null);
  const [payload, setPayload] = useState<MapPayload | null>(null);
  /**
   * `#side` 的滚动位置（跨 innerHTML 整体替换保留）。
   *
   * 【为什么需要】本组件的 effect 依赖 `artifacts.fragment`，`data` 一变就把
   * `host.innerHTML` 整体换掉 —— 新的 `#side` 是**全新元素**，`scrollTop` 归零。
   * 就地编辑每改一处都会换一次 data，于是「改到第 5 天会被弹回第 1 天」。
   * 所以替换前记录、替换后恢复（渲染器自带的筛选重画同理受益）。
   */
  const sideScrollRef = useRef(0);
  /**
   * 渲染器筛选（日期 / 方式 chip）触发的聚焦点。
   *
   * 【为什么由宿主接这个事件】筛选状态机在渲染器运行时里（唯一真源），
   * 它筛完会 `emit('trip:filter', {day_no, mode})`。地图是宿主接管的部分，
   * 所以「筛到 D2 / 飞机就把地图收到对应范围」这件事只能在宿主做 ——
   * 不能让渲染器知道地图，也不能让地图自己再存一份筛选状态。
   */
  const [filterKeys, setFilterKeys] = useState<string[]>([]);
  /** 当前筛选条件（日期 / 方式 / 费用类型），降级示意图用它只画相关线段与落点。 */
  const [filterDetail, setFilterDetail] = useState<TripFilterDetail>({});
  /** 点「看点」聚焦的单个地点；空串 = 不聚焦。 */
  const [spotKey, setSpotKey] = useState('');
  /** 点当日交通段时聚焦的两个端点。 */
  const [segmentKeys, setSegmentKeys] = useState<string[]>([]);

  // 渲染产物：fragment 是**共享包产出的原始 HTML**，一字不改。
  const artifacts = buildTripArtifacts(data, {
    layout,
    ...(styleTokens ? { styleTokens } : {}),
  });

  useEffect(() => {
    const host = targetRef.current;
    if (!host) return undefined;

    // 0) 换 data 之前先把上一次的滚动位置接上（上一次的清理函数已经存好）。
    //    挂载首帧 `sideScrollRef` 为 0，不做任何写入 → 行为与以前完全一致。

    // 1) 挂载共享包产出的 body 内容。
    host.innerHTML = artifacts.fragment;

    // 2) 执行共享包生成的**同一段**运行时脚本（React 的 innerHTML 不会自动执行 script）。
    activateTripRuntime(host);

    // 2.1) 恢复 `#side` 滚动位置（新元素，必须在替换 + 运行时首屏重画之后设）。
    const nextSide = host.querySelector<HTMLElement>('#side');
    if (nextSide && sideScrollRef.current > 0) nextSide.scrollTop = sideScrollRef.current;

    // 2.5) 挂载后给 DOM 打稳定锚点（data-eid），并在渲染器重渲染后自动重打。
    //      就地编辑交互由页面（`ItineraryTab`）挂到这些锚点上（M3），本组件只负责"锚点可靠"。
    const detachAnchors = annotateEditableAnchors(host, data);

    // 3) 折叠态镜像：渲染器把状态写在 `document.body.collapsed` 上。
    const cleanupMirror = mirrorBodyClass(host);

    // 4) 取出地图数据并清空地图占位（地图由 MapView 接管）。
    const mapScript = host.querySelector('#trip-map-data');
    setPayload(parseMapPayload(mapScript?.textContent));
    const mapContainer = host.querySelector<HTMLElement>('#map');
    if (mapContainer && showMapArea) {
      mapContainer.innerHTML = '';
      setMapElement(mapContainer);
    } else {
      // 分享链接关掉「在地图上看」：收起地图列，让左栏吃满整行，且不挂载 MapView。
      if (mapContainer) {
        mapContainer.innerHTML = '';
        mapContainer.style.display = 'none';
      }
      const side = host.querySelector<HTMLElement>('#side');
      if (side && !showMapArea) side.style.width = '100%';
      setMapElement(null);
    }

    return () => {
      // 清空 innerHTML 之前先把 `#side` 的滚动位置存下来 —— 下一次 effect 拿到的
      // 是一个**全新**元素，不复位就等于「每改一个字弹回第 1 天」（见 sideScrollRef）。
      const side = host.querySelector<HTMLElement>('#side');
      if (side) sideScrollRef.current = side.scrollTop;
      detachAnchors();
      cleanupMirror();
      host.innerHTML = '';
      setMapElement(null);
    };
  }, [artifacts.fragment, targetRef, showMapArea]);

  /** 监听渲染器的筛选事件 → 算出日期/方式涉及的地点，交给地图聚焦。 */
  useEffect(() => {
    if (!payload) return undefined;
    const onFilter = (event: Event): void => {
      const detail = (event as CustomEvent<TripFilterDetail>).detail ?? {};
      // 筛选变化时先退出单点看点与路段聚焦，否则旧焦点会盖住新筛选的视野。
      setSpotKey('');
      setSegmentKeys([]);
      // 日期、方式、费用类型可以各自单独选中；全为空才清空聚焦。
      if (!hasTripFilter(detail)) {
        setFilterDetail({});
        setFilterKeys([]);
        return;
      }
      // 费用筛选（类型 ∩ 日期）没有坐标，能落到地图的是「交集涉及的日期」。
      // days 字段存在即表示费用筛选生效；空数组 = 类型与日期交集为空。
      const byCategory = typeof detail.category === 'string' && detail.category !== '';
      const costDay = typeof detail.cost_day_no === 'number' && detail.cost_day_no > 0 ? detail.cost_day_no : 0;
      let categoryDays: number[] | undefined;
      if (byCategory || costDay > 0) {
        const days = byCategory
          ? new Set(
              data.budget_items
                .filter((item) => item.category === detail.category)
                .map((item) => item.day_no),
            )
          : null;
        if (costDay > 0) {
          // 费用日期与费用类型取交集：类型里没有这一天 → 交集为空（空数组）。
          categoryDays = days && !days.has(costDay) ? [] : [costDay];
        } else {
          categoryDays = [...days!];
        }
      }
      const scopedDetail: TripFilterDetail =
        categoryDays !== undefined ? { ...detail, days: categoryDays } : detail;

      const keys = new Set<string>();
      for (const segment of segmentsForFilter(payload, scopedDetail)) {
        keys.add(segment.from_key);
        keys.add(segment.to_key);
      }
      // 日期筛选要看「当天去过哪些点」：只靠交通段端点在无段的日子会得到空地图。
      if (typeof detail.day_no === 'number') {
        const day = data.days.find((item) => item.day_no === detail.day_no);
        for (const key of day?.place_keys ?? []) keys.add(key);
      }
      if (categoryDays !== undefined && categoryDays.length > 0) {
        const days = new Set(categoryDays);
        for (const day of data.days) {
          if (!days.has(day.day_no)) continue;
          for (const key of day.place_keys) keys.add(key);
        }
      }
      setFilterDetail(scopedDetail);
      setFilterKeys([...keys]);
    };
    const onFocus = (event: Event): void => {
      const detail = (event as CustomEvent<{ place_key?: string }>).detail;
      setSpotKey(typeof detail?.place_key === 'string' ? detail.place_key : '');
      setSegmentKeys([]);
    };
    /** 当日交通段卡点击：只挪地图到这一段两端，不弹地点看板。 */
    const onSegmentFocus = (event: Event): void => {
      const detail = (event as CustomEvent<{ from_key?: string; to_key?: string }>).detail;
      const keys = [detail?.from_key, detail?.to_key].filter(
        (key): key is string => typeof key === 'string' && key !== '',
      );
      setSpotKey('');
      setSegmentKeys(keys);
    };
    document.addEventListener('trip:filter', onFilter);
    document.addEventListener('trip:focus', onFocus);
    document.addEventListener('trip:focus-segment', onSegmentFocus);
    return () => {
      document.removeEventListener('trip:filter', onFilter);
      document.removeEventListener('trip:focus', onFocus);
      document.removeEventListener('trip:focus-segment', onSegmentFocus);
    };
  }, [payload, data]);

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
              filter={filterDetail}
              spotKey={spotKey}
              segmentKeys={segmentKeys}
              placeCard={spotKey ? buildPlaceCard(data, spotKey) : undefined}
              onClearSpot={() => setSpotKey('')}
              onSelectPlace={setSpotKey}
              enableMap={enableMap}
            />,
            mapElement,
          )
        : null}
    </>
  );
}

export default TripSurface;
