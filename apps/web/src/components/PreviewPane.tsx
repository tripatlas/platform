/**
 * 三视图预览（R6）。
 * ---------------------------------------------------------------
 * 【红线 · 平台原生渲染】
 * 三个视图（改后 / 改前 / 滑动对照）里的行程内容**全部**由 `TripSurface` 渲染
 * （即 `@tripatlas/shared/renderer` 的**唯一实现**）—— 绝不使用 AI 回传的 HTML 来画内容。
 * 「看原始文件」是唯一的例外：它把原始 HTML 放进**沙箱 iframe**
 * （`sandbox=""` + `script-src 'none'`）里作只读呈现，仅用于核对原文，不参与预览。
 *
 * 【变更高亮】
 * 改过的天在侧栏列表里带 `data-testid="changed-day-<n>"` 标记；点击后在
 * 「被选中那侧」的渲染宿主里 `querySelector('article.daycard[data-d="<n>"]')`，
 * 滚到可视区并临时加上 `ta-draft-changed` 高亮类。
 */

import { useMemo, useRef, useState } from 'react';
import { renderTripDocumentHtml } from '../lib/tripRender';
import { TripSurface } from './TripSurface';
import { SandboxPreview } from './SandboxPreview';
import type { DraftView } from '../api/drafts';
import type { ItineraryVersionDetail } from '../data/types';

/** 预览视图。 */
type ViewMode = 'after' | 'before' | 'slider';

/** 滑动对照里「哪一侧」是点击定位的目标。 */
type Side = 'base' | 'after';

/** 预览面板属性。 */
export interface PreviewPaneProps {
  /** 草稿（改后内容 + 影响范围）。 */
  draft: DraftView;
  /** 基准版本详情（改前内容）；为 null 表示基准已被删除或这是首版草稿，只能看改后。 */
  baseVersion: ItineraryVersionDetail | null;
}

/** 高亮元素的临时类名（用 outline 呈现，不改变布局）。 */
const CHANGED_CLASS = 'ta-draft-changed';

/**
 * 三视图预览面板。
 */
