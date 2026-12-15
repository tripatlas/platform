/**
 * 计划详情页 · 行程 Tab（含就地编辑接线）。
 * ---------------------------------------------------------------
 * 【红线 · 同源渲染】行程内容**完全**由 `@tripatlas/shared/renderer` 产出并挂载
 * （`TripSurface`）。本文件**不重画任何行程内容**：渲染输入只有 `editing.data`
 * 这一份 `TripData`，改完之后仍然是渲染器自己把新数据画出来。
 *
 * 【本文件负责三件事】
 * 1. 把权限（`itinerary:write`）翻译成 `enabled`，交给编辑缓冲 hook 与 DOM 交互层
 * —— 无权限时**一个监听器都不挂、一个按钮都不注入**；
 * 2. 把 DOM 事件（文字提交 / 拖拽 / 「+」/ 方式标签 / 点 chip）
 * 翻译成 `@tripatlas/shared/edit` 的纯函数变换；
 * 3. 顶部一条轻量状态条（未保存 / 已保存 / 失败重试 / 撤销）。
 *
 * 【版本与筛选】版本切换、导入、导出都在页头（`PlanDetailPage`）；
 * 日期筛选、Tab 切换都由渲染器自带的控件负责 ——
 * 宿主不画第二套，避免同一个筛选出现两个控件、两份状态。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import Button from '@mui/material/Button';
import {
  addPlaceToDay,
  applyTextEdit,
  movePlace,
  movePlaceToDay,
  nextSegmentMode,
  removePlaceFromDay,
  setSegmentMode,
  updatePlaceAttrs,
  updateRating,
  type PlaceAttrsPatch,
  type RatingPatch,
} from '@tripatlas/shared/edit';
import { TripSurface, type TripNodeDetail } from '../components/TripSurface';
import { RecordOverlay } from '../components/RecordOverlay';
import { PlaceDetailPanel } from '../components/PlaceDetailPanel';
import { AiDrawer } from '../components/AiDrawer';
import { PendingDrafts } from '../components/PendingDrafts';
import { Icon } from '../components/Icon';
import { useTripShell, type TripShell } from '../hooks/useTripShell';
import { useItineraryEditing } from '../hooks/useItineraryEditing';
import { useLiveRecord } from '../hooks/useLiveRecord';
import { attachInlineEdit } from '../lib/inlineEdit';
import { buildCostActualsForTrip } from '../lib/expenseActuals';
import { buildEmptyTrip } from '../lib/emptyTrip';
import type { Permissions } from '../hooks/usePermissions';
import type { Plan } from '../data/types';
import { LIVE_SLOT_ORDER, type LiveSlot } from '@tripatlas/shared/live';

/** 行程 Tab 属性。 */
export interface ItineraryTabProps {
  /** 计划 id。 */
  planId: string;
  /** 计划。 */
  plan: Plan;
  /** 权限。 */
  permissions: Permissions;
  /**
   * 行程外壳状态。
   * 由页头（`PlanDetailPage`）持有，保证版本/筛选只有一份状态；
   * 不传时组件自建一份（便于单测直接挂载本组件）。
   */
  shell?: TripShell;
  /** 路由指定的版本 id（仅在自建 shell 时生效）。 */
  versionId?: string | null;
}

/** 详情栏当前选中的地点。 */
interface SelectedPlace {
  dayNo: number;
  placeKey: string;
}

