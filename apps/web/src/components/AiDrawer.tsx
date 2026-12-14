/**
 * 「和 AI 改」抽屉（M6b · R5 / R7）。
 * ---------------------------------------------------------------
 * 行程页常驻抽屉，两个选择（改哪儿 / 想干什么），其余自动：
 * 1. 点「生成材料」 → 立刻下载单文件 HTML + 自动复制开场白 + 展示「这次会带走什么」；
 * 2. 「只读链接」 → 拉 `GET /plan/:id/ai.txt` 做成 `.txt` 下载，保证任何通道不可用时也有材料。
 *
 * 【界面红线】不出现 `MCP` / `连接器` / `Action` / 分级代号等实现名词；
 * 只说「用你常用的 AI」。通道分级里 `l1 === true` 时多给一行「直接连」，否则只给文件方案。
 *
 * 【不跳页】全程抽屉内完成，不触发路由跳转。
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import Drawer from '@mui/material/Drawer';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Typography from '@mui/material/Typography';
import Divider from '@mui/material/Divider';
import Select from '@mui/material/Select';
import Checkbox from '@mui/material/Checkbox';
import FormControlLabel from '@mui/material/FormControlLabel';

import type { TripData } from '@tripatlas/shared/types';

import { getAiChannels, getAiTxt, type AiChannels } from '../api/ai';
import { copyText, downloadText } from '../lib/clipboard';
import {
  buildTaskPackage,
  SCENARIO_LABELS,
  type ScenarioId,
  type TaskPackage,
  type TaskScope,
} from '../lib/taskPackage';
import type { Permissions } from '../hooks/usePermissions';

/** 抽屉属性。 */
export interface AiDrawerProps {
  /** 是否打开。 */
  open: boolean;
  /** 关闭回调。 */
  onClose: () => void;
  /** 当前查看版本的行程数据（真源）。 */
  trip: TripData;
  /** 计划 id。 */
  planId: string;
  /** 权限（取材需 C01）。 */
  permissions: Permissions;
}

/** 范围选项（单选）。 */
const SCOPE_OPTIONS: ReadonlyArray<{ value: TaskScope; label: string }> = [
  { value: 'all', label: '整份' },
  { value: 'day', label: '某一天' },
  { value: 'transport', label: '交通' },
  { value: 'stay', label: '住宿' },
  { value: 'budget', label: '预算' },
  { value: 'style', label: '只要样式' },
];

/** 场景卡顺序。 */
const SCENARIO_ORDER: readonly ScenarioId[] = ['plan', 'tired', 'rain', 'budget', 'restyle', 'recolor'];

/** 选中态样式（明显）。 */
function selectedBoxSx(selected: boolean): Record<string, unknown> {
  return {
    cursor: 'pointer',
    userSelect: 'none',
    px: 1.5,
    py: 1,
    borderRadius: 1,
    border: '1px solid',
    borderColor: selected ? 'primary.main' : 'rgba(0,0,0,0.16)',
    background: selected ? 'rgba(25,118,210,0.10)' : 'transparent',
    color: selected ? 'primary.main' : 'text.primary',
    fontWeight: selected ? 600 : 400,
    fontSize: 13,
    transition: 'all .12s',
  };
}

