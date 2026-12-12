/**
 * 自带示意图（**不依赖任何地图 Key / 网络**）。
 * ---------------------------------------------------------------
 * 【为什么需要它】真实地图（高德 JS API）要 `VITE_AMAP_KEY`。没配 Key、
 * 离线、或被墙掉时，页面原本直接退化成「地点列表」——用户看到的不是地图，
 * 而是一串坐标，观感上像是「地图坏了」。
 *
 * 这里用渲染器给出的 `MapPayload`（GCJ-02 坐标 + 交通段 + 方式配色）
 * 画一张**示意图**：落点、连线、配色全部来自同源数据，零外部请求，
 * 断网也能看见「从哪到哪、怎么串起来」。它不是导航地图（没有底图、不能缩放
 * 到街道级），但足以回答「这趟行程的空间形状」。
 *
 * 【红线】不引入任何第三方地图 SDK，也不硬编码配色 ——
 * 线段颜色取 `payload.mode_colors`（受保护令牌表），与行程正文的图例一致。
 */

import { useMemo, useState } from 'react';
import type { MapPayload } from '@tripatlas/shared/renderer';
import type { SegmentMode } from '@tripatlas/shared/types';

/** 画布逻辑尺寸（用 viewBox 自适应容器）。 */
const VIEW_W = 1000;
const VIEW_H = 620;
/** 内边距（留给标签）。 */
const PAD = 48;

/** 交通方式中文（图例）。 */
const MODE_TEXT: Readonly<Record<SegmentMode, string>> = {
  air: '飞机',
  road: '公路',
  city: '城际',
  walk: '步行',
  within: '市内',
};

/** 示意图属性。 */
export interface SketchMapProps {
  /** 渲染器输出的地图数据。 */
  payload: MapPayload;
  /** 需要聚焦的地点 key。 */
  focusKeys?: string[];
  /** 地点被点击。 */
  onSelectPlace?: (key: string) => void;
}

/**
 * 经纬度 → 画布坐标。
 *
 * 【为什么按 cos(纬度) 压经度】不压的话高纬度行程会被横向拉长，
 * 看起来像「地图变形」；压一下至少比例是地理正确的（仍是等距圆柱近似，
 * 城市级行程足够用）。
 */
function project(payload: MapPayload): {
  points: Array<{ key: string; name: string; type: string; x: number; y: number }>;
  lines: Array<{ id: string; mode: SegmentMode; x1: number; y1: number; x2: number; y2: number }>;
} {
  const located = payload.places.filter(
    (place) => place.lat !== undefined && place.lng !== undefined,
  );
  if (located.length === 0) return { points: [], lines: [] };

  const lats = located.map((place) => place.lat as number);
  const lngs = located.map((place) => place.lng as number);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const midLat = (minLat + maxLat) / 2;
  const kx = Math.cos((midLat * Math.PI) / 180) || 1;

  const spanX = Math.max((maxLng - minLng) * kx, 1e-6);
  const spanY = Math.max(maxLat - minLat, 1e-6);
  const scale = Math.min((VIEW_W - PAD * 2) / spanX, (VIEW_H - PAD * 2) / spanY);

  const cx = (minLng + maxLng) / 2;
  const cy = (minLat + maxLat) / 2;
  const toXY = (lng: number, lat: number): { x: number; y: number } => ({
    x: VIEW_W / 2 + (lng - cx) * kx * scale,
    y: VIEW_H / 2 - (lat - cy) * scale,
  });

  const byKey = new Map(located.map((place) => [place.key, place]));
  const points = located.map((place) => ({
    key: place.key,
    name: place.name,
    type: place.type,
    ...toXY(place.lng as number, place.lat as number),
  }));

  const lines: Array<{
    id: string;
    mode: SegmentMode;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  }> = [];
  for (const segment of payload.segments) {
    const from = byKey.get(segment.from_key);
    const to = byKey.get(segment.to_key);
    if (!from || !to) continue;
    if (from.lat === undefined || from.lng === undefined) continue;
    if (to.lat === undefined || to.lng === undefined) continue;
    const a = toXY(from.lng, from.lat);
    const b = toXY(to.lng, to.lat);
    lines.push({ id: segment.id, mode: segment.mode, x1: a.x, y1: a.y, x2: b.x, y2: b.y });
  }

  return { points, lines };
}

