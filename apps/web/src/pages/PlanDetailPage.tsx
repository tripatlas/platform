/**
 * 计划详情页。
 * ---------------------------------------------------------------
 * 页级 Tab：行程 / 记账 / 团队。
 * 行程 Tab 的内容**完全由同源渲染器产出**（见 `ItineraryTab`）。
 */

import { useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import { renderTripHtml } from '@tripatlas/shared/renderer';
import { useAsyncData } from '../hooks/useAsyncData';
import { usePermissions } from '../hooks/usePermissions';
import { deletePlan, getActiveItinerary, getPlan } from '../data/repository';
import { downloadText } from '../lib/clipboard';
import { getMapAdapter } from '../lib/mapAdapter';
import { ItineraryTab } from './ItineraryTab';
import { ExpenseTab } from './ExpenseTab';
import { TeamTab } from './TeamTab';
import type { Plan } from '../data/types';

/** 页级 Tab 标识。 */
type DetailTab = 'itinerary' | 'expenses' | 'team';

/** 计划详情页。 */
export function PlanDetailPage(): JSX.Element {
  const { planId, versionId } = useParams<{ planId: string; versionId: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);

  const { data: plan, loading } = useAsyncData<Plan | undefined>(
    () => (planId ? getPlan(planId) : Promise.resolve(undefined)),
    [planId],
  );
  const { data: activeVersion } = useAsyncData(
    () => (planId ? getActiveItinerary(planId) : Promise.resolve(undefined)),
    [planId],
  );
  const permissions = usePermissions(planId ?? null, plan?.owner_user_id);

  const tab: DetailTab = useMemo(() => {
    if (location.pathname.endsWith('/expenses')) return 'expenses';
    if (location.pathname.endsWith('/team')) return 'team';
    return 'itinerary';
  }, [location.pathname]);

  if (!planId) return <div>缺少计划 id</div>;

  if (loading && !plan) {
    return <div className="ta-muted ta-small" style={{ padding: 20 }}>加载中…</div>;
  }

  if (!plan) {
    return (
      <div style={{ padding: 20 }}>
        <p>计划不存在或已被删除。</p>
        <Button component={Link} to="/plans" variant="contained">
          回到我的计划
        </Button>
      </div>
    );
  }

  /** 导出当前行程为单文件 HTML（与共享包同一份实现）。 */
  const handleExport = (): void => {
    const data = activeVersion?.data;
    if (!data) return;
    const html = renderTripHtml(data);
    downloadText(`${data.title || '行程'}.html`, html, 'text/html;charset=utf-8');
  };

  /** 删除计划（软删除）。 */
  const handleDelete = async (): Promise<void> => {
    setMenuAnchor(null);
    await deletePlan(planId);
    navigate('/plans');
  };

  const tabPath = (next: DetailTab): string => `/plans/${planId}/${next}`;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <div
        style={{
          padding: '10px 18px',
          background: 'var(--card)',
          borderBottom: '1px solid var(--line)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <b style={{ fontSize: 16 }}>{plan.title}</b>
          <div style={{ flex: 1 }} />
          {permissions.can('C04') && activeVersion ? (
            <Button size="small" variant="outlined" onClick={handleExport} data-testid="export-button">
              导出
            </Button>
          ) : null}
          <IconButton
            size="small"
            aria-label="更多"
            onClick={(event) => setMenuAnchor(event.currentTarget)}
            data-testid="detail-more"
          >
            ⋯
          </IconButton>
          <Menu
            anchorEl={menuAnchor}
            open={menuAnchor !== null}
            onClose={() => setMenuAnchor(null)}
          >
            {permissions.can('C03') ? (
              <MenuItem
                component={Link}
                to={`/plans/${planId}/import`}
                onClick={() => setMenuAnchor(null)}
              >
                导入行程
              </MenuItem>
            ) : null}
            {permissions.can('C14') ? (
              <MenuItem onClick={() => void handleDelete()} data-testid="delete-plan">
                删除计划
              </MenuItem>
            ) : null}
          </Menu>
        </div>

        <div className="ta-muted ta-small" style={{ marginTop: 2 }}>
          {plan.origin} 出发
          {activeVersion ? ` · ${activeVersion.data.meta.days} 天 ${activeVersion.data.meta.nights} 晚` : ''}
          {plan.date_from ? ` · ${plan.date_from}—${plan.date_to ?? ''}` : ' · 出发日期待定'}
          {' · 底图：'}
          {getMapAdapter().displayName}
        </div>

        <Tabs
          value={tab}
          onChange={(_event, next: DetailTab) => navigate(tabPath(next))}
          sx={{ minHeight: 34, mt: 0.5 }}
          data-testid="detail-tabs"
        >
          <Tab label="行程" value="itinerary" />
          <Tab label="记账" value="expenses" />
          <Tab label="团队" value="team" />
        </Tabs>
      </div>

      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        {tab === 'itinerary' ? (
          <ItineraryTab
            planId={planId}
            plan={plan}
            versionId={versionId ?? null}
            permissions={permissions}
          />
        ) : null}
        {tab === 'expenses' ? (
          <ExpenseTab planId={planId} plan={plan} permissions={permissions} />
        ) : null}
        {tab === 'team' ? <TeamTab planId={planId} plan={plan} permissions={permissions} /> : null}
      </div>
    </div>
  );
}

export default PlanDetailPage;