export function PreviewPane({ draft, baseVersion }: PreviewPaneProps): JSX.Element {
  const [view, setView] = useState<ViewMode>('after');
  const [activeSide, setActiveSide] = useState<Side>('after');
  const [splitPos, setSplitPos] = useState(50);
  const [showRaw, setShowRaw] = useState(false);

  /** 各渲染宿主的引用（高亮时在这些元素内查询 `.daycard`）。 */
  const afterHostRef = useRef<HTMLDivElement>(null);
  const baseHostRef = useRef<HTMLDivElement>(null);
  const sliderAfterRef = useRef<HTMLDivElement>(null);
  const sliderBaseRef = useRef<HTMLDivElement>(null);

  /** 改过的天（只列 `changed === true` 的天）。 */
  const changedDays = useMemo(
    () => (draft.impact?.days ?? []).filter((day) => day.changed),
    [draft.impact],
  );

  /** 改前内容（基准版本）。 */
  const basePayload = baseVersion?.data ?? null;
  const missingBaseText =
    draft.base_version_no === 0 ? '这是首版行程，没有可对照的旧版本。' : '基准版本已被删除，只能看改后。';

  /** 原始文件 HTML（沙箱只读呈现，脚本被 CSP 禁用）。 */
  const rawHtml = useMemo(() => renderTripDocumentHtml(draft.payload), [draft.payload]);

  /**
   * 高亮某一天：在被选中那侧的渲染宿主里定位该天的 `article.daycard`，
   * 滚到可视区并临时加上高亮类。
   *
   * @param dayNo 天序号
   */
  const highlightDay = (dayNo: number): void => {
    const hosts: HTMLElement[] = [];
    if (view === 'after' && afterHostRef.current) hosts.push(afterHostRef.current);
    else if (view === 'before' && baseHostRef.current) hosts.push(baseHostRef.current);
    else if (view === 'slider') {
      const host = activeSide === 'base' ? sliderBaseRef.current : sliderAfterRef.current;
      if (host) hosts.push(host);
    }
    // 兜底：当前侧不可用时就退到「改后」宿主，保证点击总有反馈。
    if (hosts.length === 0 && afterHostRef.current) hosts.push(afterHostRef.current);

    for (const host of hosts) {
      host
        .querySelectorAll(`.${CHANGED_CLASS}`)
        .forEach((node) => node.classList.remove(CHANGED_CLASS));
      const node = host.querySelector<HTMLElement>(`article.daycard[data-d="${dayNo}"]`);
      if (!node) continue;
      node.classList.add(CHANGED_CLASS);
      // jsdom 里可能没有 scrollIntoView，可选调用保证不抛错。
      node.scrollIntoView?.({ block: 'start' });
    }
  };

  /** 切换视图（滑动对照时默认定位「改后」侧）。 */
  const switchView = (next: ViewMode): void => {
    setView(next);
    if (next !== 'before') setActiveSide('after');
  };

  return (
    <div data-testid="preview-pane" style={{ marginTop: 14 }}>
      {/* 视图切换 */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
        <button
          type="button"
          data-testid="preview-view-after"
          onClick={() => switchView('after')}
          className={view === 'after' ? 'ta-chip ta-chip--on' : 'ta-chip'}
        >
          改后
        </button>
        <button
          type="button"
          data-testid="preview-view-before"
          onClick={() => switchView('before')}
          className={view === 'before' ? 'ta-chip ta-chip--on' : 'ta-chip'}
        >
          改前
        </button>
        <button
          type="button"
          data-testid="preview-view-slider"
          onClick={() => switchView('slider')}
          className={view === 'slider' ? 'ta-chip ta-chip--on' : 'ta-chip'}
        >
          滑动对照
        </button>
      </div>

      {/* 变更高亮：只有改过的天才列出 */}
      {changedDays.length > 0 ? (
        <div
          data-testid="preview-changed-days"
          style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}
        >
          <span className="ta-muted ta-small">改动过的天：</span>
          {changedDays.map((day) => (
            <button
              key={day.day_no}
              type="button"
              data-testid={`changed-day-${day.day_no}`}
              onClick={() => highlightDay(day.day_no)}
              className="ta-chip"
            >
              第 {day.day_no} 天
            </button>
          ))}
        </div>
      ) : null}

      {/* 窄屏下降级：滑动对照太窄时给左右切换按钮（桌面隐藏） */}
      {view === 'slider' ? (
        <div className="ta-preview-mobile-switch" data-testid="preview-mobile-switch">
          <button type="button" className="ta-chip" onClick={() => switchView('before')}>
            只看改前
          </button>
          <button type="button" className="ta-chip" onClick={() => switchView('after')}>
            只看改后
          </button>
        </div>
      ) : null}

      {/* 渲染区 */}
      <div data-testid="preview-body" className="ta-preview-body">
        {view === 'after' ? (
          <div data-testid="preview-after" style={{ height: '100%' }}>
            <TripSurface
              data={draft.payload}
              hostRef={afterHostRef}
              layout="embedded"
              height="100%"
              enableMap={false}
            />
          </div>
        ) : null}

        {view === 'before' ? (
          basePayload ? (
            <div data-testid="preview-before" style={{ height: '100%' }}>
              <TripSurface
                data={basePayload}
                hostRef={baseHostRef}
                layout="embedded"
                height="100%"
                enableMap={false}
              />
            </div>
          ) : (
            <div
              data-testid="preview-before-empty"
              className="ta-muted ta-small"
              style={{ padding: 16 }}
            >
              {missingBaseText}
            </div>
          )
        ) : null}

        {view === 'slider' ? (
          <div data-testid="preview-slider" style={{ display: 'flex', alignItems: 'stretch', height: '100%' }}>
            <div
              data-testid="preview-slider-base"
              onMouseEnter={() => setActiveSide('base')}
              style={{ width: `${splitPos}%`, overflow: 'hidden', height: '100%' }}
            >
              {basePayload ? (
                <TripSurface
                  data={basePayload}
                  hostRef={sliderBaseRef}
                  layout="embedded"
                  height="100%"
                  enableMap={false}
                />
              ) : (
                <div className="ta-muted ta-small" style={{ padding: 16 }}>
                  {missingBaseText}
                </div>
              )}
            </div>
            <input
              type="range"
              min={20}
              max={80}
              value={splitPos}
              onChange={(event) => setSplitPos(Number(event.target.value))}
              data-testid="preview-slider-range"
              aria-label="拖动对照分隔条"
              style={{ width: 16, cursor: 'col-resize' }}
            />
            <div
              data-testid="preview-slider-after"
              onMouseEnter={() => setActiveSide('after')}
              style={{ width: `${100 - splitPos}%`, overflow: 'hidden', height: '100%' }}
            >
              <TripSurface
                data={draft.payload}
                hostRef={sliderAfterRef}
                layout="embedded"
                height="100%"
                enableMap={false}
              />
            </div>
          </div>
        ) : null}
      </div>

      {/* 看原始文件（角落收起，沙箱只读） */}
      <div style={{ marginTop: 8 }}>
        <button
          type="button"
          data-testid="preview-toggle-raw"
          onClick={() => setShowRaw((prev) => !prev)}
          className="ta-chip"
        >
          {showRaw ? '收起原始文件' : '看原始文件'}
        </button>
        {showRaw ? (
          <SandboxPreview html={rawHtml} title="原始文件（脚本已禁用）" height={480} />
        ) : null}
      </div>
    </div>
  );
}

export default PreviewPane;
