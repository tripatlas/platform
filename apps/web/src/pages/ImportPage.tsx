/**
 * 导入页。
 * ---------------------------------------------------------------
 * 【红线】
 * 1. **导入解析全部在浏览器端完成** —— 后端**不接收原始 HTML**；
 * 2. **L1 静默项不得刷屏** —— 预检面板只显示 L2 级问题，
 *    L1 的内容缺失只给一行汇总提示；
 * 3. **导入只覆盖行程域** —— 账单永不受影响。
 */

import { useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import Button from '@mui/material/Button';
import MenuItem from '@mui/material/MenuItem';
import Paper from '@mui/material/Paper';
import TextField from '@mui/material/TextField';
import { parseImport, type ParseResult } from '@tripatlas/shared/parser';
import type { AutoFixActionId } from '@tripatlas/shared/parser';
import { ImportPrecheckPanel, issueKey } from '../components/ImportPrecheckPanel';
import { SandboxPreview } from '../components/SandboxPreview';
import { getPlan, saveItineraryVersion } from '../data/repository';
import { mergeImportedTrip } from '../lib/importMerge';
import { usePermissions } from '../hooks/usePermissions';

/** 输入方式。 */
type InputMode = 'paste-html' | 'file' | 'paste-json';

/** 导入页。 */
export function ImportPage(): JSX.Element {
  const { planId } = useParams<{ planId: string }>();
  const navigate = useNavigate();
  const permissions = usePermissions(planId ?? null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [mode, setMode] = useState<InputMode>('paste-html');
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState('');
  const [result, setResult] = useState<ParseResult | null>(null);
  const [decisions, setDecisions] = useState<Record<string, AutoFixActionId>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** 解析。 */
  const handleParse = (): void => {
    setError(null);
    setDecisions({});
    try {
      setResult(parseImport(text));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setResult(null);
    }
  };

  /** 读取文件。 */
  const handleFile = async (file: File | undefined): Promise<void> => {
    if (!file) return;
    setFileName(file.name);
    setMode('file');
    setText(await file.text());
  };

  /** 记录用户对每条 L2 问题的选择。 */
  const handleDecide = (issue: ParseResult['issues'][number], actionId: AutoFixActionId): void => {
    setDecisions((prev) => ({ ...prev, [issueKey(issue)]: actionId }));
  };

  /** 选中的动作 id 列表（去重）。 */
  const selectedActions = useMemo(
    () => [...new Set(Object.values(decisions))],
    [decisions],
  );

  /** 确认导入。 */
  const handleConfirm = async (): Promise<void> => {
    if (!planId || !result) return;
    setBusy(true);
    setError(null);
    try {
      // 带上用户选中的动作重新解析一次（默认不自动应用修复，保证往返无损）。
      const final = parseImport(text, { applyFixes: selectedActions });
      const parsedTrip = final.payload?.trip;
      if (!parsedTrip) throw new Error('解析结果不含行程数据，无法导入');

      /*
       * 【导入不覆盖计划基础资料】
       * 名称 / 出发地 / 目的地 / 人数 / 日期以计划为准，文件里只取「行程内容」。
       */
      const plan = await getPlan(planId);
      if (!plan) throw new Error('计划不存在');
      const merged = mergeImportedTrip(plan, parsedTrip);
      const trip = merged.trip;

      await saveItineraryVersion({
        planId,
        trip,
        ...(final.payload?.phases ? { phases: final.payload.phases } : {}),
        source: 'import',
        importLevel: final.level === 'L3' ? 'L2' : final.level,
        note: `导入判定 ${final.level}；${selectedActions.length > 0 ? `应用 ${selectedActions.length} 项修复` : '未应用修复'}；已保留计划基础资料。`,
      });
      navigate(`/plans/${planId}/itinerary`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  if (!planId) return <div>缺少计划 id</div>;

  const l2Count = result ? result.issues.filter((issue) => issue.severity === 'blocking').length : 0;

  return (
    <div style={{ maxWidth: 900, margin: '0 auto' }}>
      <h1 style={{ fontSize: 20, marginTop: 0 }}>导入行程</h1>

      <Paper variant="outlined" sx={{ p: 2 }}>
        <div style={{ display: 'flex', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
          <span className="ta-muted ta-small" style={{ alignSelf: 'center' }}>
            通道：
          </span>
          <Button
            size="small"
            variant={mode === 'paste-html' ? 'contained' : 'outlined'}
            onClick={() => setMode('paste-html')}
          >
            粘贴 HTML
          </Button>
          <Button
            size="small"
            variant={mode === 'file' ? 'contained' : 'outlined'}
            onClick={() => fileRef.current?.click()}
          >
            上传文件
          </Button>
          <Button
            size="small"
            variant={mode === 'paste-json' ? 'contained' : 'outlined'}
            onClick={() => setMode('paste-json')}
          >
            粘贴 JSON
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept=".html,.htm,.json,.txt"
            style={{ display: 'none' }}
            onChange={(event) => void handleFile(event.target.files?.[0])}
            data-testid="import-file"
          />
          {fileName ? <span className="ta-muted ta-small">{fileName}</span> : null}
        </div>

        <TextField
          label={
            mode === 'paste-json'
              ? '粘贴 AI 产出的 JSON（通道 P3）'
              : '粘贴 AI 产出的 HTML 源码（通道 P1 / P2）'
          }
          value={text}
          onChange={(event) => setText(event.target.value)}
          multiline
          minRows={10}
          fullWidth
          placeholder="<!--TRIP-DATA:BEGIN … --> … <!--TRIP-DATA:END-->"
          inputProps={{
            style: { fontFamily: 'monospace', fontSize: 12 },
            'data-testid': 'import-textarea',
          }}
        />

        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <Button
            variant="contained"
            onClick={handleParse}
            disabled={!text.trim()}
            data-testid="import-parse"
          >
            解析
          </Button>
          {mode === 'paste-html' ? (
            <Button
              variant="outlined"
              onClick={() => {
                setText('');
                setResult(null);
                setFileName('');
              }}
            >
              清空
            </Button>
          ) : null}
        </div>

        {error ? (
          <div className="ta-notice ta-notice--danger" style={{ marginTop: 12 }} data-testid="import-error">
            {error}
          </div>
        ) : null}
      </Paper>

      {result ? (
        <Paper variant="outlined" sx={{ p: 2, marginTop: 14 }} data-testid="import-result">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <b>解析结果：</b>
            <span
              style={{
                fontWeight: 700,
                color:
                  result.level === 'L0'
                    ? 'var(--accent)'
                    : result.level === 'L1'
                      ? 'var(--city)'
                      : 'var(--warn-ink)',
              }}
              data-testid="import-level"
            >
              {result.level} {levelLabel(result.level)}
            </span>
            <span className="ta-muted ta-small">
              通道 {result.channel} · 指纹{result.skeletonMismatch ? '不匹配（已走 P2 降级）' : '匹配'}
            </span>
          </div>

          <div className="ta-small" style={{ marginTop: 6 }} data-testid="import-summary">
            {result.summary.days} 天 · {result.summary.places} 个地点 · {result.summary.segments} 段交通 ·{' '}
            {result.summary.budget_items} 条预算 · {result.summary.phases} 个阶段 ·{' '}
            {result.summary.meals} 条餐食 · {result.summary.ratings} 条口碑
          </div>

          {/* L1：只给一行汇总，不逐条罗列（红线：不刷屏） */}
          {result.level === 'L1' ? (
            <div
              className="ta-notice ta-notice--warn"
              style={{ marginTop: 12 }}
              data-testid="import-l1-notice"
            >
              {result.degradation?.placeholderCount ?? 0} 处内容缺失，已用占位填充（不逐条罗列）。
            </div>
          ) : null}

          {/* L3：拒绝 + 3 条下一步 */}
          {result.level === 'L3' && result.rejection ? (
            <div
              className="ta-notice ta-notice--danger"
              style={{ marginTop: 12, flexDirection: 'column', gap: 6 }}
              data-testid="import-l3-notice"
            >
              <b>拒绝导入：{result.rejection.reason}</b>
              <ol style={{ margin: 0, paddingLeft: 18 }}>
                {result.rejection.nextSteps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </div>
          ) : null}

          {/* P2：沙箱只读预览 */}
          {result.preview ? (
            <SandboxPreview html={result.preview.html} warnings={result.preview.warnings} />
          ) : null}

          {/* L2：预检面板（只显示 L2 级问题） */}
          <ImportPrecheckPanel
            issues={result.issues}
            decisions={decisions}
            onDecide={handleDecide}
            onCancel={() => navigate(`/plans/${planId}/itinerary`)}
            onConfirm={() => void handleConfirm()}
            busy={busy}
          />

          {l2Count === 0 && result.level !== 'L3' ? (
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}>
              <Button
                variant="contained"
                onClick={() => void handleConfirm()}
                disabled={busy || !permissions.can('C03')}
                data-testid="import-confirm"
              >
                导入为新版本
              </Button>
            </div>
          ) : null}
        </Paper>
      ) : null}
    </div>
  );
}

/** 级别文案。 */
function levelLabel(level: string): string {
  switch (level) {
    case 'L0':
      return '完美';
    case 'L1':
      return '可接受降级';
    case 'L2':
      return '需确认';
    default:
      return '拒绝';
  }
}

export default ImportPage;