/** 行程 Tab。 */
export function ItineraryTab({
  planId,
  permissions,
  shell: injected,
  versionId = null,
}: ItineraryTabProps): JSX.Element {
  // Hook 必须无条件调用：注入 shell 时用 null planId 让自建的那份保持惰性。
  const fallback = useTripShell(injected ? null : planId, versionId);
  const shell = injected ?? fallback;
  const version = shell.state.version;

  /** 只有拿到 `itinerary:write` 才显示编辑入口（participant / 匿名访客完全无感）。 */
  const canWrite = permissions.can('itinerary:write');
  /** 默认只读；点铅笔进入编辑模式后才挂载就地编辑，避免查看/定位时误改并产生版本。 */
  const [editMode, setEditMode] = useState(false);
  const enabled = canWrite && editMode;

  /** 落库成功后刷新版本列表，再切到新版本（顺序不能反，否则会被自动纠偏弹回）。 */
  const reload = shell.reload;
  const selectVersion = shell.selectVersion;

  const editing = useItineraryEditing({
    planId,
    version,
    enabled,
    onSaved: (saved) => {
      void (async () => {
        await reload();
        selectVersion(saved.id);
      })();
    },
  });

  const [selected, setSelected] = useState<SelectedPlace | null>(null);

  /** 「记一笔」叠加层当前展开的节点（空串 = 收起）。 */
  const [openRecordKey, setOpenRecordKey] = useState('');

  /**
   * 「记一笔」状态。
   *
   * 【为什么在行程 Tab 里】需求要「在行程节点上当场记一笔」，与「记账」Tab
   * 写的是**同一份账单**（`createExpense`），不新开第二套数据。
   */
  const tripData = editing.data ?? version?.data ?? null;
  const canRecord = permissions.can('expense:create');
  /** 空行程占位：hook 必须无条件调用，`tripData` 为空时它只产出空节点序列。 */
  const emptyTrip = useMemo(() => buildEmptyTrip(), []);
  const live = useLiveRecord({
    planId,
    trip: tripData ?? emptyTrip,
    userId: permissions.userId ?? '',
    canRecord,
    ...(permissions.myMemberId ? { myMemberId: permissions.myMemberId } : {}),
  });
  /** 「实际记账」列的数据（宿主注入；导出 / 分享不传 → 产物里连列名都不出现）。 */
  const actuals = useMemo(
    () => buildCostActualsForTrip(tripData, live.expenses),
    [tripData, live.expenses],
  );

  /** 「和 AI 改」抽屉开合（取材需 itinerary:read，不跳页）。 */
  const [aiOpen, setAiOpen] = useState(false);

  /**
   * 「记一笔」叠加层的挂载点（= `TripSurface` 的宿主元素）。
   *
   * 【为什么用 state 存 ref 的值】宿主元素在首帧渲染后才由 `TripSurface` 挂上，
   * ref 变化不触发重渲染，叠加层就永远拿不到它。这里每次渲染后同步一次
   * （值相同则 React 自动 bail out，不会循环）。
   */
  const [tripHost, setTripHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setTripHost(shell.hostRef.current ?? null);
  });

  /** 点中某个行程节点：把定位挪过去（界面由叠加层自己画）。 */
  const setLiveLocation = live.setLocation;
  const handleNodeSelect = useCallback(
    (detail: TripNodeDetail): void => {
      const slot = (LIVE_SLOT_ORDER as readonly string[]).includes(detail.slot)
        ? (detail.slot as LiveSlot)
        : undefined;
      setLiveLocation({
        day_no: detail.day_no > 0 ? detail.day_no : 1,
        ...(slot ? { slot } : {}),
        key: detail.key,
      });
    },
    [setLiveLocation],
  );

  /**
   * 事件委托层需要读到**当帧最新**的编辑缓冲（数据 + 各方法），
   * 但它只在 `enabled` 变化时重挂一次 —— 中间一律走 ref，避免反复增删监听器。
   */
  const editingRef = useRef(editing);
  editingRef.current = editing;

  // 挂载后把就地编辑交互叠到渲染器画出来的真实 DOM 上。
  useEffect(() => {
    if (!enabled) return undefined;
    const host = shell.hostRef.current;
    if (!host) return undefined;
    return attachInlineEdit(host, {
      enabled,
      getData: () => editingRef.current.data,
      onTextCommit: (eid, text) =>
        editingRef.current.apply((trip) => applyTextEdit(trip, eid, text)),
      onReorder: (dayNo, fromIndex, toIndex) =>
        editingRef.current.apply((trip) => movePlace(trip, dayNo, fromIndex, toIndex)),
      onMoveToDay: (fromDayNo, placeKey, toDayNo) =>
        editingRef.current.apply((trip) => movePlaceToDay(trip, fromDayNo, placeKey, toDayNo)),
      onAddPlace: (dayNo, name) =>
        editingRef.current.apply((trip) => addPlaceToDay(trip, dayNo, { name })),
      onCycleSegmentMode: (segmentId) =>
        editingRef.current.apply((trip) => {
          const segment = trip.segments.find((item) => item.id === segmentId);
          return setSegmentMode(trip, segmentId, nextSegmentMode(segment?.mode));
        }),
      onSelectPlace: (dayNo, placeKey) => setSelected({ dayNo, placeKey }),
    });
  }, [enabled, shell.hostRef]);

  /**
   * 切版本 / 切 Tab / 卸载前先把窗口里的改动落库。
   *
   * 【为什么清理函数就是 flush】React 在依赖变化与卸载时都会跑清理函数，
   * 正好覆盖「用户切走了，但 30 秒窗口还没到期」这一档。
   */
  const currentVersionId = version?.id ?? null;
  useEffect(() => {
    return () => {
      void editingRef.current.flush();
    };
  }, [currentVersionId]);

  /** 详情栏用的当前数据与选中地点。 */
  const data = editing.data;
  const selectedPlace = useMemo(() => {
    if (!selected || !data) return null;
    return data.places.find((place) => place.key === selected.placeKey) ?? null;
  }, [selected, data]);

  const panelRating = selected && data ? data.ratings[selected.placeKey] : undefined;

  const handleClosePanel = useCallback((): void => setSelected(null), []);

  const handleAttrsChange = useCallback(
    (patch: PlaceAttrsPatch): void => {
      const target = selected;
      if (!target) return;
      editingRef.current.apply((trip) => updatePlaceAttrs(trip, target.placeKey, patch));
    },
    [selected],
  );

  const handleRatingChange = useCallback(
    (patch: RatingPatch): void => {
      const target = selected;
      if (!target) return;
      editingRef.current.apply((trip) => updateRating(trip, target.placeKey, patch));
    },
    [selected],
  );

  const handleRemoveFromDay = useCallback((): void => {
    const target = selected;
    if (!target) return;
    editingRef.current.apply((trip) => removePlaceFromDay(trip, target.dayNo, target.placeKey));
    setSelected(null);
  }, [selected]);

  if (shell.state.loading && !version) {
    return (
      <div style={{ padding: 20 }}>
        <div className="ta-skeleton" style={{ height: 30, width: '50%', marginBottom: 12 }} />
        <div className="ta-skeleton" style={{ height: 120 }} />
      </div>
    );
  }

  if (!version) {
    return (
      <div className="ta-page" style={{ padding: 20, maxWidth: 720 }}>
        <div className="ta-notice ta-notice--info" style={{ marginBottom: 14 }}>
          这个计划还没有行程。可以让平台内 AI 生成一版，也可以导入已有行程，或到「生成行程」页拿提示词与空白模板。
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {permissions.can('itinerary:write') ? (
            <>
              <Button
                variant="contained"
                component={Link}
                to={`/templates?mode=platform&plan=${planId}`}
                data-testid="empty-ai-generate-button"
              >
                平台内 AI 生成
              </Button>
              <Button
                variant="outlined"
                component={Link}
                to={`/plans/${planId}/import`}
                data-testid="empty-import-button"
              >
                导入行程
              </Button>
            </>
          ) : null}
          <Button variant="outlined" component={Link} to="/templates?mode=template">
            模板生成
          </Button>
        </div>
      </div>
    );
  }

  /** 保存成功后的版本号（用于「已保存 vN」）。 */
  const savedNo = editing.lastSaved?.version_no;

  const handleToggleEdit = (): void => {
    if (editMode) {
      void editingRef.current.flush().finally(() => setEditMode(false));
      return;
    }
    setEditMode(true);
  };

  /**
   * 「和 AI 改」入口按钮（取材需 itinerary:read，编辑需 itinerary:write）。
   *
   * 同一个按钮只渲染一处：有 itinerary:write 时放进编辑工具条；只有 itinerary:read 时
   * 单独给一条轻量工具条 —— 这样所有成员都能取材，且不会出现两个同 testid 的按钮。
   */
  const canMakeMaterial = permissions.can('itinerary:read');
  const aiButton = canMakeMaterial ? (
    <Button
      size="small"
      variant="outlined"
      data-testid="ai-drawer-open"
      onClick={() => setAiOpen(true)}
    >
      和 AI 改
    </Button>
  ) : null;

  return (
    <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      {canWrite ? (
        <div
          data-testid="itinerary-edit-bar"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
            padding: '6px 10px',
            fontSize: 12,
            borderBottom: '1px solid rgba(0,0,0,0.08)',
          }}
        >
          <Button
            size="small"
            variant={editMode ? 'contained' : 'outlined'}
            startIcon={<Icon name={editMode ? 'check' : 'pencil'} size={15} />}
            data-testid="itinerary-edit-toggle"
            aria-pressed={editMode}
            onClick={handleToggleEdit}
            disabled={editing.saving}
            sx={{ minHeight: 30, py: 0.25, px: 1.25, fontSize: 12 }}
          >
            {editMode ? '完成编辑' : '编辑行程'}
          </Button>
          {!editMode ? (
            <span className="ta-muted" data-testid="itinerary-readonly-hint">
              只读查看 · 点击「编辑行程」后可修改
            </span>
          ) : null}
          {editing.dirty ? (
            <span data-testid="itinerary-edit-dirty" style={{ opacity: 0.75 }}>
              未保存的改动 · 30 秒后合并为一个版本
            </span>
          ) : null}
          {editing.error !== '' ? (
            <>
              <span data-testid="itinerary-edit-error" style={{ color: '#c62828' }}>
                {editing.error}
              </span>
              {editing.canRetry ? (
                <Button
                  size="small"
                  variant="text"
                  data-testid="itinerary-edit-retry"
                  onClick={() => {
                    void editingRef.current.retry();
                  }}
                >
                  重试
                </Button>
              ) : null}
            </>
          ) : null}
          {!editing.dirty && editing.error === '' && savedNo !== undefined ? (
            <span data-testid="itinerary-edit-saved" style={{ opacity: 0.75 }}>
              已保存 v{savedNo}
            </span>
          ) : null}
          {!editing.dirty && editing.canUndo ? (
            <Button
              size="small"
              variant="text"
              data-testid="itinerary-edit-undo"
              onClick={() => {
                void editingRef.current.undo();
              }}
            >
              撤销
            </Button>
          ) : null}
          {editing.saving ? (
            <span data-testid="itinerary-edit-saving" style={{ opacity: 0.6 }}>
              正在保存…
            </span>
          ) : null}
          {aiButton ? <span style={{ marginLeft: 'auto' }}>{aiButton}</span> : null}
        </div>
      ) : null}

      {/* 只读成员（无 itinerary:write）仍需要单独一条工具条，保证取材入口可见。 */}
      {!canWrite && aiButton ? (
        <div
          data-testid="itinerary-ai-bar"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            padding: '6px 10px',
            borderBottom: '1px solid rgba(0,0,0,0.08)',
          }}
        >
          {aiButton}
        </div>
      ) : null}

      <PendingDrafts planId={planId} refreshKey={version?.id ?? ''} />

      <div style={{ flex: 1, minHeight: 0 }}>
        <TripSurface
          data={editing.data ?? version.data}
          hostRef={shell.hostRef}
          focusKeys={shell.state.focusKeys}
          height="100%"
          layout="embedded"
          actuals={actuals}
          onNodeSelect={handleNodeSelect}
        />
        {/* 「记一笔」叠加层：叠在渲染器画出的真实 DOM 上（不重画任何行程内容）。 */}
        <RecordOverlay
          host={tripHost}
          trip={tripData ?? emptyTrip}
          nodes={live.nodes}
          canRecord={canRecord}
          currentKey={live.currentNode?.key ?? null}
          spendOfNode={live.spendOfNode}
          spendOfDay={live.spendOfDay}
          spendOfGroup={live.spendOfGroup}
          openKey={openRecordKey}
          onOpenChange={setOpenRecordKey}
          onRecord={live.record}
          onRecordDay={live.recordDay}
          modes={live.modes}
          skipped={live.skipped}
          others={live.others}
          onMode={live.setMode}
          onToggleSkip={live.toggleSkip}
          onOther={live.setOther}
        />
      </div>

      {enabled ? (
        <PlaceDetailPanel
          open={selected !== null}
          dayNo={selected?.dayNo ?? 1}
          place={selectedPlace}
          {...(panelRating ? { rating: panelRating } : {})}
          onClose={handleClosePanel}
          onAttrsChange={handleAttrsChange}
          onRatingChange={handleRatingChange}
          onRemoveFromDay={handleRemoveFromDay}
        />
      ) : null}

      {canMakeMaterial ? (
        <AiDrawer
          open={aiOpen}
          onClose={() => setAiOpen(false)}
          trip={editing.data ?? version.data}
          planId={planId}
          baseVersionNo={version.version_no}
          permissions={permissions}
        />
      ) : null}
    </div>
  );
}

export default ItineraryTab;
