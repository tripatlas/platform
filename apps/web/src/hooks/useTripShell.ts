/**
 * 行程外壳状态（版本 / 筛选 / 折叠 / 地图聚焦）。
 * ---------------------------------------------------------------
 * 【筛选只有一份状态机】
 * 渲染器内部（`@tripatlas/shared/renderer` 的运行时脚本）已经维护了
 * 「日期 / 方式筛选」的状态。React 侧**不另建一套**筛选状态机，
 * 而是通过 `applyRendererFilter()` 去**点击渲染器自己的 chip**，
 * 从而保证「时间轴 / 地图 / 行程列表」三者永远同步。
 */

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { ItineraryVersion } from '../data/types';
import { listVersions, restoreItineraryVersion } from '../data/repository';
import { applyRendererFilter } from '../lib/tripRender';

/** 行程外壳状态。 */
export interface TripShellState {
  /** 全部版本（按版本号倒序）。 */
  versions: ItineraryVersion[];
  /** 当前查看的版本。 */
  version: ItineraryVersion | null;
  /** 当前版本 id。 */
  versionId: string | null;
  /** 当前**生效**的版本（版本号最大的那条；回退也产生新版本，所以「最新即生效」）。 */
  activeVersion: ItineraryVersion | null;
  /** 是否正在查看历史版本（查看的 ≠ 生效的）。 */
  isViewingHistory: boolean;
  /** 正在落回退版本。 */
  restoring: boolean;
  /** 日期筛选（null = 全部日期）。 */
  dayFilter: number | null;
  /** 交通方式筛选（null = 全部方式）。 */
  modeFilter: string | null;
  /** 侧栏是否折叠。 */
  collapsed: boolean;
  /** 需要聚焦的地点 key。 */
  focusKeys: string[];
  /** 数据加载中。 */
  loading: boolean;
  /** 加载错误。 */
  error: Error | null;
}

/** 行程外壳 hook 的返回值。 */
export interface TripShell {
  /** 状态。 */
  state: TripShellState;
  /** 同源渲染宿主元素引用（筛选动作作用于它）。 */
  hostRef: RefObject<HTMLDivElement>;
  /** 设置日期筛选（null = 全部）。 */
  setDayFilter: (day: number | null) => void;
  /** 设置交通方式筛选（null = 全部）。 */
  setModeFilter: (mode: string | null) => void;
  /** 重置全部筛选。 */
  resetFilters: () => void;
  /** 切换侧栏折叠态。 */
  setCollapsed: (collapsed: boolean) => void;
  /** 请求地图聚焦若干地点。 */
  focusKeys: (keys: string[]) => void;
  /** 切换版本（只改查看视角，不动真源）。 */
  selectVersion: (versionId: string) => void;
  /**
   * 把**当前查看的版本**设为当前 —— 落一个新版本（`source = 'restore'`）。
   *
   * @returns 新版本；没有可回退的内容时返回 null
   */
  restoreCurrent: () => Promise<ItineraryVersion | null>;
  /** 重新加载版本列表。 */
  reload: () => void;
}

/**
 * 行程外壳 hook。
 *
 * @param planId 计划 id
 * @param requestedVersionId 指定版本（路由 `/plans/:planId/versions/:versionId`）
 */
export function useTripShell(
  planId: string | null,
  requestedVersionId?: string | null,
): TripShell {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [versions, setVersions] = useState<ItineraryVersion[]>([]);
  const [versionId, setVersionId] = useState<string | null>(requestedVersionId ?? null);
  const [dayFilter, setDayFilterState] = useState<number | null>(null);
  const [modeFilter, setModeFilterState] = useState<string | null>(null);
  const [collapsed, setCollapsedState] = useState(false);
  const [focusKeys, setFocusKeys] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [nonce, setNonce] = useState(0);

  /** 加载版本列表。 */
  useEffect(() => {
    if (!planId) {
      setVersions([]);
      return undefined;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    void listVersions(planId)
      .then((rows) => {
        if (cancelled) return;
        setVersions(rows);
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause : new Error(String(cause)));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [planId, nonce]);

  // 路由指定的版本优先；否则取最新版本。
  const version = useMemo(() => {
    if (versions.length === 0) return null;
    if (versionId) {
      const found = versions.find((item) => item.id === versionId);
      if (found) return found;
    }
    return versions[0] ?? null;
  }, [versions, versionId]);

  /**
   * 生效版本 = 版本号最大的那条。
   *
   * 【为什么这样定义】R1 要求「回退不原地改、而是产生新版本」，因此
   * 「最新」与「生效」永远同一条 —— 不需要再单独存一份 `is_active`。
   */
  const activeVersion = versions[0] ?? null;

  // 当前生效版本变化时，自动切到它（除非用户显式选了别的版本）。
  useEffect(() => {
    if (!version) return;
    if (versionId && versions.some((item) => item.id === versionId)) return;
    setVersionId(version.id);
  }, [version, versionId, versions]);

  /** 把筛选动作转发给渲染器（点击渲染器自己的 chip）。 */
  const pushFilter = useCallback((day: number | null, mode: string | null): void => {
    const host = hostRef.current;
    if (!host) return;
    const filter: { day_no?: number; mode?: string } = {};
    if (day !== null) filter.day_no = day;
    if (mode !== null) filter.mode = mode;
    applyRendererFilter(host, filter);
  }, []);

  const setDayFilter = useCallback(
    (day: number | null): void => {
      setDayFilterState(day);
      pushFilter(day, modeFilter);
    },
    [pushFilter, modeFilter],
  );

  const setModeFilter = useCallback(
    (mode: string | null): void => {
      setModeFilterState(mode);
      pushFilter(dayFilter, mode);
    },
    [pushFilter, dayFilter],
  );

  const resetFilters = useCallback((): void => {
    setDayFilterState(null);
    setModeFilterState(null);
    pushFilter(0, '');
  }, [pushFilter]);

  /** 折叠态：渲染器把状态写在 `document.body.collapsed` 上，这里镜像成 React 状态。 */
  useEffect(() => {
    const sync = (): void => setCollapsedState(document.body.classList.contains('collapsed'));
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  const setCollapsed = useCallback((next: boolean): void => {
    document.body.classList.toggle('collapsed', next);
    setCollapsedState(next);
  }, []);

  const focusKeysHandler = useCallback((keys: string[]): void => {
    setFocusKeys(keys);
  }, []);

  const selectVersion = useCallback((nextId: string): void => {
    setVersionId(nextId);
  }, []);

  const restoreCurrent = useCallback(async (): Promise<ItineraryVersion | null> => {
    if (!planId || !version) return null;
    setRestoring(true);
    try {
      const created = await restoreItineraryVersion(planId, version);
      // 一次拿到新列表再切过去：否则中间会有一帧「版本 id 不在列表里」，
      // 自动纠偏逻辑会把选中项弹回旧的最新版本。
      const rows = await listVersions(planId);
      setVersions(rows);
      setVersionId(created.id);
      return created;
    } finally {
      setRestoring(false);
    }
  }, [planId, version]);

  const reload = useCallback(() => setNonce((value) => value + 1), []);

  return {
    state: {
      versions,
      version,
      versionId: version?.id ?? null,
      activeVersion,
      isViewingHistory: Boolean(version && activeVersion && version.id !== activeVersion.id),
      restoring,
      dayFilter,
      modeFilter,
      collapsed,
      focusKeys,
      loading,
      error,
    },
    hostRef,
    setDayFilter,
    setModeFilter,
    resetFilters,
    setCollapsed,
    focusKeys: focusKeysHandler,
    selectVersion,
    restoreCurrent,
    reload,
  };
}
