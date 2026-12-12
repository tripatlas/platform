/**
 * 行程看板（「在路上」）—— Web 端。
 * ---------------------------------------------------------------
 * 【它是什么】不是「今天」的流水账，而是**动态行程看板**：
 * 把整份行程摊成一条可推进的节点流，随时回答三件事 ——
 * 现在走到哪、这一步能做什么、接下来是什么。
 *
 * 与「行程 Tab」的分工：
 * - 行程 Tab = **浏览**（渲染器产出的静态 HTML，可筛选、可导出）；
 * - 看板 = **推进**（当前节点 + 当场记账 + 当天时间线）。
 *
 * 【节点顺序】由共享包 `buildLiveNodes()` 投影，**按当天时间顺序**排列
 * （早餐 → 上午 → 午餐 → 下午 → 晚餐 → 晚上，交通段与景点落在被提到的时段之后）。
 * 页面不再自己排序，也不再直接读行程正文字段 —— 那是渲染器的呈现权。
 *
 * 【快捷记账的三个入口，其实是同一个】
 * 1. 直接填金额；
 * 2. 先选「这一步怎么走」（地铁 / 打车 / 包车…）再填金额 —— 选项进备注；
 * 3. 选「其他」写一句这是什么，再填金额 —— 分类记为「其他」。
 * 三者最终都走 `createExpense()`：付款人默认自己、支付方式默认「未指定」、
 * 参与者默认全体，分摊方式平均。
 */

import { useEffect, useMemo, useState } from 'react';
import Button from '@mui/material/Button';
import { computeShares, createExpense, listMembers, sharesToRecord } from '../data/repository';
import { newId } from '../lib/format';
import { parseYuanToCents, todayIso } from '@tripatlas/shared/format';
import {
  buildLiveNodes,
  inferCurrentNodeKey,
  type LiveNode,
  type LiveSlot,
} from '@tripatlas/shared/live';
import { useAsyncData } from '../hooks/useAsyncData';
import { usePermissions } from '../hooks/usePermissions';
import type { Expense, TripData } from '@tripatlas/shared/types';

/** 本机状态（按计划隔离）。 */
interface BoardState {
  /** 手动定位到的节点 key；null = 按时间自动定位。 */
  current: string | null;
  /** 节点 key → 选中的出行方式。 */
  modes: Record<string, string>;
  /** 节点 key → 是否跳过（景点用）。 */
  skipped: Record<string, boolean>;
  /** 节点 key → 「其他」这一项到底是什么（包车师傅换路线、排队改吃隔壁…）。 */
  others: Record<string, string>;
}

/** 空状态。 */
const EMPTY_STATE: BoardState = { current: null, modes: {}, skipped: {}, others: {} };

/** 读取本机状态。 */
function readState(planId: string): BoardState {
  try {
    const raw = localStorage.getItem(`tripatlas.live.${planId}`);
    if (!raw) return EMPTY_STATE;
    const parsed = JSON.parse(raw) as Partial<BoardState> & { notes?: Record<string, string> };
    return {
      current: parsed.current ?? null,
      modes: parsed.modes ?? {},
      skipped: parsed.skipped ?? {},
      // 旧版本这里存的是「补充说明」，语义已改为「其他」的说明，键名顺势迁移
      others: parsed.others ?? parsed.notes ?? {},
    };
  } catch {
    return EMPTY_STATE;
  }
}

/** 时段中文（时间线左侧的标签）。 */
const SLOT_TEXT: Readonly<Record<LiveSlot, string>> = {
  breakfast: '早餐',
  morning: '上午',
  lunch: '午餐',
  afternoon: '下午',
  dinner: '晚餐',
  evening: '晚上',
};

/** 节点类型中文。 */
const KIND_TEXT: Readonly<Record<LiveNode['kind'], string>> = {
  meal: '餐饮',
  slot: '安排',
  segment: '交通',
  spot: '景点',
};