/** 「和 AI 改」抽屉。 */
export function AiDrawer({ open, onClose, trip, planId, permissions }: AiDrawerProps): JSX.Element {
  const [scope, setScope] = useState<TaskScope>('all');
  const [dayNo, setDayNo] = useState<number>(0);
  const [scenario, setScenario] = useState<ScenarioId>('plan');
  const [includeBudget, setIncludeBudget] = useState(true);
  const [includeMembers, setIncludeMembers] = useState(false);
  const [channels, setChannels] = useState<AiChannels | null>(null);
  const [result, setResult] = useState<TaskPackage | null>(null);
  const [toast, setToast] = useState('');
  const [busy, setBusy] = useState(false);

  /** 天数选项（按天去重、升序）。 */
  const dayOptions = useMemo<number[]>(() => {
    const seen = new Set<number>();
    const list: number[] = [];
    for (const day of trip.days) {
      if (!seen.has(day.day_no)) {
        seen.add(day.day_no);
        list.push(day.day_no);
      }
    }
    return list.sort((a, b) => a - b);
  }, [trip.days]);

  /** 当前生效的天（保证 `dayNo` 始终落在合法集合内）。 */
  const effectiveDayNo = useMemo<number>(() => {
    if (dayOptions.includes(dayNo)) return dayNo;
    return dayOptions[0] ?? 1;
  }, [dayNo, dayOptions]);

  // 打开时读取通道分级（`l1` 决定是否多给「直接连」一行）。
  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    void getAiChannels(planId).then((value) => {
      if (alive) setChannels(value);
    });
    return () => {
      alive = false;
    };
  }, [open, planId]);

  /** 生成材料：下载 HTML + 复制开场白 + 展示最终清单。 */
  const handleGenerate = useCallback(async (): Promise<void> => {
    const pkg = buildTaskPackage({
      trip,
      scope,
      dayNo: effectiveDayNo,
      scenario,
      includeBudget,
      includeMembers,
    });
    downloadText(pkg.fileName, pkg.html, 'text/html;charset=utf-8');
    const copied = await copyText(pkg.opening);
    setResult(pkg);
    setToast(copied ? '开场白已复制' : '文件已下载，开场白请手动复制');
  }, [trip, scope, effectiveDayNo, scenario, includeBudget, includeMembers]);

  /** 只读链接：拉纯文本，做成 .txt 下载（L4 兜底）。 */
  const handleReadonly = useCallback(async (): Promise<void> => {
    setBusy(true);
    try {
      const text = await getAiTxt(planId);
      const base = (trip.title ?? '').trim() || '我的行程';
      downloadText(`${base}-只读.txt`, text, 'text/plain;charset=utf-8');
      setToast('只读文件已下载');
    } catch {
      setToast('暂时拿不到只读材料，请先用「生成材料」');
    } finally {
      setBusy(false);
    }
  }, [planId, trip.title]);

  const directLineVisible = channels?.l1 === true;
  const canPick = permissions.can('C01');

  return (
    <Drawer anchor="right" open={open} onClose={onClose} data-testid="ai-drawer">
      <Box sx={{ width: 380, maxWidth: '92vw', p: 2, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        <Box>
          <Typography variant="h6" sx={{ fontSize: 17, fontWeight: 700 }}>
            和 AI 改
          </Typography>
          {directLineVisible ? (
            <Typography
              data-testid="ai-direct-line"
              sx={{ mt: 0.5, fontSize: 12.5, color: 'success.dark' }}
            >
              直接连：用你常用的 AI 一句话就能改
            </Typography>
          ) : null}
        </Box>

        <Divider />

        {/* 改哪儿 */}
        <Box>
          <Typography sx={{ fontSize: 13, fontWeight: 600, mb: 0.75 }}>改哪儿</Typography>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
            {SCOPE_OPTIONS.map((option) => (
              <Box
                key={option.value}
                role="button"
                data-testid={`ai-scope-${option.value}`}
                aria-pressed={scope === option.value}
                onClick={() => setScope(option.value)}
                sx={selectedBoxSx(scope === option.value)}
              >
                {option.label}
              </Box>
            ))}
          </Box>
          {scope === 'day' ? (
            <Box sx={{ mt: 1 }}>
              <Select
                native
                size="small"
                value={effectiveDayNo}
                inputProps={{ 'data-testid': 'ai-day-select' }}
                onChange={(event) => setDayNo(Number(event.target.value))}
                sx={{ minWidth: 120, fontSize: 13 }}
              >
                {dayOptions.map((value) => (
                  <option key={value} value={value}>
                    {`D${value}`}
                  </option>
                ))}
              </Select>
            </Box>
          ) : null}
        </Box>

        {/* 想干什么（场景卡） */}
        <Box>
          <Typography sx={{ fontSize: 13, fontWeight: 600, mb: 0.75 }}>想干什么</Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
            {SCENARIO_ORDER.map((id) => (
              <Box
                key={id}
                role="button"
                data-testid={`ai-scenario-${id}`}
                aria-pressed={scenario === id}
                onClick={() => setScenario(id)}
                sx={selectedBoxSx(scenario === id)}
              >
                {SCENARIO_LABELS[id]}
              </Box>
            ))}
          </Box>
        </Box>

        {/* 带走清单 */}
        <Box>
          <Typography sx={{ fontSize: 13, fontWeight: 600, mb: 0.25 }}>带走清单</Typography>
          <FormControlLabel
            control={<Checkbox size="small" checked disabled data-testid="ai-check-itinerary" />}
            label={<span style={{ fontSize: 13 }}>行程内容（固定带走）</span>}
          />
          <FormControlLabel
            control={
              <Checkbox
                size="small"
                checked={includeBudget}
                data-testid="ai-check-budget"
                onChange={(event) => setIncludeBudget(event.target.checked)}
              />
            }
            label={<span style={{ fontSize: 13 }}>预算估算</span>}
          />
          <FormControlLabel
            control={<Checkbox size="small" checked disabled data-testid="ai-check-coords" />}
            label={<span style={{ fontSize: 13 }}>地点坐标</span>}
          />
          <FormControlLabel
            control={<Checkbox size="small" checked disabled data-testid="ai-check-style" />}
            label={<span style={{ fontSize: 13 }}>样式</span>}
          />
          <FormControlLabel
            control={
              <Checkbox
                size="small"
                checked={includeMembers}
                data-testid="ai-check-members"
                onChange={(event) => setIncludeMembers(event.target.checked)}
              />
            }
            label={<span style={{ fontSize: 13 }}>成员姓名（默认不带）</span>}
          />
        </Box>

        <Divider />

        <Box sx={{ display: 'flex', gap: 1 }}>
          <Button
            variant="contained"
            fullWidth
            data-testid="ai-generate"
            disabled={!canPick || busy}
            onClick={() => {
              void handleGenerate();
            }}
          >
            生成材料
          </Button>
          <Button
            variant="outlined"
            data-testid="ai-readonly"
            disabled={!canPick || busy}
            onClick={() => {
              void handleReadonly();
            }}
          >
            只读链接
          </Button>
        </Box>

        {/* 最终清单 */}
        {result ? (
          <Box data-testid="ai-final-checklist">
            <Typography sx={{ fontSize: 12.5, fontWeight: 600, mb: 0.5 }}>
              这次会带走什么
            </Typography>
            <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
              {result.checklist.map((item) => (
                <li
                  key={item.key}
                  data-testid={`ai-check-item-${item.key}`}
                  data-included={item.included ? 'true' : 'false'}
                  style={{
                    fontSize: 12.5,
                    color: item.included ? 'inherit' : 'rgba(0,0,0,0.45)',
                  }}
                >
                  {item.included ? '✓ ' : '— '}
                  {item.label}
                </li>
              ))}
            </Box>
          </Box>
        ) : null}

        {toast !== '' ? (
          <Typography role="status" data-testid="ai-toast" sx={{ fontSize: 12.5, color: 'text.secondary' }}>
            {toast}
          </Typography>
        ) : null}
      </Box>
    </Drawer>
  );
}

export default AiDrawer;
