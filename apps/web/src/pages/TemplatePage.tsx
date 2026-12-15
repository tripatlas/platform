/**
 * 生成行程页：平台内 AI 生成 + 模板交给外部 AI。
 * ---------------------------------------------------------------
 * 平台内方式（默认）由服务端异步任务产出待审草稿；外部模板方式保留三件套：
 * ① 提示词 —— 由本文件组织；
 * ② HTML 模板 —— 由共享包的 `exportContractPackage()` 生成（**同一份渲染器**）；
 * ③ 契约附录 —— 由共享包的 `buildContractAnnotations()` / `buildTokenTable()` 生成。
 *
 * ⛔ 不在这里另写一套模板 —— 模板与 App 内渲染、导出 HTML **同源**。
 */

import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import Button from '@mui/material/Button';
import Checkbox from '@mui/material/Checkbox';
import FormControlLabel from '@mui/material/FormControlLabel';
import MenuItem from '@mui/material/MenuItem';
import Paper from '@mui/material/Paper';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import TextField from '@mui/material/TextField';
import { buildContractAnnotations, buildTokenTable, exportContractPackage } from '@tripatlas/shared/export';
import { useAsyncData } from '../hooks/useAsyncData';
import { getPlan, listPlans } from '../data/repository';
import { buildEmptyTrip } from '../lib/emptyTrip';
import {
  AI_PLATFORM_LABELS,
  AI_PLATFORM_STEPS,
  buildPrompt,
  COMMON_MISTAKES,
  type AiPlatform,
} from '../lib/promptTemplate';
import { copyText, downloadText } from '../lib/clipboard';
import { PlatformAiGeneratePanel } from '../components/PlatformAiGeneratePanel';
import type { Plan, PlanSummary } from '../data/types';

/** 生成方式。 */
type GenerateMode = 'platform' | 'template';

