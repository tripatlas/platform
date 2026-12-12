/**
 * 登录 / 注册页。
 * ---------------------------------------------------------------
 * 【登录】
 * - 远程模式：调 `/api/auth/login`；
 * - 本地模式（后端未就绪）：任意非空邮箱 + 密码即可登录；
 *   演示账号见下方提示（`admin@trip.local` 是演示用超级管理员）。
 *
 * 【注册】
 * - 远程模式：调 `/api/auth/register`，成功后**直接登录**（服务端签发会话）；
 * - 本地模式：写入本机浏览器库并建立会话（先本地记着，之后可连服务端）。
 *   平台级角色**不可自助选择**：新账号一律是普通用户（`platform_role=user`）。
 */

import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import Paper from '@mui/material/Paper';
import TextField from '@mui/material/TextField';
import { useSession } from '../hooks/useSession';
import { DEMO_ADMIN_EMAIL, DEMO_USER_EMAIL } from '../data/session';

/** 当前表单：登录 or 注册。 */
type AuthTab = 'login' | 'register';

/** 登录页。 */
export function LoginPage(): JSX.Element {
  const { session, loading, error: bootstrapError, signIn, signUp, mode, refresh } = useSession();
  const navigate = useNavigate();
  const location = useLocation();

  const [tab, setTab] = useState<AuthTab>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const from = (location.state as { from?: string } | null)?.from ?? '/plans';

  if (!loading && session) {
    return <Navigate to={from} replace />;
  }

  /**
   * 数据层尚未初始化完成（正在探测后端 / 播种本地 fixture）时**不渲染表单** ——
   * 否则用户可能在播种完成前登录，导致拿到一个没有演示数据的空账号。
   */
  if (loading) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <CircularProgress size={28} />
        <span className="ta-muted ta-small" style={{ marginLeft: 12 }}>
          正在准备本地数据…
        </span>
      </div>
    );
  }

  /**
   * 数据层初始化失败 → **不能**停在转圈态。
   * 给出明确错误 + 重试入口，让用户可以重新初始化。
   */
  if (bootstrapError) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 16,
        }}
      >
        <Paper variant="outlined" sx={{ p: 4, width: '100%', maxWidth: 420 }}>
          <div style={{ fontWeight: 700, fontSize: 16, marginBottom: 8 }}>初始化失败</div>
          <div className="ta-notice ta-notice--danger" data-testid="bootstrap-error">
            数据层初始化失败：{bootstrapError.message}
          </div>
          <Button
            variant="contained"
            fullWidth
            style={{ marginTop: 16 }}
            onClick={() => void refresh()}
            data-testid="bootstrap-retry"
          >
            重试
          </Button>
        </Paper>
      </div>
    );
  }

  /** 切换表单（清掉上一条错误，避免「注册的错误」出现在登录表单里）。 */
  const switchTab = (next: AuthTab): void => {
    setTab(next);
    setError(null);
  };

  /** 提交登录。 */
  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await signIn(email, password);
      navigate(from, { replace: true });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  /** 提交注册（成功后自动登录并进入应用）。 */
  const handleRegister = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setError(null);
    if (password.length < 8) {
      setError('密码至少 8 位');
      return;
    }
    if (password !== confirmPassword) {
      setError('两次输入的密码不一致');
      return;
    }
    setBusy(true);
    try {
      await signUp({ email, password, display_name: displayName });
      navigate(from, { replace: true });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      style={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
    >
      <Paper variant="outlined" sx={{ p: 4, width: '100%', maxWidth: 380 }}>
        <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--accent)', marginBottom: 2 }}>
          TripAtlas
        </div>
        <div className="ta-muted ta-small" style={{ marginBottom: 16 }}>
          旅行计划 + 记账 · 同源渲染
        </div>

        {/* 登录 / 注册切换 */}
        <div role="tablist" style={{ display: 'flex', gap: 8, marginBottom: 18 }}>
          <Button
            role="tab"
            aria-selected={tab === 'login'}
            variant={tab === 'login' ? 'contained' : 'outlined'}
            size="small"
            fullWidth
            onClick={() => switchTab('login')}
            data-testid="auth-tab-login"
          >
            登录
          </Button>
          <Button
            role="tab"
            aria-selected={tab === 'register'}
            variant={tab === 'register' ? 'contained' : 'outlined'}
            size="small"
            fullWidth
            onClick={() => switchTab('register')}
            data-testid="auth-tab-register"
          >
            注册
          </Button>
        </div>

        {tab === 'login' ? (
          <form onSubmit={(event) => void handleSubmit(event)}>
            <div style={{ display: 'grid', gap: 14 }}>
              <TextField
                label="邮箱"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
                fullWidth
                autoComplete="username"
                inputProps={{ 'data-testid': 'login-email' }}
              />
              <TextField
                label="密码"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                fullWidth
                autoComplete="current-password"
                inputProps={{ 'data-testid': 'login-password' }}
              />
              {error ? (
                <div className="ta-notice ta-notice--danger" data-testid="login-error">
                  {error}
                </div>
              ) : null}
              <Button
                type="submit"
                variant="contained"
                disabled={busy}
                fullWidth
                data-testid="login-submit"
              >
                登录
              </Button>
            </div>
          </form>
        ) : (
          <form onSubmit={(event) => void handleRegister(event)}>
            <div style={{ display: 'grid', gap: 14 }}>
              <TextField
                label="昵称"
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                required
                fullWidth
                autoComplete="nickname"
                inputProps={{ 'data-testid': 'register-name' }}
              />
              <TextField
                label="邮箱"
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
                fullWidth
                autoComplete="username"
                inputProps={{ 'data-testid': 'register-email' }}
              />
              <TextField
                label="密码"
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                fullWidth
                helperText="至少 8 位"
                autoComplete="new-password"
                inputProps={{ 'data-testid': 'register-password' }}
              />
              <TextField
                label="确认密码"
                type="password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                required
                fullWidth
                autoComplete="new-password"
                inputProps={{ 'data-testid': 'register-confirm' }}
              />
              {error ? (
                <div className="ta-notice ta-notice--danger" data-testid="register-error">
                  {error}
                </div>
              ) : null}
              <Button
                type="submit"
                variant="contained"
                disabled={busy}
                fullWidth
                data-testid="register-submit"
              >
                注册并登录
              </Button>
              <div className="ta-muted ta-small">
                新账号默认为普通用户；管理员权限只能由服务端授予（环境变量或平台治理页）。
              </div>
            </div>
          </form>
        )}

        <div
          className="ta-notice ta-notice--info"
          style={{ marginTop: 18, flexDirection: 'column', gap: 2 }}
        >
          <div>
            当前为<b>{mode === 'remote' ? '在线模式' : '本地模式'}</b>
            {mode === 'local' ? '（后端未就绪，数据存本机浏览器）' : ''}
          </div>
          <div className="ta-small">
            演示账号：
            <code>{DEMO_USER_EMAIL}</code>（计划拥有者）
            <br />
            <code>{DEMO_ADMIN_EMAIL}</code>（平台超管）
            <br />
            本地模式下登录密码任意非空即可。
          </div>
        </div>
      </Paper>
    </div>
  );
}

export default LoginPage;
