/**
 * 行程看板（「在路上」）—— Web 端。
 * ---------------------------------------------------------------
 * 【它是什么】按**行程本身的时段结构**逐条展开的一天：早餐 / 上午 / 午餐 / 下午 /
 * 晚餐 / 晚上，每个时段下面把「交通」「景点」分类逐条列出，每条都能就地记账，
 * 并显示**这一条已经记了几笔、多少钱**，时段与当天各有小计。
 *
 * 【与「行程 Tab」的分工】
 * - 行程 Tab = **浏览**（渲染器产出的静态 HTML，可筛选、可导出）；
 * - 看板 = **执行 + 记账**（同一天的结构，但每条可点开记账、可看花费）。
 *
 * 【节点与时段】全部来自共享包 `buildLiveNodes()` 投影（两端唯一实现）：
 * 它已经把节点按 `slot` 归位（交通段/景点按「在哪个时段的正文里被提到」插入），
 * 页面只做分组渲染，不自己排序、不直接读行程正文字段。
 *
 * 【记账与节点的对应关系】`createExpense()` 的备注写成 `[节点key] 人话描述`，
 * 这里按方括号前缀归到具体节点。手写账单（没有前缀）只计入**当天总额**，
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
import {
  buildLiveNodes,
  inferCurrentNodeKey,
  LIVE_SLOT_ORDER,
  type LiveNode,
  type LiveSlot,
} from '@tripatlas/shared/live';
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
    // 仅**设备本地看板 UI 状态**（当前定位 / 跳过 / 「其他」说明），不含任何业务数据；
    // 业务数据（行程 / 账单 / 成员）一律走服务端，不从 localStorage 读。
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

/** 记账分类（下拉选项；值类型直接复用共享包的 `ExpenseCategory`，避免另写一套枚举）。 */
const EXPENSE_CATEGORIES: readonly ExpenseCategory[] = ['餐饮', '交通', '门票', '住宿', '其他'];

