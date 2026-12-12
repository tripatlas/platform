/**
 * 计划列表页。
 * ---------------------------------------------------------------
 * - 卡片展示：角色徽标、路线、日期区间、人数天数、行程版本、
 *   **实际支出与预算估算并列展示**（两者永不合并）；
 * - 空态有主行动（新建计划）；
 * - 删除为软删除，10 秒内可撤销。
 */

import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import IconButton from '@mui/material/IconButton';
import MenuItem from '@mui/material/MenuItem';
import Paper from '@mui/material/Paper';
import Snackbar from '@mui/material/Snackbar';
import TextField from '@mui/material/TextField';
import { useAsyncData } from '../hooks/useAsyncData';
import { deletePlan, listPlans, restorePlan } from '../data/repository';
import { EmptyState } from '../components/EmptyState';
import { MEMBER_ROLE_LABELS } from '../lib/capabilities';
import { daysBetween, formatMonthDay } from '../lib/date';
import { money, yuan } from '../lib/format';
import type { PlanSummary } from '../data/types';

/** 计划列表页。 */
export function PlanListPage(): JSX.Element {
  const navigate = useNavigate();
  const [sort, setSort] = useState<'created_at' | 'start_date'>('created_at');
  const { data, loading, reload } = useAsyncData<PlanSummary[]>(
    () => listPlans(sort),
    [sort],
  );
  const [undoId, setUndoId] = useState<string | null>(null);

  /** 软删除计划（10 秒内可撤销）。 */
  const handleDelete = async (planId: string): Promise<void> => {
    await deletePlan(planId);
    setUndoId(planId);
    await reload();
  };

  /** 撤销删除。 */
  const handleUndo = async (): Promise<void> => {
    if (!undoId) return;
    await restorePlan(undoId);
    setUndoId(null);
    await reload();
  };

  return (
    <div style={{ maxWidth: 1080, margin: '0 auto' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          marginBottom: 16,
          flexWrap: 'wrap',
        }}
      >
        <h1 style={{ margin: 0, fontSize: 20 }}>我的旅行计划</h1>
        <div style={{ flex: 1 }} />
        <TextField
          select
          label="排序"
          size="small"
          value={sort}
          onChange={(event) => setSort(event.target.value as 'created_at' | 'start_date')}
          sx={{ width: 150 }}
          SelectProps={{ inputProps: { 'data-testid': 'plan-sort' } }}
        >
          <MenuItem value="created_at">最新创建</MenuItem>
          <MenuItem value="start_date">出发日期</MenuItem>
        </TextField>
        <Button
          variant="contained"
          onClick={() => navigate('/plans/new')}
          data-testid="create-plan-button"
        >
          ＋ 新建计划
        </Button>
      </div>

      {loading && !data ? (
        <div className="ta-muted ta-small">加载中…</div>
      ) : null}

      {data && data.length === 0 ? (
        <EmptyState
          title="还没有旅行计划"
          description="创建一个计划，填写出发地、目的地与日期，随后导入或生成行程。"
          actionLabel="＋ 新建计划"
          onAction={() => navigate('/plans/new')}
          icon="🧭"
        />
      ) : null}

      <div style={{ display: 'grid', gap: 12 }}>
        {(data ?? []).map((plan) => (
          <PlanCard key={plan.id} plan={plan} onDelete={() => void handleDelete(plan.id)} />
        ))}
      </div>

      <Snackbar
        open={undoId !== null}
        autoHideDuration={10000}
        onClose={() => setUndoId(null)}
        message="计划已删除"
        action={
          <Button color="inherit" size="small" onClick={() => void handleUndo()}>
            撤销
          </Button>
        }
      />
    </div>
  );
}

/** 计划卡片。 */
function PlanCard({ plan, onDelete }: { plan: PlanSummary; onDelete: () => void }): JSX.Element {
  const days = plan.date_from && plan.date_to ? daysBetween(plan.date_from, plan.date_to) : null;
  const hasItinerary = plan.latest_version_no > 0;
  const hasExpense = plan.expense_total_cents > 0;

  return (
    <Paper variant="outlined" sx={{ p: 2 }} data-testid={`plan-card-${plan.id}`}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <b style={{ fontSize: 15 }}>{plan.title}</b>
        <Chip size="small" label={MEMBER_ROLE_LABELS[plan.my_role]} variant="outlined" />
        <Chip size="small" label="已同步 ✓" color="success" variant="outlined" />
        <div style={{ flex: 1 }} />
        <IconButton size="small" onClick={onDelete} aria-label="删除计划" data-testid="plan-more">
          ⋯
        </IconButton>
      </div>

      <div style={{ marginTop: 6, fontSize: 13 }}>
        {plan.origin || '出发地待定'} → {plan.destinations.join(' · ') || '目的地待定'}
      </div>

      <div className="ta-muted ta-small" style={{ marginTop: 2 }}>
        {plan.date_from && plan.date_to
          ? `${plan.date_from} → ${plan.date_to}`
          : '出发日期待定'}
        {' · '}
        {plan.travelers} 人
        {days ? ` · ${days} 天 ${Math.max(0, days - 1)} 晚` : ''}
      </div>

      <div className="ta-small" style={{ marginTop: 8, display: 'flex', gap: 18, flexWrap: 'wrap' }}>
        <span>
          🗺 行程 {hasItinerary ? `v${plan.latest_version_no}` : '（暂无）'}
        </span>
        <span>
          💰 实际支出 {money(plan.expense_total_cents)}
          {hasExpense ? '' : '（暂无账单）'}
        </span>
        <span className="ta-muted">
          预算估算 {yuan(plan.budget_estimate_yuan)}
        </span>
      </div>

      <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
        <Button
          size="small"
          variant="contained"
          component={Link}
          to={`/plans/${plan.id}/itinerary`}
          data-testid="open-itinerary"
        >
          打开行程
        </Button>
        <Button size="small" variant="outlined" component={Link} to={`/plans/${plan.id}/expenses`}>
          记账
        </Button>
        <Button size="small" variant="outlined" component={Link} to={`/plans/${plan.id}/team`}>
          分享
        </Button>
      </div>
    </Paper>
  );
}

export default PlanListPage;
