/**
 * 行程执行页（「今日」）—— Web 端。
 * ---------------------------------------------------------------
 * 与「行程 Tab」的区别：
 * - 行程 Tab = **浏览**整份行程（渲染器产出的静态 HTML，可筛选）；
 * - 执行页 = **推进**当前节点（今天走到哪一步、下一步是什么、这一步能做什么）。
 *
 * 【当前节点怎么定】
 * 1. 日期：今天落在行程区间内 → 用今天对应的那一天；否则从第 1 天开始；
 * 2. 时段：按小时映射到 早餐 / 上午 / 午餐 / 下午 / 晚餐 / 晚上；
 * 3. 用户可以手动上下切换（切过之后以用户选择为准，记在本机浏览器）。
 *
 * 【与 App 端一致的能力】交通节点选出行方式 / 景点跳过 / 节点内快捷记账
 * （分类自动判定、付款人默认自己、支付方式默认「未指定」、参与者默认全体）。
 */

import { useEffect, useMemo, useState } from 'react';
import Button from '@mui/material/Button';
import { computeShares, createExpense, listMembers, sharesToRecord } from '../data/repository';
import { newId } from '../lib/format';
import { todayIso } from '../lib/date';
import { buildLiveNodes, inferCurrentNodeKey } from '@tripatlas/shared/live';
import { useAsyncData } from '../hooks/useAsyncData';
import { usePermissions } from '../hooks/usePermissions';
import { Icon } from '../components/Icon';
import type { Expense, ExpenseCategory, TripData } from '@tripatlas/shared/types';

/** 本机状态。 */
interface LiveState {
  current: string | null;
  modes: Record<string, string>;
  skipped: Record<string, boolean>;
  /**
   * 「其他」：预设选项覆盖不到时，用户自己写的实际情况。
   * 预设永远不全（包车师傅换路线、排队太久改吃别的），每个节点都要留自由输入口。
   */
  notes: Record<string, string>;
}

/**
 * 「元」字符串 → 分。
 *
 * 与共享包的 `yuanToCents` 分工不同：那个只接受整数元（引擎口径），
 * 这里要处理用户输入的 `88.5` / `88.50`，因此先解析再交给引擎。
 */
function parseYuan(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const [yuanPart, centPart = ''] = trimmed.split('.');
  const yuanValue = Number(yuanPart);
  const centValue = Number(centPart.padEnd(2, '0'));
  if (!Number.isSafeInteger(yuanValue) || !Number.isSafeInteger(centValue)) return null;
  const total = yuanValue * 100 + centValue;
  return Number.isSafeInteger(total) ? total : null;
}

/** 读取本机状态。 */
function readState(planId: string): LiveState {
  try {
    const raw = localStorage.getItem(`tripatlas.live.${planId}`);
    if (!raw) return { current: null, modes: {}, skipped: {}, notes: {} };
    const parsed = JSON.parse(raw) as Partial<LiveState>;
    return {
      current: parsed.current ?? null,
      modes: parsed.modes ?? {},
      skipped: parsed.skipped ?? {},
      notes: parsed.notes ?? {},
    };
  } catch {
    return { current: null, modes: {}, skipped: {}, notes: {} };
  }
}

/** 行程执行页属性。 */
export interface LiveTripPageProps {
  /** 计划 id。 */
  planId: string;
  /** 行程数据（当前版本）。 */
  trip: TripData;
}

