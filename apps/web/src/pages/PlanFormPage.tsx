/**
 * 计划创建向导（3 步）。
 * ---------------------------------------------------------------
 * Step 1 基础信息 → Step 2 出行偏好 → Step 3 确认。
 * 日期**可空**是硬要求：不填日期时按 N 天处理。
 */

import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Button from '@mui/material/Button';
import Chip from '@mui/material/Chip';
import MenuItem from '@mui/material/MenuItem';
import Paper from '@mui/material/Paper';
import Step from '@mui/material/Step';
import StepLabel from '@mui/material/StepLabel';
import Stepper from '@mui/material/Stepper';
import TextField from '@mui/material/TextField';
import { createPlan } from '../data/repository';
import { useSession } from '../hooks/useSession';
import { daysBetween } from '../lib/date';
import type { PlanForm } from '../data/types';

/** 偏好标签候选。 */
const PREFERENCE_TAGS = ['自然', '美食', '温泉', '摄影', '人文', '亲子', '徒步', '小众'] as const;

/** 角色构成候选。 */
const ROLE_TAGS = ['长辈', '本人', '配偶', '子女', '朋友'] as const;

/** 住宿标准候选。 */
const ACCOMMODATION_STANDARDS = ['经济', '舒适', '高端', '民宿'] as const;

/** 交通偏好候选。 */
const TRANSPORT_TAGS = ['飞机', '包车', '高铁', '自驾', '轮渡'] as const;

/** 节奏候选。 */
const PACE_TAGS = ['紧凑', '均衡', '悠闲'] as const;

/** 向导状态。 */
interface WizardState {
  title: string;
  origin: string;
  destinations: string[];
  date_from: string;
  date_to: string;
  travelers: number;
  member_roles: string[];
  budget_min: string;
  budget_max: string;
  preferences: string[];
  accommodation_standard: string;
  room_count: string;
  transport_preferences: string[];
  must_visit: string;
  avoid: string;
  special_needs: string;
  pace: string;
}

/** 初始状态。 */
const INITIAL: WizardState = {
  title: '',
  origin: '',
  destinations: [],
  date_from: '',
  date_to: '',
  travelers: 2,
  member_roles: [],
  budget_min: '',
  budget_max: '',
  preferences: [],
  accommodation_standard: '舒适',
  room_count: '1',
  transport_preferences: [],
  must_visit: '',
  avoid: '',
  special_needs: '',
  pace: '均衡',
};

