/**
 * 行程看板（「在路上」）—— Web 端。
 * ---------------------------------------------------------------
 * 【它是什么】不是把一天摊平成一条长页，而是**逐节点推进**：
 * 当前走到哪一步、这一步能做什么、接下来是什么，用「上一个 / 下一个」切换。
 *
 * 【与「行程 Tab」的分工】
 * - 行程 Tab = **浏览**（渲染器产出的静态 HTML，可筛选、可导出）；
 * - 看板 = **执行 + 记账**（当前节点 + 当场记账 + 接下来的节点）。
 *
 * 【节点与时段】全部来自共享包 `buildLiveNodes()` 投影（两端唯一实现），
 * 页面只负责显示与推进，不自己排序、不直接读行程正文字段。
 *
 * 【记账与节点的对应关系】`createExpense()` 的备注写成 `[节点key] 人话描述`，
 * 这里按方括号前缀归到具体节点；手写账单（没有前缀）只计入当天总额，
 * 不硬塞给某个节点 —— 猜错比不显示更糟。
 */

import { useEffect, useMemo, useState } from 'react';
import Button from '@mui/material/Button';
import {
  computeShares,
  createExpense,
  listExpenses,
  listMembers,
  sharesToRecord,
} from '../data/repository';
import { money, newId } from '../lib/format';
import { parseYuanToCents, todayIso } from '@tripatlas/shared/format';
import { buildLiveNodes, inferCurrentNodeKey, type LiveNode } from '@tripatlas/shared/live';
import { useAsyncData } from '../hooks/useAsyncData';
import { usePermissions } from '../hooks/usePermissions';
import type { Expense, ExpenseCategory, TripData } from '@tripatlas/shared/types';