/** 时段中文。 */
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
  /** 展开记账面板的节点 key。 */
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [qty, setQty] = useState('1');
  const [unitPrice, setUnitPrice] = useState('');
  /** 记账分类（下拉，默认按节点预填，可改）。 */
  const [category, setCategory] = useState<ExpenseCategory>('其他');
  /** 备注（「其他情况」写这里，不是分类）。 */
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
      // 仅**设备本地看板 UI 状态**落盘（不含业务数据；业务数据一律走服务端）。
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
  const current = nodes.find((node) => node.key === currentKey) ?? nodes[0];

  /** 当前看的是哪一天。 */
  const dayNo = current?.day_no ?? nodes[0]?.day_no ?? 1;
  const day = trip.days.find((item) => item.day_no === dayNo);
  const dayNodes = useMemo(() => nodes.filter((node) => node.day_no === dayNo), [nodes, dayNo]);

  /** 跳到某个节点（只挪定位，不改行程数据）。 */
  const jumpTo = (node: LiveNode): void => {
    setState((prev) => ({ ...prev, current: node.key }));
    setOpenKey(null);
    setMessage(null);
  };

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

  /** 时段分组（含「未归到时段」的兜底组）。 */
  const groups = useMemo(() => {
    const list = LIVE_SLOT_ORDER.map((slot) => ({
      slot,
      label: SLOT_TEXT[slot],
      nodes: dayNodes.filter((node) => node.slot === slot),
    }));
    const loose = dayNodes.filter((node) => node.slot === undefined);
    if (loose.length > 0) {
      list.push({ slot: 'evening' as LiveSlot, label: '当天其他', nodes: loose });
    }
    return list;
  }, [dayNodes]);

  /** 跳到某一天：把定位挪到那天第一个节点（只改定位，不改任何行程数据）。 */
  const jumpToDay = (target: number): void => {
    const first = nodes.find((node) => node.day_no === target);
    if (!first) return;
    jumpTo(first);
  };

  /** 打开/收起某一条的记账面板。 */
  const togglePanel = (node: LiveNode): void => {
    const next = openKey === node.key ? null : node.key;
    setOpenKey(next);
    setAmount('');
    setQty('1');
    setUnitPrice('');
    setNote('');
    // 分类按节点预填（交通→交通、景点→门票、餐食→餐饮），用户随时可改
    setCategory(node.category ?? '其他');
    setMessage(null);
    setState((prev) => ({ ...prev, current: node.key }));
  };

  /**
   * 记一笔。
   *
   * 分类优先级：选了「其他」→ 其他；否则用节点自带分类（餐饮/交通/门票）。
   * 备注写成 `[节点key] D2 上午 … · 地铁`：前缀让看板能把钱归到具体那一条，
   * 后面是人能看懂的描述（事后只看金额根本想不起来这笔是什么）。
   */
  const quickRecord = async (node: LiveNode): Promise<void> => {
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
    const mode = state.modes[node.key];
    const other = state.others[node.key] ?? '';
    // 「其他」是**出行方式的补充**，不是分类；分类由下拉决定
    const way = mode === '其他' ? other.trim() || '其他' : mode;
    const parts = [`[${node.key}]`, `D${node.day_no} ${node.label}`, node.text];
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
          这个计划还没有可执行的行程。导入 AI 生成的 HTML 后，这里会按天展开，随时记账。
        </div>
      </div>
    );
  }

  /** 渲染一条（交通 / 景点 / 安排）。 */
  const renderRow = (node: LiveNode): JSX.Element => {
    const spend = byNode.get(node.key) ?? ZERO;
    const open = openKey === node.key;
    const mode = state.modes[node.key];
    const skipped = state.skipped[node.key] === true;
    const active = current?.key === node.key;
    const className = [
      'ta-board__row',
      open ? 'ta-board__row--open' : '',
      active ? 'ta-board__row--current' : '',
    ]
      .filter((item) => item !== '')
      .join(' ');
    return (
      <li key={node.key} className={className} data-live-node={node.key}>
        <div className="ta-board__rowhead">
          <span className={`ta-board__kind ta-board__kind--${node.kind}`}>
            {node.kind === 'segment' ? (mode ?? node.label) : KIND_TEXT[node.kind]}
          </span>
          <span className="ta-board__text">
            {node.text}
            {skipped ? <em className="ta-board__skipped">已跳过</em> : null}
          </span>
          {spend.count > 0 ? (
            <span className="ta-board__spend">
              {spend.count} 笔 · {money(spend.cents)}
            </span>
          ) : null}
          <button type="button" className="ta-board__act" onClick={() => togglePanel(node)}>
            {open ? '收起' : '记一笔'}
          </button>
        </div>

        {node.detail && node.detail.length > 0 ? (
          <ul className="ta-board__detail">
            {node.detail.map((line, index) => (
              <li key={`${node.key}-d${index}`}>{line}</li>
            ))}
          </ul>
        ) : null}

        {open ? (
          <div className="ta-board__panel">
            {node.modes && node.modes.length > 0 ? (
              <>
                <div className="ta-eyebrow" style={{ marginBottom: 6 }}>
                  这一步怎么走
                </div>
                <div className="ta-row" style={{ marginBottom: 8 }}>
                  {node.modes.map((item) => (
                    <button
                      key={item}
                      type="button"
                      className={mode === item ? 'ta-board__chip ta-board__chip--on' : 'ta-board__chip'}
                      onClick={() =>
                        setState((prev) => ({
                          ...prev,
                          modes: { ...prev.modes, [node.key]: item },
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
                    value={state.others[node.key] ?? ''}
                    onChange={(event) => {
                      const value = event.target.value;
                      setState((prev) => ({
                        ...prev,
                        others: { ...prev.others, [node.key]: value },
                      }));
                    }}
                    style={{ marginBottom: 8 }}
                  />
                ) : null}
              </>
            ) : null}

            {node.kind === 'spot' ? (
              <button
                type="button"
                className={skipped ? 'ta-board__chip ta-board__chip--on' : 'ta-board__chip'}
                onClick={() =>
                  setState((prev) => ({
                    ...prev,
                    skipped: { ...prev.skipped, [node.key]: !skipped },
                  }))
                }
                style={{ marginBottom: 8 }}
              >
                {skipped ? '取消跳过' : '这个景点跳过'}
              </button>
            ) : null}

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
                    if (event.key === 'Enter') void quickRecord(node);
                  }}
                />
              </label>
              <label className="ta-board__field">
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
              <Button size="small" variant="contained" disabled={busy} onClick={() => void quickRecord(node)}>
                {busy ? '记录中…' : '记一笔'}
              </Button>
            </div>

            {/* 「其他情况」= 备注，不是分类；分类由上面的下拉决定 */}
            <input
              className="ta-board__input"
              placeholder="备注（可选）：有额外情况就写在这里，例如「机场大巴 25 元」「临时改吃隔壁」"
              value={note}
              onChange={(event) => setNote(event.target.value)}
              style={{ marginTop: 8, width: '100%' }}
            />
            <p className="ta-muted ta-small" style={{ marginTop: 6 }}>
              付款人默认自己，支付方式默认「未指定」，参与者默认全体；填了单价就按「数量 × 单价」记。
            </p>
            {message ? (
              <p className="ta-small" style={{ marginTop: 4, color: 'var(--accent)' }}>
                {message}
              </p>
            ) : null}
          </div>
        ) : null}
      </li>
    );
  };

  return (
    <div className="ta-board">
      {/* 顶部：日期切换 + 当天小计 */}
      <div className="ta-board__head">
        <div className="ta-row" style={{ gap: 4, flexWrap: 'wrap' }}>
          {trip.days.map((item) => (
            <button
              key={item.day_no}
              type="button"
              className={item.day_no === dayNo ? 'ta-board__chip ta-board__chip--on' : 'ta-board__chip'}
              onClick={() => jumpToDay(item.day_no)}
            >
              D{item.day_no}
            </button>
          ))}
        </div>
        <div style={{ flex: 1 }} />
        <span className="ta-board__total">
          当天共 {dayTotal.count} 笔 · {money(dayTotal.cents)}
        </span>
      </div>

      <div className="ta-board__title">
        <b>
          第 {dayNo} 天{day?.date ? ` · ${day.date}` : ''}
        </b>
        <span className="ta-muted ta-small">{day?.title ?? ''}</span>
      </div>

      {/* Web 端完整展开当天的所有时段节点，不提供上一个 / 下一个切换。 */}


      {day?.note ? (
        <div className="ta-notice ta-notice--info" style={{ margin: '0 0 10px' }}>
          {day.note}
        </div>
      ) : null}

      {groups.map((group) => {
        const items = group.nodes;
        if (items.length === 0) return null;
        const mealNodes = items.filter((node) => node.kind === 'meal');
        const slotNodes = items.filter((node) => node.kind === 'slot');
        const segments = items.filter((node) => node.kind === 'segment');
        const spots = items.filter((node) => node.kind === 'spot');
        const groupSpend = items.reduce<Spend>(
          (acc, node) => {
            const spend = byNode.get(node.key) ?? ZERO;
            return { count: acc.count + spend.count, cents: acc.cents + spend.cents };
          },
          { count: 0, cents: 0 },
        );
        return (
          <section key={`${group.slot}-${group.label}`} className="ta-board__group">
            <div className="ta-board__grouphead">
              <span className="ta-board__slot">{group.label}</span>
              {groupSpend.count > 0 ? (
                <span className="ta-board__spend">
                  {groupSpend.count} 笔 · {money(groupSpend.cents)}
                </span>
              ) : null}
            </div>

            {/* 时段正文（餐食或安排）*/}
            {[...mealNodes, ...slotNodes].map((node) => (
              <div
                key={node.key}
                className={
                  current?.key === node.key
                    ? 'ta-board__lead ta-board__lead--current'
                    : 'ta-board__lead'
                }
                data-live-node={node.key}
              >
                <span className="ta-board__leadtext">{node.text}</span>
                {(byNode.get(node.key)?.count ?? 0) > 0 ? (
                  <span className="ta-board__spend">
                    {byNode.get(node.key)?.count} 笔 · {money(byNode.get(node.key)?.cents ?? 0)}
                  </span>
                ) : null}
                <button
                  type="button"
                  className="ta-board__act"
                  onClick={() => togglePanel(node)}
                >
                  {openKey === node.key ? '收起' : '记一笔'}
                </button>
              </div>
            ))}
            {[...mealNodes, ...slotNodes].map((node) => (openKey === node.key ? renderRow(node) : null))}

            {/* 交通 / 景点：分类 + 逐条 */}
            {segments.length > 0 ? (
              <>
                <div className="ta-board__cat">交通 · {segments.length} 段</div>
                <ul className="ta-board__list">{segments.map((node) => renderRow(node))}</ul>
              </>
            ) : null}
            {spots.length > 0 ? (
              <>
                <div className="ta-board__cat">景点 · {spots.length} 处</div>
                <ul className="ta-board__list">{spots.map((node) => renderRow(node))}</ul>
              </>
            ) : null}
          </section>
        );
      })}
    </div>
  );
}

export default LiveTripPage;
