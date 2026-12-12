/**
 * 计划详情页 · 行程 Tab。
 * ---------------------------------------------------------------
 * 【红线 · 同源渲染】行程内容**完全**由 `@tripatlas/shared/renderer`
 * 产出并挂载（`TripSurface`），本文件**不重画任何行程内容**。
 *
 * 页面自有的部分只有三样：
 * 1. 时间轴（按天 / 按阶段）—— 驱动渲染器自己的筛选 chip；
 * 2. 版本切换器；
 * 3. 顶部的导入 / 导出入口。
 */

import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import Button from '@mui/material/Button';
import { Timeline } from '../components/Timeline';
import { TripSurface } from '../components/TripSurface';
import { VersionSwitcher } from '../components/VersionSwitcher';
import { useTripShell } from '../hooks/useTripShell';
import { daysBetween, todayIso } from '../lib/date';
import type { Permissions } from '../hooks/usePermissions';
import type { Plan } from '../data/types';

/** 行程 Tab 属性。 */
export interface ItineraryTabProps {
  /** 计划 id。 */
  planId: string;
  /** 计划。 */
  plan: Plan;
  /** 路由指定的版本 id。 */
  versionId: string | null;
  /** 权限。 */
  permissions: Permissions;
}

/** 行程 Tab。 */
export function ItineraryTab({
  planId,
  plan,
  versionId,
  permissions,
}: ItineraryTabProps): JSX.Element {
  const shell = useTripShell(planId, versionId);
  const [timelineMode, setTimelineMode] = useState<'day' | 'phase'>('day');
  const version = shell.state.version;

  /** 「今天」对应的行程日（行程区间内才标）。 */
  const todayDayNo = useMemo(() => {
    const start = version?.data.meta.date_from;
    if (!start) return null;
    const today = todayIso();
    if (today < start) return null;
    const offset = daysBetween(start, today);
    if (offset === null || offset < 1) return null;
    const total = version?.data.meta.days || version?.data.days.length || 0;
    return offset <= total ? offset : null;
  }, [version]);

  if (shell.state.loading && !version) {
    return <div className="ta-muted ta-small" style={{ padding: 18 }}>加载行程中…</div>;
  }

  if (!version) {
    return (
      <div style={{ padding: 18, maxWidth: 720 }}>
        <div className="ta-notice ta-notice--info" style={{ marginBottom: 14 }}>
          这个计划还没有行程。可以导入 AI 生成的 HTML，或到「模板生成」页拿一份提示词与空白模板。
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {permissions.can('C03') ? (
            <Button
              variant="contained"
              component={Link}
              to={`/plans/${planId}/import`}
              data-testid="empty-import-button"
            >
              导入行程
            </Button>
          ) : null}
          <Button variant="outlined" component={Link} to="/templates">
            模板生成
          </Button>
        </div>
      </div>
    );
  }

  const days = version.data.days;
  const phases = version.phases;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <div
        style={{
          padding: '6px 18px',
          background: 'var(--card)',
          borderBottom: '1px solid var(--line)',
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <Timeline
          days={days}
          phases={phases}
          mode={timelineMode}
          onModeChange={setTimelineMode}
          selectedDay={shell.state.dayFilter}
          onSelectDay={shell.setDayFilter}
          todayDayNo={todayDayNo}
        />
        <div style={{ flex: 1 }} />
        <VersionSwitcher
          versions={shell.state.versions}
          currentVersionId={shell.state.versionId}
          onChange={shell.selectVersion}
        />
        {permissions.can('C03') ? (
          <Button
            size="small"
            variant="outlined"
            component={Link}
            to={`/plans/${planId}/import`}
            data-testid="import-button"
          >
            导入
          </Button>
        ) : null}
      </div>

      <div style={{ flex: 1, minHeight: 0 }}>
        <TripSurface
          data={version.data}
          hostRef={shell.hostRef}
          focusKeys={shell.state.focusKeys}
          height="100%"
        />
      </div>
    </div>
  );
}

export default ItineraryTab;