/** 本机状态（按计划隔离）。 */
interface BoardState {
  /** 手动选中的节点 key；null = 按时间自动定位。 */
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

/** 记账分类（值类型直接复用共享包的 `ExpenseCategory`，避免另写一套枚举）。 */
const EXPENSE_CATEGORIES: readonly ExpenseCategory[] = ['餐饮', '交通', '门票', '住宿', '其他'];

/** 节点类型中文。 */
const KIND_TEXT: Readonly<Record<LiveNode['kind'], string>> = {
  meal: '餐饮',
  slot: '安排',
  segment: '交通',
  spot: '景点',
};

/** 一笔账的小计。 */
interface Spend {
  count: number;
  cents: number;
}

/** 空小计。 */
const ZERO: Spend = { count: 0, cents: 0 };

/** 备注里的节点前缀（`[d2-morning] …`）。 */
const NODE_PREFIX = /^\[([^\]]+)\]/;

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
  const [qty, setQty] = useState('1');
  const [unitPrice, setUnitPrice] = useState('');
  const [category, setCategory] = useState<ExpenseCategory>('其他');
  const [note, setNote] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const permissions = usePermissions(planId);
  const { data: members } = useAsyncData(() => listMembers(planId), [planId]);
  const { data: expenses, reload } = useAsyncData<Expense[]>(() => listExpenses(planId), [planId]);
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

  /** 当前定位（默认按时间自动定位；手动选过就以手动为准）。 */
  const currentKey = state.current ?? autoNodeKey;
  const currentIndex = Math.max(
    0,
    nodes.findIndex((node) => node.key === currentKey),
  );
  const current = nodes[currentIndex];

  /** 当前看的是哪一天。 */
  const dayNo = current?.day_no ?? nodes[0]?.day_no ?? 1;
  const day = trip.days.find((item) => item.day_no === dayNo);
  const dayNodes = useMemo(() => nodes.filter((node) => node.day_no === dayNo), [nodes, dayNo]);

  // 切换节点时清空上一笔的输入与提示；分类回到该节点的自动判定值。
  useEffect(() => {
    setCategory(current?.category ?? '其他');
    setAmount('');
    setQty('1');
    setUnitPrice('');
    setNote('');
    setMessage(null);
  }, [current?.category, current?.key]);

  /** 按金额归集：节点 → 小计，以及当天总计。 */
  const { byNode, dayTotal } = useMemo(() => {
    const nodeMap = new Map<string, Spend>();
    let total: Spend = ZERO;
    for (const expense of expenses ?? []) {
      // 当天总额按发生日期算（手写账单没有节点前缀，也要计入当天）
      const onThisDay = day?.date ? expense.occurred_on === day.date : false;
      const hit = NODE_PREFIX.exec(expense.note ?? '');
      const nodeKey = hit?.[1];
      const inThisDayByNode = nodeKey ? dayNodes.some((node) => node.key === nodeKey) : false;
      if (!onThisDay && !inThisDayByNode) continue;
      total = { count: total.count + 1, cents: total.cents + expense.amount };
      if (!nodeKey || !inThisDayByNode) continue;
      const prev = nodeMap.get(nodeKey) ?? ZERO;
      nodeMap.set(nodeKey, { count: prev.count + 1, cents: prev.cents + expense.amount });
    }
    return { byNode: nodeMap, dayTotal: total };
  }, [expenses, day?.date, dayNodes]);

  /** 跳到某个节点。 */
  const jumpTo = (node: LiveNode): void => {
    setState((prev) => ({ ...prev, current: node.key }));
  };

  /** 上一个 / 下一个。 */
  const go = (delta: number): void => {
    const next = nodes[currentIndex + delta];
    if (!next) return;
    jumpTo(next);
  };

  /** 跳到某一天：把定位挪到那天第一个节点（只改定位，不改任何行程数据）。 */
  const jumpToDay = (target: number): void => {
    const first = nodes.find((node) => node.day_no === target);
    if (!first) return;
    jumpTo(first);
  };

  const mode = current ? state.modes[current.key] : undefined;
  const skipped = current ? state.skipped[current.key] === true : false;
  const otherText = current ? (state.others[current.key] ?? '') : '';
  const currentSpend = current ? (byNode.get(current.key) ?? ZERO) : ZERO;

  /**
   * 快捷记账。
   *
   * 分类由下拉决定；备注写成 `[节点key] D2 上午 … · 地铁`：前缀让看板能把钱
   * 归到具体那一条，后面是人能看懂的描述。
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
    const way = mode === '其他' ? otherText.trim() || '其他' : mode;
    const parts = [`[${current.key}]`, `D${current.day_no} ${current.label}`, current.text];
    if (way) parts.push(`· ${way}`);
    if (priceCents) parts.push(`· 单价 ¥${(priceCents / 100).toFixed(2)} × ${count}`);
    if (note.trim()) parts.push(`· 备注：${note.trim()}`);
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
      setNote('');
      setMessage(`已记 ${category} ¥${(cents / 100).toFixed(2)}`);
      reload();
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
    <div className="ta-board">
      <div className="ta-live">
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
              <div
                data-testid="live-current-label"
                style={{ fontSize: 21, fontWeight: 750, marginTop: 4, letterSpacing: '-0.01em' }}
              >
                {current?.label}
                {current ? (
                  <span style={{ fontSize: 12.5, fontWeight: 600, opacity: 0.8, marginLeft: 8 }}>
                    {KIND_TEXT[current.kind]}
                  </span>
                ) : null}
              </div>
              <div
                data-testid="live-current-text"
                style={{ fontSize: 13.5, marginTop: 4, opacity: 0.94, lineHeight: 1.65 }}
              >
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
              <div data-testid="live-progress" style={{ fontSize: 11.5, marginTop: 6, opacity: 0.86 }}>
                第 {currentIndex + 1} / {nodes.length} 个节点
                {currentSpend.count > 0
                  ? ` · 这一步已记 ${currentSpend.count} 笔 ${money(currentSpend.cents)}`
                  : ''}
              </div>
            </div>

            <div style={{ display: 'flex' }}>
              <Button
                fullWidth
                data-testid="live-prev"
                disabled={currentIndex === 0}
                onClick={() => go(-1)}
                sx={{ borderRadius: 0, minHeight: 46 }}
              >
                上一个
              </Button>
              <span style={{ width: 1, background: 'var(--line)' }} />
              <Button
                fullWidth
                data-testid="live-next"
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

              {current.modes && current.modes.length > 0 ? (
                <div style={{ marginBottom: 12 }}>
                  <div className="ta-eyebrow" style={{ marginBottom: 8 }}>
                    这一步怎么走
                  </div>
                  <div className="ta-row">
                    {current.modes.map((item) => (
                      <button
                        key={item}
                        type="button"
                        className={mode === item ? 'ta-board__chip ta-board__chip--on' : 'ta-board__chip'}
                        onClick={() =>
                          setState((prev) => ({
                            ...prev,
                            modes: { ...prev.modes, [current.key]: item },
                          }))
                        }
                      >
                        {item}
                      </button>
                    ))}
                  </div>
                  {mode === '其他' ? (
                    <input
                      className="ta-board__input"
                      placeholder="写一句这是什么（例：机场大巴 25 元 / 朋友来接）"
                      value={otherText}
                      onChange={(event) => {
                        const value = event.target.value;
                        setState((prev) => ({
                          ...prev,
                          others: { ...prev.others, [current.key]: value },
                        }));
                      }}
                      style={{ width: '100%', marginTop: 8 }}
                    />
                  ) : null}
                </div>
              ) : null}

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

              <div
                style={{
                  padding: 12,
                  borderRadius: 12,
                  background: 'var(--surface-2)',
                  border: '1px solid var(--line)',
                }}
              >
                <div className="ta-eyebrow" style={{ marginBottom: 8 }}>
                  快捷记账 · 分类「{category}」
                  {mode && mode !== '其他' ? ` · 方式「${mode}」` : ''}
                </div>
                <div className="ta-board__pay">
                  <label className="ta-board__field">
                    <span className="ta-board__fieldlabel">分类</span>
                    <select
                      className="ta-board__input ta-board__select"
                      value={category}
                      onChange={(event) => setCategory(event.target.value as ExpenseCategory)}
                    >
                      {EXPENSE_CATEGORIES.map((item) => (
                        <option key={item} value={item}>
                          {item}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="ta-board__field">
                    <span className="ta-board__fieldlabel">金额</span>
                    <input
                      className="ta-board__input"
                      inputMode="decimal"
                      placeholder="元"
                      value={amount}
                      onChange={(event) => setAmount(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') void quickRecord();
                      }}
                    />
                  </label>
                  <label className="ta-board__field" style={{ flex: 'none' }}>
                    <span className="ta-board__fieldlabel">数量</span>
                    <input
                      className="ta-board__input ta-board__input--qty"
                      inputMode="numeric"
                      value={qty}
                      onChange={(event) => setQty(event.target.value)}
                    />
                  </label>
                  <label className="ta-board__field">
                    <span className="ta-board__fieldlabel">单价（可选）</span>
                    <input
                      className="ta-board__input"
                      inputMode="decimal"
                      placeholder="元"
                      value={unitPrice}
                      onChange={(event) => setUnitPrice(event.target.value)}
                    />
                  </label>
                  <Button
                    size="small"
                    variant="contained"
                    disabled={busy}
                    onClick={() => void quickRecord()}
                  >
                    {busy ? '记录中…' : '记一笔'}
                  </Button>
                </div>
                <input
                  className="ta-board__input"
                  placeholder="备注（可选）：例如「机场大巴 25 元」「临时改吃隔壁」"
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  style={{ marginTop: 8, width: '100%' }}
                />
                <p className="ta-muted ta-small" style={{ marginTop: 6 }}>
                  填了单价就按「数量 × 单价」记；付款人默认自己，支付方式默认「未指定」，参与者默认全体。
                </p>
                {message ? (
                  <p className="ta-small" style={{ marginTop: 4, color: 'var(--accent)' }}>
                    {message}
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>

        {/* ══════════ 右：日期切换 + 接下来 ══════════ */}
        <div style={{ display: 'grid', gap: 12, minWidth: 0 }}>
          <div className="ta-card">
            <div className="ta-row" style={{ marginBottom: 10 }}>
              <b style={{ fontSize: 14 }}>日期</b>
              <span style={{ flex: 1 }} />
              <span className="ta-board__total">
                当天 {dayTotal.count} 笔 · {money(dayTotal.cents)}
              </span>
            </div>
            <div className="ta-row" style={{ gap: 4, flexWrap: 'wrap' }}>
              {trip.days.map((item) => (
                <button
                  key={item.day_no}
                  type="button"
                  className={
                    item.day_no === dayNo ? 'ta-board__chip ta-board__chip--on' : 'ta-board__chip'
                  }
                  onClick={() => jumpToDay(item.day_no)}
                >
                  D{item.day_no}
                </button>
              ))}
            </div>
            {day?.note ? (
              <div className="ta-notice ta-notice--info" style={{ marginTop: 10, fontSize: 12.5 }}>
                {day.note}
              </div>
            ) : null}
          </div>

          <div className="ta-card">
            <div className="ta-row" style={{ marginBottom: 8 }}>
              <b style={{ fontSize: 14 }}>接下来</b>
              <span style={{ flex: 1 }} />
              <span className="ta-muted ta-small">{Math.max(0, nodes.length - currentIndex - 1)} 项</span>
            </div>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {nodes.slice(currentIndex + 1, currentIndex + 6).map((node) => (
                <li key={node.key}>
                  <button
                    type="button"
                    data-testid="live-upcoming-item"
                    onClick={() => jumpTo(node)}
                    style={{
                      all: 'unset',
                      display: 'flex',
                      gap: 8,
                      alignItems: 'flex-start',
                      width: '100%',
                      padding: '8px 4px',
                      borderBottom: '1px solid var(--line)',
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
                        color: 'var(--accent)',
                      }}
                    >
                      D{node.day_no}
                    </span>
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: 'block', fontSize: 13, fontWeight: 600 }}>
                        {node.label}
                        {node.kind === 'segment' && state.modes[node.key]
                          ? ` · ${state.modes[node.key]}`
                          : ''}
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
                    {(byNode.get(node.key)?.count ?? 0) > 0 ? (
                      <span className="ta-board__spend">
                        {byNode.get(node.key)?.count} 笔
                      </span>
                    ) : null}
                  </button>
                </li>
              ))}
            </ul>
            {currentIndex >= nodes.length - 1 ? (
              <p className="ta-muted ta-small" style={{ marginTop: 8 }}>
                已经是最后一个节点了。
              </p>
            ) : (
              <p className="ta-muted ta-small" style={{ marginTop: 8 }}>
                点任意一条就跳到那一步；用「上一个 / 下一个」逐节点推进。
              </p>
            )}
            {state.current ? (
              <Button
                size="small"
                fullWidth
                sx={{ mt: 1 }}
                onClick={() => setState((prev) => ({ ...prev, current: null }))}
              >
                回到「按时间自动定位」
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}

export default LiveTripPage;
