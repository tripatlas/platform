/**
 * 空状态组件。
 * ---------------------------------------------------------------
 * **每个空态都有主行动**。
 * 空态不是「没有内容」，而是「告诉用户下一步做什么」。
 */

import type { ReactNode } from 'react';
import Button from '@mui/material/Button';
import Paper from '@mui/material/Paper';

/** 空状态属性。 */
export interface EmptyStateProps {
  /** 标题。 */
  title: string;
  /** 说明文案。 */
  description?: string;
  /** 主行动文案（**空态必须有主行动**）。 */
  actionLabel?: string;
  /** 主行动回调。 */
  onAction?: () => void;
  /** 次要行动文案。 */
  secondaryLabel?: string;
  /** 次要行动回调。 */
  onSecondary?: () => void;
  /** 图标 / 装饰。 */
  icon?: ReactNode;
  /** 紧凑模式。 */
  compact?: boolean;
}

/** 空状态。 */
export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
  secondaryLabel,
  onSecondary,
  icon,
  compact = false,
}: EmptyStateProps): JSX.Element {
  return (
    <Paper
      variant="outlined"
      data-testid="empty-state"
      sx={{
        padding: compact ? 3 : 5,
        textAlign: 'center',
        background: 'var(--card)',
        borderColor: 'var(--line)',
      }}
    >
      {icon ? <div style={{ fontSize: compact ? 24 : 34, marginBottom: 8 }}>{icon}</div> : null}
      <div
        style={{
          fontWeight: 700,
          fontSize: compact ? 14 : 16,
          color: 'var(--ink)',
          marginBottom: description ? 6 : 14,
        }}
      >
        {title}
      </div>
      {description ? (
        <div className="ta-muted ta-small" style={{ marginBottom: 16, maxWidth: 520, margin: '0 auto 16px' }}>
          {description}
        </div>
      ) : null}
      {actionLabel || secondaryLabel ? (
        <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
          {actionLabel ? (
            <Button variant="contained" onClick={onAction} data-testid="empty-state-action">
              {actionLabel}
            </Button>
          ) : null}
          {secondaryLabel ? (
            <Button variant="outlined" onClick={onSecondary} data-testid="empty-state-secondary">
              {secondaryLabel}
            </Button>
          ) : null}
        </div>
      ) : null}
    </Paper>
  );
}

export default EmptyState;