/** 行程执行页。 */
export function LiveTripPage({ planId, trip }: LiveTripPageProps): JSX.Element {
  const [state, setState] = useState<LiveState>(() => readState(planId));
  const [amount, setAmount] = useState('');
  // 价格修正：票数 / 份数 × 单价（只影响这笔账，不写回行程版本）
  const [qty, setQty] = useState('1');
  const [unitPrice, setUnitPrice] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const permissions = usePermissions(planId);
  const { data: members } = useAsyncData(() => listMembers(planId), [planId]);
  const teamMembers = useMemo(() => members ?? [], [members]);
  const myMemberId = permissions.myMemberId ?? teamMembers[0]?.id;

  useEffect(() => {
    try {
      localStorage.setItem(`tripatlas.live.${planId}`, JSON.stringify(state));
    } catch {
      /* 存不下只是不记忆 */
    }
  }, [planId, state]);

  /** 节点序列（共享包投影）。 */
  const nodes = useMemo(() => buildLiveNodes(trip), [trip]);

  const autoNodeKey = useMemo(() => inferCurrentNodeKey(trip, nodes), [trip, nodes]);

  const currentKey = state.current ?? autoNodeKey;
  const currentIndex = Math.max(
    0,
    nodes.findIndex((node) => node.key === currentKey),
  );
  const current = nodes[currentIndex];

  const go = (delta: number): void => {
    const next = nodes[currentIndex + delta];
    if (!next) return;
    setState((prev) => ({ ...prev, current: next.key }));
    setMessage(null);
  };

  /** 快捷记账：分类自动判定、付款人自己、支付方式「未指定」。 */
  const quickRecord = async (): Promise<void> => {
    if (!current) return;
    const priceCents = parseYuan(unitPrice);
    const count = Math.max(1, Number.parseInt(qty, 10) || 1);
    const cents = priceCents && priceCents > 0 ? priceCents * count : parseYuan(amount);
    if (!cents || cents <= 0) {
      setMessage('先输入金额（或单价 × 数量）');
      return;
    }
    const breakdown = priceCents
      ? ` · 单价 ¥${(priceCents / 100).toFixed(2)} × ${count}`
      : '';
    const participants = teamMembers.map((member) => member.id);
    if (participants.length === 0 || !myMemberId) {
      setMessage('还没有成员，无法分摊');
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const shares = sharesToRecord(computeShares(cents, 'equal', participants));
      const expense: Expense = {
        id: newId('exp'),
        occurred_on: todayIso(),
        phase_auto: true,
        category: current.category ?? '其他',
        payment_method: '未指定',
        payer_id: myMemberId,
        amount: cents,
        currency: 'CNY',
        unit_basis: priceCents ? 'per_item' : 'per_group',
        ...(priceCents
          ? { unit_price: priceCents, quantity: count }
          : {}),
        split_mode: 'equal',
        participants,
        shares,
        note: `D${current.day_no} ${current.label} · ${current.text}${breakdown}`.slice(0, 200),
      };
      await createExpense(planId, expense);
      setAmount('');
      setMessage('已记一笔（付款人：我 · 支付方式：未指定）');
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : '记账失败');
    } finally {
      setBusy(false);
    }
  };

  if (nodes.length === 0) {
    return (
      <div className="ta-page" style={{ padding: 20 }}>
        <div className="ta-notice ta-notice--info">
          这个计划还没有可执行的行程。导入 AI 生成的 HTML 后，这里会按时间推进当前节点。
        </div>
      </div>
    );
  }

  const day = trip.days.find((item) => item.day_no === current?.day_no);
  const mode = current ? state.modes[current.key] : undefined;
  const skipped = current ? state.skipped[current.key] === true : false;
  const progress = Math.round(((currentIndex + 1) / nodes.length) * 100);

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1fr) minmax(280px, 360px)',
        gap: 16,
        padding: 16,
        alignItems: 'start',
        overflow: 'auto',
      }}
    >
      {/* 左：当前节点 + 快捷操作 */}
      <div style={{ display: 'grid', gap: 14 }}>
        <div
          className="ta-card"
          style={{ padding: 0, overflow: 'hidden' }}
        >
          <div
            style={{
              padding: '16px 18px 14px',
              background: 'linear-gradient(135deg, #0f766e 0%, #0b5a54 100%)',
              color: '#fff',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
              <span style={{ opacity: 0.86 }}>第 {current?.day_no ?? 1} 天</span>
              <span style={{ opacity: 0.6 }}>·</span>
              <span style={{ opacity: 0.86 }}>{day?.title ?? ''}</span>
            </div>
            <div style={{ fontSize: 21, fontWeight: 750, marginTop: 4, letterSpacing: '-0.01em' }}>
              {current?.label}
            </div>
            <div style={{ fontSize: 13.5, marginTop: 4, opacity: 0.92, lineHeight: 1.6 }}>
              {current?.text}
            </div>
            <div
              style={{
                marginTop: 12,
                height: 4,
                borderRadius: 999,
                background: 'rgba(255,255,255,.28)',
                overflow: 'hidden',
              }}
            >
              <div style={{ width: `${progress}%`, height: '100%', background: '#fff' }} />
            </div>
            <div style={{ fontSize: 11.5, marginTop: 6, opacity: 0.86 }}>
              第 {currentIndex + 1} / {nodes.length} 个节点
            </div>
          </div>

          <div style={{ display: 'flex' }}>
            <Button
              fullWidth
              disabled={currentIndex === 0}
              onClick={() => go(-1)}
              sx={{ borderRadius: 0, minHeight: 46 }}
            >
              上一个
            </Button>
            <span style={{ width: 1, background: 'var(--line)' }} />
            <Button
              fullWidth
              disabled={currentIndex >= nodes.length - 1}
              onClick={() => go(1)}
              sx={{ borderRadius: 0, minHeight: 46 }}
            >
              下一个
            </Button>
          </div>
        </div>

        {current ? (
          <div className="ta-card">
            <div className="ta-row" style={{ marginBottom: 10 }}>
              <b style={{ fontSize: 15 }}>{current.label}</b>
              {skipped ? (
                <span
                  style={{
                    fontSize: 11.5,
                    fontWeight: 600,
                    padding: '2px 8px',
                    borderRadius: 999,
                    background: 'var(--warn)',
                    color: 'var(--warn-ink)',
                  }}
                >
                  已跳过
                </span>
              ) : null}
              <span style={{ flex: 1 }} />
              <span className="ta-muted ta-small">
                {current.kind === 'meal'
                  ? '餐饮'
                  : current.kind === 'segment'
                    ? '交通'
                    : current.kind === 'spot'
                      ? '景点'
                      : '安排'}
              </span>
            </div>

            <p style={{ fontSize: 14, lineHeight: 1.75, color: 'var(--body-ink)' }}>
              {current.text}
            </p>

            {current.kind === 'segment' ? (
              <div style={{ marginTop: 12 }}>
                <div className="ta-eyebrow" style={{ marginBottom: 8 }}>
                  这一步怎么走
                </div>
                <div className="ta-row">
                  {['打车', '公交', '步行', '包车', '按行程', '其他'].map((item) => (
                    <Button
                      key={item}
                      size="small"
                      variant={mode === item ? 'contained' : 'outlined'}
                      onClick={() =>
                        setState((prev) => ({
                          ...prev,
                          modes: { ...prev.modes, [current.key]: item },
                        }))
                      }
                    >
                      {item}
                    </Button>
                  ))}
                </div>
              </div>
            ) : null}

            {current.kind === 'spot' ? (
              <Button
                fullWidth
                variant={skipped ? 'contained' : 'outlined'}
                sx={{ mt: 1.5 }}
                onClick={() =>
                  setState((prev) => ({
                    ...prev,
                    skipped: { ...prev.skipped, [current.key]: !skipped },
                  }))
                }
              >
                {skipped ? '取消跳过，回到计划' : '这个景点跳过'}
              </Button>
            ) : null}

            {current.category ? (
              <div
                style={{
                  marginTop: 14,
                  padding: 12,
                  borderRadius: 12,
                  background: 'var(--surface-2)',
                  border: '1px solid var(--line)',
                }}
              >
                <div className="ta-eyebrow" style={{ marginBottom: 8 }}>
                  快捷记账 · 分类自动记为「{current.category}」
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    className="ta-live-input"
                    inputMode="decimal"
                    placeholder="金额（元）"
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') void quickRecord();
                    }}
                    style={{
                      flex: 1,
                      padding: '9px 12px',
                      borderRadius: 10,
                      border: '1px solid var(--line-strong)',
                      fontSize: 14,
                      fontFamily: 'inherit',
                    }}
                  />
                  <Button variant="contained" disabled={busy} onClick={() => void quickRecord()}>
                    {busy ? '记录中…' : '记一笔'}
                  </Button>
                </div>
                <div style={{ display: 'flex', gap: 8, marginTop: 8, alignItems: 'center' }}>
                  <input
                    inputMode="numeric"
                    placeholder="数量"
                    value={qty}
                    onChange={(event) => setQty(event.target.value)}
                    style={{
                      width: 76,
                      padding: '8px 10px',
                      borderRadius: 10,
                      border: '1px solid var(--line-strong)',
                      fontSize: 13.5,
                      fontFamily: 'inherit',
                    }}
                  />
                  <span className="ta-muted ta-small">×</span>
                  <input
                    inputMode="decimal"
                    placeholder="单价（元）"
                    value={unitPrice}
                    onChange={(event) => setUnitPrice(event.target.value)}
                    style={{
                      flex: 1,
                      padding: '8px 10px',
                      borderRadius: 10,
                      border: '1px solid var(--line-strong)',
                      fontSize: 13.5,
                      fontFamily: 'inherit',
                    }}
                  />
                </div>
                <p className="ta-muted" style={{ fontSize: 11.5, marginTop: 6, lineHeight: 1.6 }}>
                  填了单价就按「数量 × 单价」记（例：机票 ¥880 × 2）；不填则按上面的金额记。
                  付款人默认自己，支付方式默认「未指定」，参与者默认全体成员。
                </p>
              </div>
            ) : null}

            <div style={{ marginTop: 14 }}>
              <div className="ta-eyebrow" style={{ marginBottom: 6 }}>
                其他（自己补充）
              </div>
              <input
                placeholder="例：包车师傅换了路线 / 排队太久改吃隔壁 / 门票涨价"
                value={current ? (state.notes[current.key] ?? '') : ''}
                onChange={(event) => {
                  if (!current) return;
                  const value = event.target.value;
                  setState((prev) => ({
                    ...prev,
                    notes: { ...prev.notes, [current.key]: value },
                  }));
                }}
                style={{
                  width: '100%',
                  padding: '9px 12px',
                  borderRadius: 10,
                  border: '1px solid var(--line-strong)',
                  fontSize: 13.5,
                  fontFamily: 'inherit',
                }}
              />
            </div>

            {message ? (
              <p className="ta-muted ta-small" style={{ marginTop: 8 }}>
                {message}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* 右：接下来 */}
      <div className="ta-card">
        <div className="ta-row" style={{ marginBottom: 10 }}>
          <b style={{ fontSize: 15 }}>接下来</b>
          <span style={{ flex: 1 }} />
          <span className="ta-muted ta-small">点任意一条可跳过去</span>
        </div>
        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {nodes.slice(currentIndex + 1, currentIndex + 6).map((node) => (
            <li key={node.key}>
              <button
                type="button"
                onClick={() => setState((prev) => ({ ...prev, current: node.key }))}
                style={{
                  all: 'unset',
                  display: 'flex',
                  gap: 10,
                  alignItems: 'center',
                  width: '100%',
                  padding: '9px 0',
                  borderBottom: '1px solid var(--line)',
                  cursor: 'pointer',
                }}
              >
                <span
                  style={{
                    flex: 'none',
                    width: 40,
                    fontSize: 11.5,
                    fontWeight: 700,
                    color: 'var(--accent)',
                  }}
                >
                  D{node.day_no}
                </span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span style={{ display: 'block', fontSize: 13.5, fontWeight: 600 }}>
                    {node.label}
                  </span>
                  <span
                    className="ta-muted ta-small"
                    style={{
                      display: 'block',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {state.notes[node.key] ? `其他：${state.notes[node.key]}` : node.text}
                  </span>
                </span>
                <Icon name="chevron-right" size={16} />
              </button>
            </li>
          ))}
        </ul>
        {currentIndex >= nodes.length - 1 ? (
          <p className="ta-muted ta-small" style={{ marginTop: 8 }}>
            已经是最后一个节点了。
          </p>
        ) : null}
        {state.current ? (
          <Button
            fullWidth
            variant="outlined"
            sx={{ mt: 1.5 }}
            onClick={() => setState((prev) => ({ ...prev, current: null }))}
          >
            回到「按时间自动定位」
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export default LiveTripPage;
