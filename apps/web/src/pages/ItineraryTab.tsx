/**
 * 计划详情页 · 行程 Tab。
 * ---------------------------------------------------------------
 * 【红线 · 同源渲染】行程内容**完全**由 `@tripatlas/shared/renderer`
 * 产出并挂载（`TripSurface`），本文件**不重画任何行程内容**。
 *
 * 【本文件只剩一件事】**给渲染器一个定高容器**。
 * 版本切换、导入、导出都在页头（`PlanDetailPage`）；
 * 日期 / 方式筛选、Tab 切换都由渲染器自带的控件负责 ——
 * 宿主不再画第二套，否则同一个筛选会出现两个控件、两份状态。
 */

import { Link } from 'react-router-dom';
import Button from '@mui/material/Button';
import { TripSurface } from '../components/TripSurface';
import { useTripShell, type TripShell } from '../hooks/useTripShell';
import type { Permissions } from '../hooks/usePermissions';
import type { Plan } from '../data/types';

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

  return (
    <div style={{ flex: 1, minHeight: 0 }}>
      <TripSurface
        data={version.data}
        hostRef={shell.hostRef}
        focusKeys={shell.state.focusKeys}
        height="100%"
        layout="embedded"
      />
    </div>
  );
}

export default ItineraryTab;
