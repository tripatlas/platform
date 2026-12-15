/**
 * 计划详情页。
 * ---------------------------------------------------------------
 * 页级 Tab：行程 / 记账 / 团队。
 * 行程 Tab 的内容**完全由同源渲染器产出**（见 `ItineraryTab`）。
 *
 * 【导航层级（三层，三种形态，永不同形相撞）】
 * L0 全局导航 → 顶栏（桌面）/ 底部 Tab Bar（移动）
 * L1 计划分区 → 本页**下划线页签**（行程 / 记账 / 团队）
 * L2 行程视图 → 渲染器自带的**分段控件**（行程 / 费用 / 总览与提醒）
 * L3 筛选 → 渲染器自带的**胶囊 chip**（日期 / 方式）
 *
 * 【为什么版本切换与导入/导出在页头】
 * 它们原本占一行「工具条」，而那一行里的 D1..D9 与渲染器自己的日期 chip
 * 是同一状态的两套 UI —— 用户看到两个日期选择器，且只能点得动其中一个。
 * 现在工具条整行删除，行程外壳状态（`useTripShell`）提升到页头，
 * 由页头承载版本切换与导入/导出。
 */

import { useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import Button from '@mui/material/Button';
import IconButton from '@mui/material/IconButton';
import Menu from '@mui/material/Menu';
import MenuItem from '@mui/material/MenuItem';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import { useAsyncData } from '../hooks/useAsyncData';
import { usePermissions } from '../hooks/usePermissions';
import { useTripShell } from '../hooks/useTripShell';
import {
  createShareLink,
  deletePlan,
  getPlan,
  listShareLinks,
} from '../data/repository';
import { copyText } from '../lib/clipboard';
import { getMapAdapter } from '../lib/mapAdapter';
import { Icon } from '../components/Icon';
import { VersionSwitcher } from '../components/VersionSwitcher';
import { ItineraryTab } from './ItineraryTab';
import { LiveTripPage } from './LiveTripPage';
import { ExpenseTab } from './ExpenseTab';
import { TeamTab } from './TeamTab';
import type { Plan } from '../data/types';

/** 页级 Tab 标识。 */
type DetailTab = 'live' | 'itinerary' | 'expenses' | 'team';

/** 计划详情页。 */
export function PlanDetailPage(): JSX.Element {
  const { planId, versionId } = useParams<{ planId: string; versionId: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  /** 「分享」下拉（R8：导出菜单只剩「复制分享链接」）。 */
  const [shareMenuAnchor, setShareMenuAnchor] = useState<HTMLElement | null>(null);
  /** 复制结果的即时回显（成功 / 失败原因）。 */
  const [shareNotice, setShareNotice] = useState('');

  const { data: plan, loading, error: planError, reload: reloadPlan } = useAsyncData<Plan | undefined>(
    () => (planId ? getPlan(planId) : Promise.resolve(undefined)),
    [planId],
  );
  const shell = useTripShell(planId ?? null, versionId ?? null);
  const permissions = usePermissions(planId ?? null, plan?.owner_user_id);
  const version = shell.state.version;
  const activeVersion = shell.state.activeVersion;
  const [restoreError, setRestoreError] = useState('');

  const tab: DetailTab = useMemo(() => {
    if (location.pathname.endsWith('/expenses')) return 'expenses';
    if (location.pathname.endsWith('/team')) return 'team';
    if (location.pathname.endsWith('/itinerary')) return 'itinerary';
    return 'live';
  }, [location.pathname]);

  if (!planId) return <div>缺少计划 id</div>;

  if (loading && !plan) {
    return (
      <div className="ta-page" style={{ padding: 24 }}>
        <div className="ta-skeleton" style={{ height: 26, width: 220, marginBottom: 12 }} />
        <div className="ta-skeleton" style={{ height: 14, width: 320 }} />
      </div>
    );
  }

  if (planError) {
    return (
      <div className="ta-page" style={{ padding: 24, maxWidth: 520 }}>
        <div className="ta-notice ta-notice--danger" data-testid="plan-load-error">
          加载失败：{planError.message}
        </div>
        <Button variant="contained" style={{ marginTop: 14 }} onClick={() => reloadPlan()} data-testid="plan-load-retry">
          重试
        </Button>
      </div>
    );
  }

  if (!plan) {
    return (
      <div className="ta-page" style={{ padding: 24 }}>
        <p style={{ marginBottom: 12 }}>计划不存在或已被删除。</p>
        <Button component={Link} to="/plans" variant="contained">
          回到我的计划
        </Button>
      </div>
    );
  }

  /**
   * 复制分享链接（R8：分享是**唯一**正式出口）。
   *
   * 【行为】已有可用链接就复制它（令牌对创建者一直可见），没有再创建一条，
   * 免得每次点「复制分享链接」都多出一条一次性链接。
   * 【不再提供「下载单文件 HTML」】那份产物只由「和 AI 改」抽屉产出（见 R9.4），
   * 用途是交给 AI 改，不是给人分发 —— 从菜单里撤掉入口，能力本身保留。
   */
  const handleCopyShareLink = async (): Promise<void> => {
    setShareMenuAnchor(null);
    setShareNotice('');
    try {
      const links = await listShareLinks(planId);
      const reusable = links.find((link) => !link.revoked && link.token);
      if (reusable?.token) {
        const ok = await copyText(`${window.location.origin}/s/${reusable.token}`);
        setShareNotice(ok ? '已复制分享链接' : '复制失败，请手动复制');
        return;
      }
      const created = await createShareLink(planId, {
        include_budget: true,
        show_members: false,
        include_notes: true,
        mode: 'latest',
        show_map: true,
      });
      const url = /^https?:\/\//.test(created.url) ? created.url : `${window.location.origin}${created.url}`;
      const ok = await copyText(url);
      setShareNotice(ok ? '已复制分享链接' : `已创建：${url}`);
    } catch (cause) {
      setShareNotice(cause instanceof Error ? cause.message : '复制分享链接失败');
    }
  };

  /** 「设为当前」：以正在查看的历史版本为内容落一个新版本（R1）。 */
  const handleRestore = async (): Promise<void> => {
    setRestoreError('');
    try {
      await shell.restoreCurrent();
    } catch (cause) {
      setRestoreError(cause instanceof Error ? cause.message : '设为当前失败，请重试');
    }
  };

  /** 删除计划（软删除）。 */
  const handleDelete = async (): Promise<void> => {
    setMenuAnchor(null);
    try {
      await deletePlan(planId);
      navigate('/plans');
    } catch (cause) {
      setShareNotice(cause instanceof Error ? cause.message : '删除失败，请重试');
    }
  };

  const tabPath = (next: DetailTab): string => `/plans/${planId}/${next}`;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
      <div className="ta-detailhead">
        <div className="ta-detailhead__row">
          <div style={{ minWidth: 0 }}>
            <div className="ta-detailhead__title">{plan.title}</div>
            <div className="ta-detailhead__meta">
              {plan.origin} 出发
              {version ? ` · ${version.data.meta.days} 天 ${version.data.meta.nights} 晚` : ''}
              {plan.date_from ? ` · ${plan.date_from}—${plan.date_to ?? ''}` : ' · 出发日期待定'}
              {' · 底图：'}
              {getMapAdapter().isConfigured() ? getMapAdapter().displayName : '示意图（高德公开瓦片，免 key）'}
            </div>
          </div>
          <div style={{ flex: 1 }} />
          {tab === 'itinerary' && shell.state.versions.length > 0 ? (
            <VersionSwitcher
              versions={shell.state.versions}
              currentVersionId={shell.state.versionId}
              activeVersionId={activeVersion?.id ?? null}
              onChange={shell.selectVersion}
              restoring={shell.state.restoring}
              {...(permissions.can('C03') ? { onRestore: () => void handleRestore() } : {})}
            />
          ) : null}
          {tab === 'itinerary' && permissions.can('C03') ? (
            <Button
              size="small"
              variant="outlined"
              startIcon={<Icon name="upload" size={16} />}
              component={Link}
              to={`/plans/${planId}/import`}
              data-testid="import-button"
            >
              导入
            </Button>
          ) : null}
          {/*
            「分享」取代了原来的「导出」：导出菜单里**只有**「复制分享链接」一项。
            按钮本身仍按 C04（全员可见）渲染，真正的创建 / 撤销权限由 C13 决定，
            无权限时菜单项置灰并给出说明（服务端同样强制）。
          */}
          {permissions.can('C04') && version ? (
            <Button
              size="small"
              variant="outlined"
              onClick={(event) => setShareMenuAnchor(event.currentTarget)}
              data-testid="export-button"
            >
              分享
            </Button>
          ) : null}
          <Menu
            anchorEl={shareMenuAnchor}
            open={shareMenuAnchor !== null}
            onClose={() => setShareMenuAnchor(null)}
            data-testid="share-menu"
          >
            <MenuItem
              onClick={() => void handleCopyShareLink()}
              disabled={!permissions.can('C13')}
              data-testid="copy-share-link"
            >
              复制分享链接
            </MenuItem>
            {!permissions.can('C13') ? (
              <MenuItem disabled sx={{ fontSize: 12, opacity: '1 !important' }}>
                仅拥有者 / 管理可创建分享链接
              </MenuItem>
            ) : null}
          </Menu>
          {shareNotice ? (
            <span className="ta-small ta-muted" data-testid="share-copy-notice">
              {shareNotice}
            </span>
          ) : null}
          <IconButton
            size="small"
            aria-label="更多"
            onClick={(event) => setMenuAnchor(event.currentTarget)}
            data-testid="detail-more"
          >
            <Icon name="more" size={18} />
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

        {/*
          历史版本横幅：常驻在页头，滚动行程时也看得见。
          「查看」与「生效」分离 —— 只切下拉不改真源，要生效必须点这里。
        */}
        {shell.state.isViewingHistory && version && activeVersion ? (
          <div
            className="ta-notice ta-notice--warn"
            data-testid="version-history-banner"
            style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '10px 0 0' }}
          >
            <span style={{ flex: 1, minWidth: 0 }}>
              你正在查看 v{version.version_no}（历史版本）· 当前为 v{activeVersion.version_no}
              {restoreError ? ` · ${restoreError}` : ''}
            </span>
            {permissions.can('C03') ? (
              <Button
                size="small"
                variant="contained"
                onClick={() => void handleRestore()}
                disabled={shell.state.restoring}
                data-testid="banner-restore"
                sx={{ flex: 'none' }}
              >
                {shell.state.restoring ? '处理中…' : '设为当前'}
              </Button>
            ) : null}
          </div>
        ) : null}

        <Tabs
          value={tab}
          onChange={(_event, next: DetailTab) => navigate(tabPath(next))}
          data-testid="detail-tabs"
        >
          {/* 「在路上」是执行视角（当前走到哪一步 + 当场记账），默认落点；
              「行程」是浏览视角（整份行程 + 筛选）—— 与 App 端一致。
              名字不用「今日」：它展示的是**整份行程**的当前定位 + 当天时间线，
              不是只有今天，也不假设你真的在旅途中的那一天。 */}
          <Tab label="在路上" value="live" />
          <Tab label="行程" value="itinerary" />
          <Tab label="记账" value="expenses" />
          <Tab label="团队" value="team" />
        </Tabs>
      </div>

      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        {tab === 'live' ? (
          version ? (
            <LiveTripPage planId={planId} trip={version.data} />
          ) : (
            <div className="ta-page" style={{ padding: 20 }}>
              <div className="ta-notice ta-notice--info">
                这个计划还没有行程。导入 AI 生成的 HTML 后，这里会按时间推进当前节点。
              </div>
            </div>
          )
        ) : null}
        {tab === 'itinerary' ? (
          <ItineraryTab planId={planId} plan={plan} permissions={permissions} shell={shell} />
        ) : null}
        {tab === 'expenses' ? (
          <ExpenseTab planId={planId} plan={plan} permissions={permissions} />
        ) : null}
        {tab === 'team' ? <TeamTab planId={planId} permissions={permissions} /> : null}
      </div>
    </div>
  );
}

export default PlanDetailPage;
