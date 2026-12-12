/**
 * 应用外壳（顶栏 + 内容区）。
 * ---------------------------------------------------------------
 * 【红线 · 超管入口】平台管理入口**只对超级管理员出现**；
 * 普通用户界面中不存在任何「平台管理」字样或等价入口。
 * 超管在普通用户界面中看到的旅行页面与普通用户**完全一致**（无超管专属按钮）。
 */

import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import Tooltip from '@mui/material/Tooltip';
import { useSession } from '../hooks/useSession';
import { useSyncEngine } from '../hooks/useSyncEngine';

/** 应用外壳属性。 */
export interface AppShellProps {
  /** 内容。 */
  children: ReactNode;
  /** 内容区是否去掉内边距（行程页需要贴合渲染器布局）。 */
  flush?: boolean;
  /** 顶栏右侧的额外内容。 */
  actions?: ReactNode;
  /** 顶栏标题（默认「TripAtlas」）。 */
  title?: string;
}

/** 应用外壳。 */
export function AppShell({ children, flush = false, actions, title }: AppShellProps): JSX.Element {
  const { session, isSuperAdmin, signOut, mode } = useSession();
  const navigate = useNavigate();
  const sync = useSyncEngine(null);

  return (
    <div className="ta-shell">
      <header className="ta-topbar">
        <Link to="/plans" className="ta-topbar__brand" style={{ textDecoration: 'none' }}>
          <span aria-hidden="true">🧭</span>
          <span>{title ?? 'TripAtlas'}</span>
        </Link>
        <nav className="ta-topbar__nav" aria-label="主导航">
          <Button size="small" component={Link} to="/plans">
            我的计划
          </Button>
          <Button size="small" component={Link} to="/templates">
            模板生成
          </Button>
          {/* ★ 平台管理入口：仅超级管理员可见 */}
          {isSuperAdmin ? (
            <Button size="small" component={Link} to="/admin" data-testid="admin-entry">
              平台管理
            </Button>
          ) : null}
        </nav>
        <div className="ta-topbar__spacer" />
        {actions}
        {sync.pending > 0 ? (
          <Tooltip title={`${sync.pending} 条离线修改待同步`}>
            <Chip
              size="small"
              label={`待同步 ${sync.pending}`}
              color="warning"
              variant="outlined"
              data-testid="sync-pending-chip"
            />
          </Tooltip>
        ) : null}
        <Tooltip
          title={mode === 'remote' ? '已连接后端' : '后端未就绪 · 本地模式（数据存本机浏览器）'}
        >
          <Chip
            size="small"
            label={mode === 'remote' ? '已同步 ✓' : '本地模式'}
            color={mode === 'remote' ? 'success' : 'default'}
            variant="outlined"
            data-testid="data-mode-chip"
          />
        </Tooltip>
        {session ? (
          <>
            <span className="ta-muted ta-small" data-testid="current-user">
              {session.user.display_name}
            </span>
            <Button size="small" onClick={() => void signOut().then(() => navigate('/login'))}>
              退出
            </Button>
          </>
        ) : null}
      </header>
      <main className={flush ? 'ta-content ta-content--flush' : 'ta-content'}>{children}</main>
    </div>
  );
}

export default AppShell;
