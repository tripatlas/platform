/**
 * 草稿评审卡（R6）。
 * ---------------------------------------------------------------
 * 【口径 · 整份采纳】
 * 采纳粒度 = **整份**（不做逐天勾选）；但影响范围必须**按天分组**展示，
 * 让用户一眼看清「哪几天动了、预算有没有动」。
 *
 * 【红线 · 只说三档】
 * 判定只用两档词：`能采纳` / `要确认`。**绝不**出现 P1/P2/P3、L0–L3、
 * `JSON Patch`、`ops`、`MCP`、`连接器` 等内部术语。
 *
 * 【打回话术】
 * 生成的是一段**可直接粘贴**给 AI 的中文回话（被拒的部分 / 原因 / 希望怎么改 /
 * 基准版本），不需要用户再加工。
 */

import { useMemo, useState } from 'react';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import { copyText } from '../lib/clipboard';
import type { DraftView } from '../api/drafts';

/** 评审卡属性。 */
export interface DraftReviewProps {
  /** 草稿详情。 */
  draft: DraftView;
  /** 当前最新版本号（用于和基准对比）；null 表示未知。 */
  currentVersionNo: number | null;
  /** 草稿是否已过期。 */
  expired: boolean;
  /** 正在采纳 / 打回。 */
  busy: boolean;
  /** 采纳失败的错误文案。 */
  error: string | null;
  /** 打回成功后的提示。 */
  notice: string | null;
  /** 点「全部采纳」。 */
  onAdopt: () => void;
  /** 生成回话的同时打回。 */
  onReject: (reply: string) => void;
  /** 点「看看改后」定位到预览。 */
  onPreview: () => void;
}

/** 三个快捷原因（点一下即填入「原因」）。 */
const QUICK_REASONS: readonly string[] = ['风格不喜欢', '信息有误', '太赶了'];

/** 把 ISO 时间格式化为 `HH:MM`。 */
function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

/** 来源文案（不暴露内部通道代号）。 */
function sourceLabel(channel: string): string {
  return channel === 'platform_ai' ? '平台内生成' : '外部 AI';
}

/**
 * 生成可直接粘贴的中文回话。
 *
 * @param draft 草稿（用其影响范围与基准版本号）
 * @param reason 原因（快捷原因或自由填写）
 * @param expected 期望怎么改
 * @returns 回话文本
 */
export function buildRejectReply(draft: DraftView, reason: string, expected: string): string {
  const parts: string[] = [];
  const changedDays = (draft.impact?.days ?? []).filter((day) => day.changed);
  for (const day of changedDays) parts.push(`第 ${day.day_no} 天的安排`);
  if (draft.impact?.budget_changed) parts.push('预算');
  const rejectedParts = parts.length > 0 ? parts.join('、') : '整份改动';
  const reasonText = reason.trim() || '（未填写）';
  const expectedText = expected.trim() || '（未填写）';
  return [
    '这版我先不用了。',
    `- 被拒的部分：${rejectedParts}`,
    `- 原因：${reasonText}`,
    `- 希望怎么改：${expectedText}`,
    draft.base_version_no === 0
      ? '当前还没有行程（首版），麻烦按上面的意见再改一版。'
      : `基准版本 v${draft.base_version_no}，麻烦基于它再改一版。`,
  ].join('\n');
}

/**
 * 草稿评审卡。
 */
