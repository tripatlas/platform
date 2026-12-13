/**
 * 分享页（匿名只读）。
 * ---------------------------------------------------------------
 * 【红线】
 * - **只读**：没有「记账」Tab、没有分享按钮（禁止二次分享）；
 * - **只行程**：分享内容**只含行程域**，不含账单、结算、票据、成员联系方式
 *   （物理隔离）；
 * - 行程内容**完全由同源渲染器产出**，与 App 内所见一致；
 * - 地图：开启真实在线地图（配置 `VITE_AMAP_KEY` 时）；未配置仍降级为
 *   自带示意图 + 高德公开瓦片，不会白屏。
 */

import { useCallback, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import Button from '@mui/material/Button';
import Paper from '@mui/material/Paper';
import TextField from '@mui/material/TextField';
import { summarizeBudget } from '@tripatlas/shared/budget';
import { ApiError, setSharePassword } from '../api/client';
import { TripSurface } from '../components/TripSurface';
import { getPublicPlan } from '../data/repository';
import { publicDtoToTrip } from '../data/publicDto';
import { yuan } from '../lib/format';
import type { PublicPlanDTO } from '../data/types';

/** 分享页。 */
export function SharePage(): JSX.Element {
  const { token = '' } = useParams<{ token: string }>();
  const [searchParams] = useSearchParams();
  const [data, setData] = useState<PublicPlanDTO | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error' | 'locked'>('loading');
  const [message, setMessage] = useState('');
  const [password, setPassword] = useState('');

  /** 拉取分享数据。 */
  const load = useCallback(
    async (pwd?: string): Promise<void> => {
      setStatus('loading');
      if (pwd !== undefined) setSharePassword(pwd);
      try {
        const result = await getPublicPlan(token);
        if (!result) {
          setStatus('error');
          setMessage('链接不存在、已撤销或已过期。');
          return;
        }
        setData(result);
        setStatus('ready');
      } catch (cause) {
        if (cause instanceof ApiError && (cause.status === 401 || cause.status === 423)) {
          setStatus('locked');
          setMessage('该链接需要访问密码。');
          return;
        }
        setStatus('error');
        setMessage(cause instanceof Error ? cause.message : String(cause));
      }
    },
    [token],
  );

  // 首次加载（URL 上带 `locked=1` 表示需要口令）。
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (status === 'loading') {
    return <div style={{ padding: 24 }} className="ta-muted ta-small">加载中…</div>;
  }

  if (status === 'error') {
    return (
      <div style={{ padding: 24, maxWidth: 520, margin: '0 auto' }}>
        <div className="ta-notice ta-notice--danger">{message}</div>
      </div>
    );
  }

  if (status === 'locked') {
    return (
      <div style={{ padding: 24, maxWidth: 420, margin: '0 auto' }}>
        <div className="ta-notice ta-notice--warn" style={{ marginBottom: 14 }}>
          {message}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <TextField
            size="small"
            label="访问密码"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            type="password"
            data-testid="share-password"
          />
          <Button variant="contained" onClick={() => void load(password)}>
            查看
          </Button>
        </div>
      </div>
    );
  }

  if (!data) return <div style={{ padding: 24 }}>暂无内容</div>;

  const trip = publicDtoToTrip(data);
  const budget = data.public_meta.includes_budget
    ? summarizeBudget(data.budget_items ?? [], trip.meta.travelers)
    : null;

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg)' }}>
      <div
        style={{
          padding: '10px 18px',
          background: 'var(--card)',
          borderBottom: '1px solid var(--line)',
          display: 'flex',
          alignItems: 'center',
          gap: 10,
          flexWrap: 'wrap',
        }}
      >
        <b style={{ fontSize: 13 }}>你正在查看只读分享视图</b>
        <span className="ta-notice ta-notice--info ta-small" style={{ padding: '2px 8px' }}>
          ⓘ 账单不包含在分享内容中
        </span>
        {searchParams.get('locked') === '1' ? (
          <span className="ta-small ta-muted">（需要密码）</span>
        ) : null}
      </div>

      <div style={{ padding: '14px 18px' }}>
        <h1 style={{ margin: 0, fontSize: 19 }}>{data.plan_public.title}</h1>
        <div className="ta-muted ta-small" style={{ marginTop: 2 }}>
          {data.plan_public.meta.origin} 出发 · {data.plan_public.meta.days} 天{' '}
          {data.plan_public.meta.nights} 晚
          {data.plan_public.meta.start_date
            ? ` · ${data.plan_public.meta.start_date}—${data.plan_public.meta.end_date ?? ''}`
            : ''}
        </div>
        {data.public_meta.show_members && data.plan_public.members?.length ? (
          <div className="ta-small ta-muted" style={{ marginTop: 4 }}>
            同行人：{data.plan_public.members.map((member) => member.display_name).join('、')}
          </div>
        ) : null}
      </div>

      <div style={{ height: 'calc(100vh - 190px)', minHeight: 420 }}>
        {/* ★ 同源渲染：与 App 内、导出 HTML 完全一致；分享页也加载真实在线地图 */}
        <TripSurface data={trip} enableMap={true} height="100%" />
      </div>

      {budget ? (
        <div style={{ padding: '0 18px 24px' }}>
          <Paper variant="outlined" sx={{ p: 2, maxWidth: 720 }}>
            <b style={{ fontSize: 13 }}>⚠ 以下为行程预算估算（非实际支出）</b>
            <div className="ta-small" style={{ marginTop: 8, lineHeight: 2 }}>
              节俭合计 {yuan(budget.low)}　舒适合计 {yuan(budget.high)}　
              人均 {yuan(Math.round(budget.low / (budget.travelers || 1)))}–
              {yuan(Math.round(budget.high / (budget.travelers || 1)))}
            </div>
          </Paper>
        </div>
      ) : null}
    </div>
  );
}

export default SharePage;
