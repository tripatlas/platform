/**
 * 登录页。
 * ---------------------------------------------------------------
 * 【本地模式】后端未就绪时，任意非空邮箱 + 密码即可登录；
 * 演示账号见下方提示（`admin@trip.local` 是演示用超级管理员）。
 */

import { useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import Paper from '@mui/material/Paper';
import TextField from '@mui/material/TextField';
import { useSession } from '../hooks/useSession';
import { DEMO_ADMIN_EMAIL, DEMO_USER_EMAIL } from '../data/session';

/** 登录页。 */
export function LoginPage(): JSX.Element {
  const { session, loading, error: bootstrapError, signIn, mode, refresh } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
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
        <div className="ta-muted ta-small" style={{ marginBottom: 20 }}>
          旅行计划 + 记账 · 同源渲染
        </div>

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
            本地模式下密码任意非空即可。
          </div>
        </div>
      </Paper>
    </div>
  );
}

export default LoginPage;