/** 看板属性。 */
export interface LiveTripPageProps {
  /** 计划 id。 */
  planId: string;
  /** 行程数据（当前版本）。 */
  trip: TripData;
}

/** 行程看板。 */
export function LiveTripPage({ planId, trip }: LiveTripPageProps): JSX.Element {
  const [state, setState] = useState<BoardState>(() => readState(planId));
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

  /** 节点序列（共享包投影，已按当天时间顺序排好）。 */
  const nodes = useMemo(() => buildLiveNodes(trip), [trip]);

  const autoNodeKey = useMemo(() => inferCurrentNodeKey(trip, nodes), [trip, nodes]);

  const currentKey = state.current ?? autoNodeKey;
  const currentIndex = Math.max(
    0,
    nodes.findIndex((node) => node.key === currentKey),
  );
  const current = nodes[currentIndex];

  /** 当前节点所在的那一天。 */
  const dayNo = current?.day_no ?? nodes[0]?.day_no ?? 1;
  const day = trip.days.find((item) => item.day_no === dayNo);
  const dayNodes = useMemo(() => nodes.filter((node) => node.day_no === dayNo), [nodes, dayNo]);

  const go = (delta: number): void => {
    const next = nodes[currentIndex + delta];
    if (!next) return;
    setState((prev) => ({ ...prev, current: next.key }));
    setMessage(null);
  };

  /** 跳到某一天的第一个节点（日期切换只改「定位」，不改任何行程数据）。 */
  const jumpToDay = (target: number): void => {
    const first = nodes.find((node) => node.day_no === target);
    if (!first) return;
    setState((prev) => ({ ...prev, current: first.key }));
    setMessage(null);
  };

  const mode = current ? state.modes[current.key] : undefined;
  const skipped = current ? state.skipped[current.key] === true : false;
  const otherText = current ? (state.others[current.key] ?? '') : '';

  /**
   * 快捷记账。
   *
   * 分类优先级：选了「其他」→ 其他；否则用节点自带分类（餐饮/交通/门票）。
   * 备注里写清「哪一天哪一步 + 选了哪种方式」，因为事后在账单里只看金额
   * 根本想不起来这笔是什么。
   */
  const quickRecord = async (): Promise<void> => {
    if (!current) return;
    const priceCents = parseYuanToCents(unitPrice);
    const count = Math.max(1, Number.parseInt(qty, 10) || 1);
    const cents = priceCents && priceCents > 0 ? priceCents * count : parseYuanToCents(amount);
    if (!cents || cents <= 0) {
      setMessage('先输入金额（或单价 × 数量）');
      return;
    }
    const participants = teamMembers.map((member) => member.id);
    if (participants.length === 0 || !myMemberId) {
      setMessage('还没有成员，无法分摊');
      return;
    }
    const category = mode === '其他' ? '其他' : (current.category ?? '其他');
    const way = mode === '其他' ? (otherText.trim() || '其他') : mode;
    const parts = [`D${current.day_no} ${current.label}`, current.text];
    if (way) parts.push(`· ${way}`);
    if (priceCents) parts.push(`· 单价 ¥${(priceCents / 100).toFixed(2)} × ${count}`);
    setBusy(true);
    setMessage(null);
    try {
      const shares = sharesToRecord(computeShares(cents, 'equal', participants));
      const expense: Expense = {
        id: newId('exp'),
        occurred_on: day?.date ?? todayIso(),
        phase_auto: true,
        category,
        payment_method: '未指定',
        payer_id: myMemberId,
        amount: cents,
        currency: 'CNY',
        unit_basis: priceCents ? 'per_item' : 'per_group',
        ...(priceCents ? { unit_price: priceCents, quantity: count } : {}),
        split_mode: 'equal',
        participants,
        shares,
        note: parts.join(' ').slice(0, 200),
      };
      await createExpense(planId, expense);
      setAmount('');
      setUnitPrice('');
      setQty('1');
      setMessage(`已记一笔：${category} ¥${(cents / 100).toFixed(2)}（付款人：我）`);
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

  const progress = Math.round(((currentIndex + 1) / nodes.length) * 100);

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1fr) minmax(300px, 380px)',
        gap: 16,
        padding: 16,
        alignItems: 'start',
        overflow: 'auto',
        height: '100%',
      }}
    >
      {/* ══════════ 左：当前节点 + 当场操作 ══════════ */}
      <div style={{ display: 'grid', gap: 14, minWidth: 0 }}>
        <div className="ta-card" style={{ padding: 0, overflow: 'hidden' }}>
          <div
            style={{
              padding: '16px 18px 14px',
              background: 'linear-gradient(135deg, #0f766e 0%, #0b5a54 100%)',
              color: '#fff',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5 }}>
              <span style={{ opacity: 0.86 }}>
                第 {current?.day_no ?? 1} 天{day?.date ? ` · ${day.date}` : ''}
              </span>
              <span style={{ opacity: 0.6 }}>·</span>
              <span style={{ opacity: 0.86 }}>{day?.title ?? ''}</span>
            </div>
            <div style={{ fontSize: 21, fontWeight: 750, marginTop: 4, letterSpacing: '-0.01em' }}>
              {current?.label}
              {current ? (
                <span style={{ fontSize: 12.5, fontWeight: 600, opacity: 0.8, marginLeft: 8 }}>
                  {KIND_TEXT[current.kind]}
                </span>
              ) : null}
            </div>
            <div style={{ fontSize: 13.5, marginTop: 4, opacity: 0.94, lineHeight: 1.65 }}>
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
              <b style={{ fontSize: 15 }}>这一步</b>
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
              {current.kind === 'spot' ? (
                <Button
                  size="small"
                  variant={skipped ? 'contained' : 'outlined'}
                  onClick={() =>
                    setState((prev) => ({
                      ...prev,
                      skipped: { ...prev.skipped, [current.key]: !skipped },
                    }))
                  }
                >
                  {skipped ? '取消跳过' : '这个跳过'}
                </Button>
              ) : null}
            </div>

            {/* 怎么走：交通节点才有；选项来自共享包按交通方式收窄的候选 */}
            {current.modes && current.modes.length > 0 ? (
              <div style={{ marginBottom: 12 }}>
                <div className="ta-eyebrow" style={{ marginBottom: 8 }}>
                  这一步怎么走
                </div>
                <div className="ta-row">
                  {current.modes.map((item) => (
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
                {mode === '其他' ? (
                  <input
                    placeholder="写一句这是什么（例：机场大巴 25 元 / 朋友来接）"
                    value={otherText}
                    onChange={(event) => {
                      const value = event.target.value;
                      setState((prev) => ({
                        ...prev,
                        others: { ...prev.others, [current.key]: value },
                      }));
                    }}
                    style={{
                      width: '100%',
                      marginTop: 8,
                      padding: '9px 12px',
                      borderRadius: 10,
                      border: '1px solid var(--line-strong)',
                      fontSize: 13.5,
                      fontFamily: 'inherit',
                    }}
                  />
                ) : null}
              </div>
            ) : null}

            {/* 明细：交通的怎么坐/耗时/费用/提醒，景点的评分/取舍/门票 */}
            {current.detail && current.detail.length > 0 ? (
              <ul
                style={{
                  margin: '0 0 12px',
                  paddingLeft: 18,
                  fontSize: 12.5,
                  lineHeight: 1.85,
                  color: 'var(--sub)',
                }}
              >
                {current.detail.map((line, index) => (
                  <li key={`${current.key}-detail-${index}`}>{line}</li>
                ))}
              </ul>
            ) : null}

            {/* 快捷记账：始终可用（「其他」也是一个分类，不是备注） */}
            <div
              style={{
                padding: 12,
                borderRadius: 12,
                background: 'var(--surface-2)',
                border: '1px solid var(--line)',
              }}
            >
              <div className="ta-eyebrow" style={{ marginBottom: 8 }}>
                快捷记账 · 分类
                {mode === '其他' ? '「其他」' : `「${current.category ?? '其他'}」`}
                {mode && mode !== '其他' ? ` · 方式「${mode}」` : ''}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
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

            {message ? (
              <p className="ta-muted ta-small" style={{ marginTop: 8 }}>
                {message}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* ══════════ 右：当天时间线（整天的节点，不再只给 5 条「接下来」） ══════════ */}
      <div className="ta-card" style={{ minWidth: 0 }}>
        <div className="ta-row" style={{ marginBottom: 10 }}>
          <b style={{ fontSize: 15 }}>当天时间线</b>
          <span style={{ flex: 1 }} />
          <span className="ta-muted ta-small">
            第 {dayNo} 天 · {dayNodes.length} 项
          </span>
        </div>

        {/* 日期切换：只移动定位，不筛选、不改任何数据 */}
        <div className="ta-row" style={{ gap: 4, marginBottom: 10 }}>
          {trip.days.map((item) => (
            <button
              key={item.day_no}
              type="button"
              onClick={() => jumpToDay(item.day_no)}
              style={{
                border: '1px solid var(--line)',
                background: item.day_no === dayNo ? 'var(--accent)' : 'var(--card)',
                color: item.day_no === dayNo ? '#fff' : 'var(--sub)',
                borderRadius: 999,
                padding: '3px 9px',
                fontSize: 11.5,
                fontWeight: 600,
                cursor: 'pointer',
                fontFamily: 'inherit',
              }}
            >
              D{item.day_no}
            </button>
          ))}
        </div>

        {day?.note ? (
          <div className="ta-notice ta-notice--info" style={{ marginBottom: 10, fontSize: 12.5 }}>
            {day.note}
          </div>
        ) : null}

        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {dayNodes.map((node) => {
            const active = node.key === current?.key;
            const nodeMode = state.modes[node.key];
            return (
              <li key={node.key}>
                <button
                  type="button"
                  onClick={() => setState((prev) => ({ ...prev, current: node.key }))}
                  style={{
                    all: 'unset',
                    display: 'flex',
                    gap: 10,
                    alignItems: 'flex-start',
                    width: '100%',
                    padding: '9px 8px',
                    borderBottom: '1px solid var(--line)',
                    borderRadius: 8,
                    background: active ? 'var(--soft)' : 'transparent',
                    cursor: 'pointer',
                  }}
                >
                  <span
                    style={{
                      flex: 'none',
                      width: 34,
                      fontSize: 11,
                      fontWeight: 700,
                      lineHeight: '20px',
                      color: active ? 'var(--accent)' : 'var(--muted)',
                    }}
                  >
                    {node.slot ? SLOT_TEXT[node.slot] : '补充'}
                  </span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span
                      style={{
                        display: 'block',
                        fontSize: 13,
                        fontWeight: active ? 700 : 600,
                        color: active ? 'var(--accent)' : 'var(--ink)',
                      }}
                    >
                      {node.label}
                      {node.kind === 'segment' && nodeMode ? ` · ${nodeMode}` : ''}
                      {state.skipped[node.key] ? ' · 已跳过' : ''}
                    </span>
                    <span
                      className="ta-muted"
                      style={{
                        display: '-webkit-box',
                        fontSize: 11.5,
                        lineHeight: 1.6,
                        overflow: 'hidden',
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: 'vertical',
                      }}
                    >
                      {node.text}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <p className="ta-muted ta-small" style={{ marginTop: 8 }}>
          点任意一条就跳到那一步；标「补充」的是当天没能归到具体时段的安排。
        </p>
      </div>
    </div>
  );
}

export default LiveTripPage;