/** 生成行程页：平台内 AI 生成 + 模板交给外部 AI。 */
export function TemplatePage(): JSX.Element {
  const [searchParams] = useSearchParams();
  const [mode, setMode] = useState<GenerateMode>(
    searchParams.get('mode') === 'template' ? 'template' : 'platform',
  );
  const initialPlanId = searchParams.get('plan') ?? '';
  const {
    data: plans,
    loading: plansLoading,
    error: plansError,
    reload: reloadPlans,
  } = useAsyncData<PlanSummary[]>(() => listPlans(), []);
  const [planId, setPlanId] = useState('');
  const [extra, setExtra] = useState('');
  const [platform, setPlatform] = useState<AiPlatform>('claude');
  /** 精简模板：给 AI 省上下文（数据一字不少，只去掉缩进 / 地图坐标 / 附录）。 */
  const [compact, setCompact] = useState(true);
  const [copied, setCopied] = useState<string | null>(null);

  const summary = useMemo(
    () => (plans ?? []).find((item) => item.id === planId) ?? (plans ?? [])[0] ?? null,
    [plans, planId],
  );
  const selectedPlanId = summary?.id ?? '';

  /** 计划详情（含偏好 / 备注等提示词需要的完整信息）。 */
  const { data: detail } = useAsyncData<Plan | undefined>(
    () => (selectedPlanId ? getPlan(selectedPlanId) : Promise.resolve(undefined)),
    [selectedPlanId],
  );

  /** 提示词。 */
  const prompt = useMemo(() => {
    if (!detail && !summary) return '';
    const base = detail ?? summary;
    if (!base) return '';
    return buildPrompt(
      {
        title: base.title,
        origin: base.origin,
        destinations: base.destinations,
        date_from: base.date_from,
        date_to: base.date_to,
        travelers: base.travelers,
        budget_min: base.budget_min,
        budget_max: base.budget_max,
        preferences: detail?.preferences ?? [],
        member_roles: detail?.member_roles ?? [],
        accommodation_standard: detail?.accommodation_standard ?? '',
        notes: detail?.notes ?? '',
      },
      extra,
    );
  }, [detail, summary, extra]);

  /** 空白模板 HTML（共享包产出）。 */
  const templateHtml = useMemo(() => {
    const empty = buildEmptyTrip(summary?.title ? `${summary.title}（模板）` : '行程模板');
    return exportContractPackage(empty, {
      generatedAt: new Date().toISOString(),
      ...(compact ? { compact: true } : {}),
    });
  }, [summary, compact]);

  /** 完整版体积（用于展示「省了多少」）。 */
  const fullTemplateSize = useMemo(() => {
    const empty = buildEmptyTrip(summary?.title ? `${summary.title}（模板）` : '行程模板');
    return exportContractPackage(empty, { generatedAt: new Date().toISOString() }).length;
  }, [summary]);

  /** 契约附录。 */
  const appendix = useMemo(() => {
    const empty = buildEmptyTrip(summary?.title ? `${summary.title}（模板）` : '行程模板');
    return `${buildContractAnnotations(empty)}\n${buildTokenTable()}`;
  }, [summary]);

  /** 复制。 */
  const handleCopy = async (text: string, key: string): Promise<void> => {
    const ok = await copyText(text);
    setCopied(ok ? key : null);
  };

  /** 复制全部（三件套）。 */
  const handleCopyAll = async (): Promise<void> => {
    await handleCopy(`${prompt}\n\n===== HTML 模板 =====\n\n${templateHtml}\n\n===== 契约附录 =====\n\n${appendix}`, 'all');
  };

  return (
    <div style={{ maxWidth: 1180, margin: '0 auto' }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          marginBottom: 16,
          flexWrap: 'wrap',
        }}
      >
        <h1 style={{ margin: 0, fontSize: 20 }}>生成行程</h1>
        <div style={{ flex: 1 }} />
        {mode === 'template' ? (
          <Button variant="outlined" onClick={() => void handleCopyAll()} data-testid="copy-all">
            复制全部
          </Button>
        ) : null}
      </div>

      <Tabs
        value={mode}
        onChange={(_event, next: GenerateMode) => setMode(next)}
        sx={{ mb: 2 }}
        data-testid="generate-mode-tabs"
      >
        <Tab label="平台内生成" value="platform" data-testid="generate-mode-platform" />
        <Tab label="模板交给外部 AI" value="template" data-testid="generate-mode-template" />
      </Tabs>

      {mode === 'platform' ? (
        plansError ? (
          <div className="ta-notice ta-notice--danger" data-testid="generate-plans-error">
            读取计划失败：{plansError.message}
            <Button size="small" sx={{ ml: 1 }} onClick={() => reloadPlans()}>
              重试
            </Button>
          </div>
        ) : plansLoading && !plans ? (
          <div className="ta-skeleton" style={{ height: 160 }} />
        ) : (
          <PlatformAiGeneratePanel plans={plans ?? []} initialPlanId={initialPlanId} />
        )
      ) : (
        <>
      <div className="ta-filterbar" style={{ marginBottom: 14 }}>
        <TextField
          select
          size="small"
          label="选择计划"
          value={summary?.id ?? ''}
          onChange={(event) => setPlanId(event.target.value)}
          sx={{ width: { xs: '100%', sm: 260 } }}
          SelectProps={{ inputProps: { 'data-testid': 'template-plan-select' } }}
        >
          {(plans ?? []).map((item) => (
            <MenuItem key={item.id} value={item.id}>
              {item.title}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          size="small"
          label="用户附加要求"
          value={extra}
          onChange={(event) => setExtra(event.target.value)}
          sx={{ flex: 1, minWidth: { xs: 0, sm: 240 } }}
        />
      </div>

      <div className="ta-grid-auto">
        {/* ① 提示词 */}
        <Paper variant="outlined" sx={{ p: 2 }}>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>① 提示词</div>
          <pre
            style={{
              margin: 0,
              maxHeight: 420,
              overflow: 'auto',
              whiteSpace: 'pre-wrap',
              fontSize: 11.5,
              lineHeight: 1.6,
              background: 'var(--bg)',
              padding: 10,
              borderRadius: 'var(--radius-sm)',
            }}
            data-testid="prompt-text"
          >
            {prompt || '请先选择一个计划（或新建一个计划）。'}
          </pre>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              marginTop: 10,
            }}
          >
            <Button
              size="small"
              variant="outlined"
              onClick={() => void handleCopy(prompt, 'prompt')}
              data-testid="copy-prompt"
            >
              复制提示词
            </Button>
            <span className="ta-muted ta-small">{prompt.length.toLocaleString()} 字</span>
            {copied === 'prompt' ? <span className="ta-small">已复制 ✓</span> : null}
          </div>
        </Paper>

        {/* ② HTML 模板 */}
        <Paper variant="outlined" sx={{ p: 2 }}>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>② HTML 模板</div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, lineHeight: 1.9 }}>
            <li>单文件 .html（{(templateHtml.length / 1024).toFixed(1)} KB）</li>
            <li>内联 CSS + JS，空数据区</li>
            <li>骨架指纹随文件声明，导入时三重比对</li>
          </ul>
          <FormControlLabel
            sx={{ mt: 1, alignItems: 'flex-start' }}
            control={
              <Checkbox
                size="small"
                checked={compact}
                onChange={(event) => setCompact(event.target.checked)}
                data-testid="template-compact"
              />
            }
            label={
              <span style={{ fontSize: 12.5, lineHeight: 1.6 }}>
                精简模板（给 AI 省上下文）
                <br />
                <span className="ta-muted ta-small">
                  数据一字不少，只去掉缩进、地图坐标与附录
                  {compact && fullTemplateSize > templateHtml.length
                    ? ` · 省 ${Math.round((1 - templateHtml.length / fullTemplateSize) * 100)}%`
                    : ''}
                </span>
              </span>
            }
          />
          <Button
            size="small"
            variant="contained"
            style={{ marginTop: 12 }}
            onClick={() =>
              downloadText(
                `${summary?.title ?? '行程'}-模板.html`,
                templateHtml,
                'text/html;charset=utf-8',
              )
            }
            data-testid="download-template"
          >
            下载 .html
          </Button>
        </Paper>

        {/* ③ 契约附录 */}
        <Paper variant="outlined" sx={{ p: 2 }}>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>③ 契约附录</div>
          <div style={{ fontSize: 12.5, lineHeight: 1.9 }}>
            <b>常见错误</b>
            <ul style={{ margin: '4px 0 10px', paddingLeft: 18 }}>
              {COMMON_MISTAKES.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
          <Button
            size="small"
            variant="outlined"
            onClick={() => void handleCopy(appendix, 'appendix')}
            data-testid="copy-appendix"
          >
            复制契约附录
          </Button>
        </Paper>
      </div>

      <Paper variant="outlined" sx={{ p: 2, marginTop: 14 }}>
        <div style={{ fontWeight: 700, marginBottom: 8 }}>目标平台</div>
        <Tabs
          value={platform}
          onChange={(_event, next: AiPlatform) => setPlatform(next)}
          sx={{ minHeight: 32, mb: 1 }}
        >
          {(Object.keys(AI_PLATFORM_LABELS) as AiPlatform[]).map((key) => (
            <Tab key={key} label={AI_PLATFORM_LABELS[key]} value={key} />
          ))}
        </Tabs>
        <ol style={{ margin: 0, paddingLeft: 20, fontSize: 13, lineHeight: 2 }}>
          {AI_PLATFORM_STEPS[platform].map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      </Paper>
        </>
      )}
    </div>
  );
}

export default TemplatePage;