/** 计划创建向导。 */
export function PlanFormPage(): JSX.Element {
  const navigate = useNavigate();
  const { session } = useSession();
  const [step, setStep] = useState(0);
  const [state, setState] = useState<WizardState>(INITIAL);
  const [destinationInput, setDestinationInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** 更新字段。 */
  const patch = (next: Partial<WizardState>): void => {
    setState((prev) => ({ ...prev, ...next }));
  };

  /** 切换标签。 */
  const toggle = (
    key: 'preferences' | 'member_roles' | 'transport_preferences',
    value: string,
  ): void => {
    setState((prev) => {
      const list = prev[key];
      return {
        ...prev,
        [key]: list.includes(value) ? list.filter((item) => item !== value) : [...list, value],
      };
    });
  };

  /** 添加目的地。 */
  const addDestination = (): void => {
    const value = destinationInput.trim();
    if (!value) return;
    if (!state.destinations.includes(value)) {
      patch({ destinations: [...state.destinations, value] });
    }
    setDestinationInput('');
  };

  const days = useMemo(
    () =>
      state.date_from && state.date_to ? daysBetween(state.date_from, state.date_to) : null,
    [state.date_from, state.date_to],
  );

  /** 下一步校验。 */
  const validateStep = (index: number): string | null => {
    if (index === 0) {
      if (!state.title.trim()) return '请填写计划名称';
      if (state.travelers <= 0) return '出行人数必须 ≥ 1';
      if (state.date_from && state.date_to) {
        if (state.date_to < state.date_from) return '返回日期不能早于出发日期';
      }
    }
    return null;
  };

  /** 下一步。 */
  const handleNext = (): void => {
    const message = validateStep(step);
    if (message) {
      setError(message);
      return;
    }
    setError(null);
    setStep((value) => Math.min(2, value + 1));
  };

  /** 提交创建。 */
  const handleSubmit = async (): Promise<void> => {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const notes = [
        state.must_visit.trim() ? `必去点：${state.must_visit.trim()}` : '',
        state.avoid.trim() ? `避雷点：${state.avoid.trim()}` : '',
        state.special_needs.trim() ? `特殊需求：${state.special_needs.trim()}` : '',
        `节奏：${state.pace}`,
      ]
        .filter(Boolean)
        .join('\n');

      const form: PlanForm = {
        title: state.title.trim(),
        origin: state.origin.trim(),
        destinations: state.destinations,
        ...(state.date_from ? { date_from: state.date_from } : {}),
        ...(state.date_to ? { date_to: state.date_to } : {}),
        travelers: state.travelers,
        ...(state.budget_min ? { budget_min: Number(state.budget_min) } : {}),
        ...(state.budget_max ? { budget_max: Number(state.budget_max) } : {}),
        preferences: [...state.preferences, ...state.transport_preferences],
        accommodation_standard: `${state.accommodation_standard}（${state.room_count || '1'} 间）`,
        member_roles: state.member_roles,
        notes,
      };
      const plan = await createPlan(form, session.user.id);
      navigate(`/plans/${plan.id}/itinerary`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ maxWidth: 760, margin: '0 auto' }}>
      <h1 style={{ fontSize: 20, marginTop: 0 }}>新建旅行计划</h1>

      <Stepper activeStep={step} sx={{ mb: 3 }}>
        {['基础信息', '出行偏好', '确认'].map((label) => (
          <Step key={label}>
            <StepLabel>{label}</StepLabel>
          </Step>
        ))}
      </Stepper>

      <Paper variant="outlined" sx={{ p: 3 }}>
        {step === 0 ? (
          <div style={{ display: 'grid', gap: 14 }}>
            <TextField
              label="计划名称"
              value={state.title}
              onChange={(event) => patch({ title: event.target.value })}
              required
              fullWidth
              inputProps={{ 'data-testid': 'wizard-title' }}
            />
            <TextField
              label="出发地"
              value={state.origin}
              onChange={(event) => patch({ origin: event.target.value })}
              fullWidth
              inputProps={{ 'data-testid': 'wizard-origin' }}
            />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
              <TextField
                label="出发日期"
                type="date"
                value={state.date_from}
                onChange={(event) => patch({ date_from: event.target.value })}
                InputLabelProps={{ shrink: true }}
                helperText="可留空（按 N 天处理）"
                inputProps={{ 'data-testid': 'wizard-date-from' }}
              />
              <TextField
                label="返回日期"
                type="date"
                value={state.date_to}
                onChange={(event) => patch({ date_to: event.target.value })}
                InputLabelProps={{ shrink: true }}
              />
            </div>
            <TextField
              label="出行人数"
              type="number"
              value={state.travelers}
              onChange={(event) => patch({ travelers: Number(event.target.value) || 1 })}
              inputProps={{ min: 1 }}
              helperText={days ? `共 ${days} 天` : undefined}
              sx={{ width: 200 }}
            />
            <div>
              <div className="ta-muted ta-small" style={{ marginBottom: 6 }}>
                角色构成
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {ROLE_TAGS.map((tag) => (
                  <Chip
                    key={tag}
                    label={tag}
                    clickable
                    color={state.member_roles.includes(tag) ? 'primary' : 'default'}
                    variant={state.member_roles.includes(tag) ? 'filled' : 'outlined'}
                    onClick={() => toggle('member_roles', tag)}
                  />
                ))}
              </div>
            </div>
            <div>
              <div className="ta-muted ta-small" style={{ marginBottom: 6 }}>
                目的地
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
                {state.destinations.map((item) => (
                  <Chip
                    key={item}
                    label={item}
                    onDelete={() =>
                      patch({ destinations: state.destinations.filter((d) => d !== item) })
                    }
                  />
                ))}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <TextField
                  size="small"
                  value={destinationInput}
                  onChange={(event) => setDestinationInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      addDestination();
                    }
                  }}
                  placeholder="输入目的地后回车"
                />
                <Button variant="outlined" onClick={addDestination}>
                  ＋ 添加
                </Button>
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
              <TextField
                label="预算下限（元）"
                type="number"
                value={state.budget_min}
                onChange={(event) => patch({ budget_min: event.target.value })}
                inputProps={{ min: 0 }}
              />
              <TextField
                label="预算上限（元）"
                type="number"
                value={state.budget_max}
                onChange={(event) => patch({ budget_max: event.target.value })}
                inputProps={{ min: 0 }}
              />
            </div>
          </div>
        ) : null}

        {step === 1 ? (
          <div style={{ display: 'grid', gap: 14 }}>
            <div>
              <div className="ta-muted ta-small" style={{ marginBottom: 6 }}>
                偏好标签
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {PREFERENCE_TAGS.map((tag) => (
                  <Chip
                    key={tag}
                    label={tag}
                    clickable
                    color={state.preferences.includes(tag) ? 'primary' : 'default'}
                    variant={state.preferences.includes(tag) ? 'filled' : 'outlined'}
                    onClick={() => toggle('preferences', tag)}
                  />
                ))}
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 14 }}>
              <TextField
                label="住宿标准"
                select
                value={state.accommodation_standard}
                onChange={(event) => patch({ accommodation_standard: event.target.value })}
              >
                {ACCOMMODATION_STANDARDS.map((item) => (
                  <MenuItem key={item} value={item}>
                    {item}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                label="房间数"
                type="number"
                value={state.room_count}
                onChange={(event) => patch({ room_count: event.target.value })}
                inputProps={{ min: 1 }}
              />
            </div>
            <div>
              <div className="ta-muted ta-small" style={{ marginBottom: 6 }}>
                交通偏好
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {TRANSPORT_TAGS.map((tag) => (
                  <Chip
                    key={tag}
                    label={tag}
                    clickable
                    color={state.transport_preferences.includes(tag) ? 'primary' : 'default'}
                    variant={state.transport_preferences.includes(tag) ? 'filled' : 'outlined'}
                    onClick={() => toggle('transport_preferences', tag)}
                  />
                ))}
              </div>
            </div>
            <TextField
              label="必去点"
              value={state.must_visit}
              onChange={(event) => patch({ must_visit: event.target.value })}
              multiline
              minRows={2}
              fullWidth
            />
            <TextField
              label="避雷点"
              value={state.avoid}
              onChange={(event) => patch({ avoid: event.target.value })}
              multiline
              minRows={2}
              fullWidth
            />
            <TextField
              label="特殊需求"
              value={state.special_needs}
              onChange={(event) => patch({ special_needs: event.target.value })}
              multiline
              minRows={2}
              fullWidth
            />
            <TextField
              label="节奏"
              select
              value={state.pace}
              onChange={(event) => patch({ pace: event.target.value })}
              sx={{ width: 200 }}
            >
              {PACE_TAGS.map((item) => (
                <MenuItem key={item} value={item}>
                  {item}
                </MenuItem>
              ))}
            </TextField>
          </div>
        ) : null}

        {step === 2 ? (
          <div>
            <div style={{ display: 'grid', gap: 8, fontSize: 13.5 }}>
              <ConfirmRow label="名称" value={state.title} />
              <ConfirmRow label="目的地" value={state.destinations.join(' · ') || '（待定）'} />
              <ConfirmRow
                label="出发"
                value={state.date_from || '（待定）'}
                extra={state.date_to ? `　返回 ${state.date_to}` : undefined}
              />
              <ConfirmRow
                label="人数"
                value={`${state.travelers} 人${
                  state.member_roles.length ? `（${state.member_roles.join(' + ')}）` : ''
                }`}
              />
              <ConfirmRow
                label="预算"
                value={
                  state.budget_min || state.budget_max
                    ? `¥${state.budget_min || 0} – ¥${state.budget_max || 0}`
                    : '（待定）'
                }
              />
              <ConfirmRow label="偏好" value={state.preferences.join('、') || '（无）'} />
              <ConfirmRow
                label="住宿"
                value={`${state.accommodation_standard}（${state.room_count || '1'} 间）`}
              />
              <ConfirmRow label="交通偏好" value={state.transport_preferences.join('、') || '（无）'} />
              <ConfirmRow label="节奏" value={state.pace} />
            </div>
            <div className="ta-notice ta-notice--info" style={{ marginTop: 16 }}>
              创建后即可在「行程」页导入 AI 生成的 HTML，或到「模板生成」页复制提示词与空白模板。
            </div>
          </div>
        ) : null}

        {error ? (
          <div className="ta-notice ta-notice--danger" style={{ marginTop: 14 }} data-testid="wizard-error">
            {error}
          </div>
        ) : null}

        <div style={{ display: 'flex', gap: 8, marginTop: 20 }}>
          {step > 0 ? (
            <Button variant="outlined" onClick={() => setStep((value) => value - 1)}>
              上一步
            </Button>
          ) : null}
          {step < 2 ? (
            <Button variant="contained" onClick={handleNext} data-testid="wizard-next">
              下一步
            </Button>
          ) : (
            <Button
              variant="contained"
              onClick={() => void handleSubmit()}
              disabled={busy}
              data-testid="wizard-submit"
            >
              创建计划
            </Button>
          )}
        </div>
      </Paper>
    </div>
  );
}

/** 确认页的一行。 */
function ConfirmRow({
  label,
  value,
  extra,
}: {
  label: string;
  value: string;
  extra?: string;
}): JSX.Element {
  return (
    <div style={{ display: 'flex', gap: 10 }}>
      <span className="ta-muted" style={{ width: 76, flex: 'none' }}>
        {label}
      </span>
      <span>
        ✓ {value}
        {extra}
      </span>
    </div>
  );
}

export default PlanFormPage;