/** 自带示意图。 */
export function SketchMap({ payload, focusKeys = [], onSelectPlace }: SketchMapProps): JSX.Element {
  const { points, lines } = useMemo(() => project(payload), [payload]);
  const [hover, setHover] = useState<string | null>(null);
  const focus = new Set(focusKeys);

  /**
   * 标签避让。
   *
   * 【为什么必须做】一趟行程里 30+ 个地点，绝大多数挤在同一座城市，
   * 全画标签就是一团黑。这里按「重要度」（城市/机场 > 住宿 > 景点）
   * 逐个尝试放置，和已放下的标签框相交就放弃 —— 放弃的地点仍然可以悬停看名字。
   */
  const labels = useMemo(() => {
    const priority: Record<string, number> = { 城市: 0, 机场: 1, 车站: 2, 码头: 3, 住宿: 4, 景点: 5 };
    const placed: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
    const out = new Map<string, { x: number; y: number; anchor: 'start' | 'end' }>();
    const ordered = [...points].sort(
      (a, b) => (priority[a.type] ?? 9) - (priority[b.type] ?? 9) || a.y - b.y,
    );
    for (const point of ordered) {
      const width = Math.min(190, point.name.length * 11 + 10);
      const flip = point.x > VIEW_W - width - 24;
      const x = flip ? point.x - 8 : point.x + 8;
      const box = {
        x1: flip ? x - width : x,
        y1: point.y - 12,
        x2: flip ? x : x + width,
        y2: point.y + 6,
      };
      const clash = placed.some(
        (item) => !(box.x2 < item.x1 || box.x1 > item.x2 || box.y2 < item.y1 || box.y1 > item.y2),
      );
      if (clash) continue;
      placed.push(box);
      out.set(point.key, { x, y: point.y + 4, anchor: flip ? 'end' : 'start' });
    }
    return out;
  }, [points]);

  if (points.length === 0) {
    return (
      <div className="ta-map-fallback" data-testid="map-fallback">
        <div className="ta-map-fallback__head">这些地点没有坐标，画不出示意图。</div>
      </div>
    );
  }

  return (
    <div className="ta-sketch" data-testid="map-sketch">
      <div className="ta-sketch__head">
        <span>行程示意图 · {points.length} 个地点 · GCJ-02（不连外网，离线可用）</span>
        <span className="ta-sketch__legend">
          {(Object.keys(MODE_TEXT) as SegmentMode[]).map((mode) => (
            <span key={mode} className="ta-sketch__legenditem">
              <i style={{ background: payload.mode_colors[mode] ?? 'var(--muted)' }} />
              {MODE_TEXT[mode]}
            </span>
          ))}
        </span>
      </div>
      <svg
        className="ta-sketch__canvas"
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label="行程示意图"
      >
        {lines.map((line) => (
          <line
            key={line.id}
            x1={line.x1}
            y1={line.y1}
            x2={line.x2}
            y2={line.y2}
            stroke={payload.mode_colors[line.mode] ?? 'var(--muted)'}
            strokeWidth={2.5}
            strokeLinecap="round"
            opacity={0.55}
          />
        ))}
        {points.map((point) => {
          const active = focus.has(point.key) || hover === point.key;
          const label = labels.get(point.key);
          return (
            <g
              key={point.key}
              className="ta-sketch__place"
              onMouseEnter={() => setHover(point.key)}
              onMouseLeave={() => setHover(null)}
              onClick={() => onSelectPlace?.(point.key)}
            >
              <title>{point.name}</title>
              <circle
                cx={point.x}
                cy={point.y}
                r={active ? 7 : 4.5}
                fill="var(--accent)"
                stroke="var(--card)"
                strokeWidth={active ? 2.5 : 1.5}
              />
              {label || active ? (
                <text
                  x={active ? point.x + (point.x > VIEW_W - 160 ? -10 : 10) : (label?.x ?? point.x + 8)}
                  y={label?.y ?? point.y + 4}
                  textAnchor={
                    active ? (point.x > VIEW_W - 160 ? 'end' : 'start') : (label?.anchor ?? 'start')
                  }
                  className={active ? 'ta-sketch__label ta-sketch__label--on' : 'ta-sketch__label'}
                >
                  {point.name}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export default SketchMap;