export function DraftReview({
  draft,
  currentVersionNo,
  expired,
  busy,
  error,
  notice,
  onAdopt,
  onReject,
  onPreview,
}: DraftReviewProps): JSX.Element {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [expected, setExpected] = useState('');
  const [reply, setReply] = useState('');
  const [copied, setCopied] = useState(false);

  /** 改过的天（只列 `changed === true` 的天）。 */
  const changedDays = useMemo(
    () => (draft.impact?.days ?? []).filter((day) => day.changed),
    [draft.impact],
  );

  /** 判定：只用两档词。 */
  const verdict = draft.issues.length === 0 ? '能采纳' : '要确认';

  /** 基准是否需要提醒（基准与当前不一致）。 */
  const needsAttention = currentVersionNo !== null && currentVersionNo !== draft.base_version_no;

  /** 生成回话（同时打回）。 */
  const handleGenerate = (): void => {
    const text = buildRejectReply(draft, reason, expected);
    setReply(text);
    setCopied(false);
    onReject(text);
  };

  /** 复制回话。 */
  const handleCopy = async (): Promise<void> => {
    const ok = await copyText(reply);
    setCopied(ok);
  };

  return (
    <div data-testid="draft-review">
      {/* 抬头：收到一份改动 · 来源 · 时间 */}
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
        <b style={{ fontSize: 16 }}>收到一份改动</b>
        <span className="ta-muted ta-small" data-testid="draft-review-source">
          来源：{sourceLabel(draft.source_channel)} · {formatTime(draft.created_at)}
        </span>
      </div>

      {/* 判定 */}
      <div style={{ marginTop: 6 }} data-testid="draft-review-verdict">
        判定：
        <b style={{ color: draft.issues.length === 0 ? 'var(--accent)' : 'var(--city)' }}>{verdict}</b>
      </div>

      {/* 基准 */}
      <div style={{ marginTop: 4 }} className="ta-small" data-testid="draft-review-base">
        基准：{draft.base_version_no === 0 ? '首版（空行程）' : `v${draft.base_version_no}`}
        {needsAttention ? (
          <span className="ta-muted">（当前 v{currentVersionNo}，需要你看一眼）</span>
        ) : null}
      </div>

      {expired ? (
        <div
          className="ta-notice ta-notice--danger"
          style={{ marginTop: 10 }}
          data-testid="draft-review-expired"
        >
          这份改动已过期（保留 30 天）。你仍可以查看改后内容，但不能再采纳。
        </div>
      ) : null}

      {/* 影响范围（按天分组） */}
      <div style={{ marginTop: 14 }} data-testid="draft-review-impact">
        <div style={{ fontWeight: 600, marginBottom: 6 }}>影响范围</div>
        {changedDays.length === 0 && !draft.impact?.budget_changed ? (
          <div className="ta-muted ta-small">没有可比较的改动。</div>
        ) : (
          <ul style={{ margin: 0, paddingLeft: 0, listStyle: 'none' }}>
            {changedDays.map((day) => (
              <li
                key={day.day_no}
                data-testid={`impact-day-${day.day_no}`}
                style={{ display: 'flex', gap: 10, padding: '3px 0' }}
              >
                <span style={{ minWidth: 64, fontWeight: 600 }}>第 {day.day_no} 天</span>
                <span className="ta-small">{day.changes.join(' · ') || '有改动'}</span>
              </li>
            ))}
            {draft.impact?.budget_changed ? (
              <li style={{ display: 'flex', gap: 10, padding: '3px 0' }} data-testid="impact-budget">
                <span style={{ minWidth: 64, fontWeight: 600 }}>预算</span>
                <span className="ta-small">有调整</span>
              </li>
            ) : null}
          </ul>
        )}
      </div>

      {error ? (
        <div className="ta-notice ta-notice--danger" style={{ marginTop: 12 }} data-testid="draft-review-error">
          {error}
          <Button size="small" sx={{ ml: 1 }} onClick={onAdopt} disabled={busy}>
            重试
          </Button>
        </div>
      ) : null}
      {notice ? (
        <div className="ta-notice ta-notice--info" style={{ marginTop: 12 }} data-testid="draft-review-notice">
          {notice}
        </div>
      ) : null}

      {/* 操作按钮 */}
      <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
        <Button variant="outlined" size="small" onClick={onPreview} data-testid="draft-review-preview">
          看看改后
        </Button>
        <Button
          variant="contained"
          size="small"
          onClick={onAdopt}
          disabled={busy || expired}
          data-testid="draft-review-adopt"
        >
          全部采纳
        </Button>
        <Button
          variant="text"
          size="small"
          onClick={() => setRejecting((prev) => !prev)}
          disabled={busy}
          data-testid="draft-review-reject"
        >
          打回
        </Button>
      </div>

      {/* 打回话术编辑器 */}
      {rejecting ? (
        <div
          style={{ marginTop: 14, borderTop: '1px solid var(--line)', paddingTop: 12 }}
          data-testid="draft-review-reject-editor"
        >
          <div className="ta-small" style={{ marginBottom: 6 }}>快捷原因</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
            {QUICK_REASONS.map((item) => (
              <button
                key={item}
                type="button"
                className={reason === item ? 'ta-chip ta-chip--on' : 'ta-chip'}
                data-testid={`quick-reason-${item}`}
                onClick={() => setReason(item)}
              >
                {item}
              </button>
            ))}
          </div>

          <TextField
            label="原因"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            size="small"
            fullWidth
            placeholder="为什么不用这一版"
            inputProps={{ 'data-testid': 'reject-reason' }}
            sx={{ mb: 1.5 }}
          />
          <TextField
            label="希望怎么改"
            value={expected}
            onChange={(event) => setExpected(event.target.value)}
            size="small"
            fullWidth
            multiline
            minRows={2}
            placeholder="例如：每天最多 3 个地点，晚上不要排活动"
            inputProps={{ 'data-testid': 'reject-expected' }}
            sx={{ mb: 1.5 }}
          />

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button
              variant="contained"
              size="small"
              onClick={handleGenerate}
              disabled={busy}
              data-testid="reject-generate"
            >
              生成回话
            </Button>
            {reply ? (
              <Button
                variant="outlined"
                size="small"
                onClick={() => void handleCopy()}
                data-testid="reject-copy"
              >
                {copied ? '已复制' : '复制回话'}
              </Button>
            ) : null}
          </div>

          {reply ? (
            <TextField
              value={reply}
              multiline
              fullWidth
              minRows={5}
              InputProps={{ readOnly: true }}
              inputProps={{ 'data-testid': 'reject-reply' }}
              sx={{ mt: 1.5 }}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export default DraftReview;
