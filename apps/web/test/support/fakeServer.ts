/**
 * 测试用假服务端（内存 REST，纯 `fetch` 桩）。
 * ---------------------------------------------------------------
 * - 拦截 `globalThis.fetch`，按**服务端 wire 形状**返回（`.strict()` 字段名、
 *   金额分/元、`is_active`、成员 `is_me`、嵌套错误 `{ error: { code, message } }`）；
 * - 不引入 MSW 等新依赖；
 * - 用例显式 `fakeServer.install()`；`test/setup.ts` 每例后 `uninstall()`。
 *
 * 覆盖：health / auth / me / plans(P01-P06,M06) / itinerary(I01-I03) / members /
 * expenses / share-links / public / admin / drafts。
 */

import { avgOf } from '@tripatlas/shared/money';

/* ── 状态类型（服务端行 / 视图） ───────────────────────────────── */

export interface FakeUser {
  id: string;
  email: string;
  display_name: string;
  platform_role: 'user' | 'super_admin';
  status: 'active' | 'banned';
  created_at: string;
  banned_until?: string;
  last_login_at?: string;
}

export interface FakeMember {
  id: string;
  plan_id: string;
  user_id: string;
  display_name: string;
  role: 'owner' | 'admin' | 'participant';
  avatar?: string;
  contact: 'phone' | 'email' | 'none';
  contact_value?: string;
  joined_at: string;
  status: 'active' | 'exited';
  seq: number;
}

export interface FakePlan {
  id: string;
  owner_user_id: string;
  name: string;
  subtitle?: string;
  origin: string;
  destinations: string[];
  headcount: number;
  start_date?: string;
  end_date?: string;
  budget_low_cents?: number;
  budget_high_cents?: number;
  notes?: string;
  preferences: { tags?: string[]; accommodation_standard?: string; member_roles?: string[] };
  revision: number;
  status: 'active' | 'archived';
  created_at: string;
  updated_at: string;
  deleted_at?: string;
}

export interface FakeVersion {
  id: string;
  plan_id: string;
  version_no: number;
  source: 'manual' | 'import' | 'legacy' | 'ai' | 'restore';
  import_level?: 'L0' | 'L1' | 'L2';
  note?: string;
  fingerprint: string;
  contract_version: string;
  renderer_version: string;
  is_active: boolean;
  created_by?: string | null;
  created_at: string;
  data: Record<string, unknown>;
  phases: unknown[];
}

export interface FakeExpense {
  id: string;
  plan_id: string;
  occurred_on: string;
  phase_id?: string;
  phase_auto: boolean;
  category: string;
  payment_method: string;
  payer_id: string;
  amount: number;
  amount_cny: number;
  currency: string;
  fx_rate?: number;
  unit_basis: string;
  unit_price?: number;
  quantity?: number;
  split_mode: string;
  participants: string[];
  shares: Record<string, number>;
  note?: string;
  receipts: string[];
  related_expense_id?: string;
  revision: number;
  deleted_at?: string;
  created_at: string;
  updated_at: string;
}

export interface FakeShareLink {
  id: string;
  plan_id: string;
  token: string;
  include_budget: boolean;
  show_members: boolean;
  include_notes: boolean;
  expires_at?: string;
  has_password: boolean;
  password?: string;
  max_views?: number;
  view_count: number;
  revoked: boolean;
  created_at: string;
  revoked_at?: string;
  mode: 'latest' | 'frozen';
  frozen_version_id?: string | null;
  show_map: boolean;
}

export interface FakeDraft {
  id: string;
  plan_id: string;
  base_version_no: number;
  status: 'pending' | 'adopted' | 'rejected' | 'expired';
  source_channel: string;
  created_at: string;
  expires_at: string;
  expired: boolean;
  adopted_version_id: string | null;
  payload: Record<string, unknown>;
  issues: Array<{ code: string; message: string; fields?: string[] }>;
  reply: string | null;
  created_by: string | null;
}

/** 被拦截请求记录（供断言）。 */
export interface RecordedRequest {
  method: string;
  path: string;
  body: unknown;
  query: Record<string, string>;
  auth: string | null;
}

/** seed 入参（允许只给部分集合）。 */
export interface SeedInput {
  users?: FakeUser[];
  members?: FakeMember[];
  plans?: FakePlan[];
  versions?: FakeVersion[];
  expenses?: FakeExpense[];
  shareLinks?: FakeShareLink[];
  invitations?: Array<{ id?: string; plan_id: string; role: string; token: string; expires_at: string }>;
  drafts?: FakeDraft[];
}

/* ── 内部状态 ─────────────────────────────────────────────────── */

interface FailRule {
  matcher: (req: { method: string; path: string }) => boolean;
  status: number;
  code: string;
  message: string;
}

const state = {
  users: [] as FakeUser[],
  members: [] as FakeMember[],
  plans: [] as FakePlan[],
  versions: [] as FakeVersion[],
  expenses: [] as FakeExpense[],
  shareLinks: [] as FakeShareLink[],
  invitations: [] as Array<{ id: string; plan_id: string; role: string; token: string; expires_at: string }>,
  drafts: [] as FakeDraft[],
  tokens: new Map<string, string>(),
  requests: [] as RecordedRequest[],
  offline: false,
  failNext: [] as FailRule[],
};

let savedFetch: typeof globalThis.fetch | null = null;
let seq = 0;

/** 生成稳定自增 id。 */
function nextId(prefix: string): string {
  seq += 1;
  return `${prefix}_${seq}`;
}

/** 当前 ISO 时间。 */
function now(): string {
  return new Date().toISOString();
}

/* ── 响应工具 ─────────────────────────────────────────────────── */

/** 200/201 JSON 响应。 */
function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

/** 服务端嵌套错误响应 `{ error: { code, message, details, request_id } }`。 */
function errorRes(status: number, code: string, message: string, details: unknown = {}): Response {
  return json({ error: { code, message, details, request_id: 'test' } }, status);
}

/** 无内容响应。 */
function noContent(): Response {
  return new Response(null, { status: 204 });
}

/* ── wire 映射（行 → 服务端视图） ──────────────────────────────── */

/** 由 token 解析当前用户 id。 */
function userFromAuth(auth: string | null): string | null {
  if (!auth) return null;
  const token = auth.replace(/^Bearer\s+/i, '');
  return state.tokens.get(token) ?? null;
}

/** 当前用户在某计划内的成员（active）。 */
function memberOf(planId: string, userId: string | null): FakeMember | undefined {
  if (!userId) return undefined;
  return state.members.find((m) => m.plan_id === planId && m.user_id === userId && m.status === 'active');
}

/** 计划的生效版本。 */
function activeVersion(planId: string): FakeVersion | undefined {
  return state.versions.find((v) => v.plan_id === planId && v.is_active);
}

/** 成员视图。 */
function memberView(m: FakeMember, selfId: string | null): Record<string, unknown> {
  const isMe = m.id === selfId;
  return {
    id: m.id,
    plan_id: m.plan_id,
    display_name: m.display_name,
    role: m.role,
    avatar: m.avatar ?? null,
    contact: m.contact,
    contact_value: m.contact_value ?? null,
    joined_at: m.joined_at,
    status: m.status,
    seq: m.seq,
    is_me: isMe,
  };
}

/** 版本摘要（I01 versions / active）。 */
function versionSummary(v: FakeVersion): Record<string, unknown> {
  return {
    id: v.id,
    version_no: v.version_no,
    source: v.source,
    import_level: v.import_level ?? null,
    note: v.note ?? null,
    fingerprint: v.fingerprint,
    contract_version: v.contract_version,
    renderer_version: v.renderer_version,
    is_active: v.is_active,
    created_by: v.created_by ?? null,
    created_at: v.created_at,
  };
}

/** 版本详情（I02 / I03）。 */
function versionDetail(v: FakeVersion): Record<string, unknown> {
  return { ...versionSummary(v), data: v.data, phases: v.phases, import_report: {} };
}

/** 计划详情视图（PlanView）。 */
function planView(plan: FakePlan, userId: string | null): Record<string, unknown> {
  const mine = memberOf(plan.id, userId);
  const memberCount = state.members.filter((m) => m.plan_id === plan.id && m.status === 'active').length;
  return {
    id: plan.id,
    name: plan.name,
    subtitle: plan.subtitle ?? null,
    origin: plan.origin,
    destinations: plan.destinations,
    headcount: plan.headcount,
    headcount_pending: 0,
    start_date: plan.start_date ?? null,
    end_date: plan.end_date ?? null,
    days: null,
    budget_low_cents: plan.budget_low_cents ?? null,
    budget_high_cents: plan.budget_high_cents ?? null,
    currency: 'CNY',
    roles: [],
    preferences: plan.preferences ?? {},
    must_visit: [],
    avoid: [],
    special_needs: null,
    notes: plan.notes ?? null,
    active_version_id: activeVersion(plan.id)?.id ?? null,
    status: plan.status,
    revision: plan.revision,
    member_count: memberCount,
    created_at: plan.created_at,
    updated_at: plan.updated_at,
    deleted_at: plan.deleted_at ?? null,
    my_role: mine?.role ?? null,
  };
}

/** 计划摘要视图（P01）。 */
function planSummary(plan: FakePlan, userId: string | null): Record<string, unknown> {
  const mine = memberOf(plan.id, userId);
  const versions = state.versions.filter((v) => v.plan_id === plan.id);
  const active = activeVersion(plan.id);
  const latestNo = versions.reduce((max, v) => Math.max(max, v.version_no), 0);
  // 支出：participant 只统计自己付款或参与的。
  const restrictId = mine?.role === 'participant' ? mine.id : null;
  const expenseTotal = state.expenses
    .filter((e) => e.plan_id === plan.id && !e.deleted_at)
    .filter((e) => !restrictId || e.payer_id === restrictId || e.participants.includes(restrictId))
    .reduce((sum, e) => sum + e.amount, 0);
  const budgetItems = (active?.data['budget_items'] as Array<{ low?: number; high?: number }> | undefined) ?? [];
  const validBudget = budgetItems.filter((i) => typeof i.low === 'number' && typeof i.high === 'number');
  // 团队合计均价 avgOf(Σlow, Σhigh)，**与人数无关**（人数只影响 per_person）——
  // 与服务端 `summarizeEstimateYuan`（`summarizeBudget(...).avg`）同口径。
  const totalLow = validBudget.reduce((s, i) => s + (i.low ?? 0), 0);
  const totalHigh = validBudget.reduce((s, i) => s + (i.high ?? 0), 0);
  const budgetEstimate = validBudget.length ? avgOf(totalLow, totalHigh) : 0;
  return {
    id: plan.id,
    name: plan.name,
    subtitle: plan.subtitle ?? null,
    origin: plan.origin,
    destinations: plan.destinations,
    start_date: plan.start_date ?? null,
    end_date: plan.end_date ?? null,
    days: null,
    headcount: plan.headcount,
    member_count: state.members.filter((m) => m.plan_id === plan.id && m.status === 'active').length,
    active_version_id: active?.id ?? null,
    status: plan.status,
    revision: plan.revision,
    created_at: plan.created_at,
    updated_at: plan.updated_at,
    my_role: mine?.role ?? 'participant',
    budget_low_cents: plan.budget_low_cents ?? null,
    budget_high_cents: plan.budget_high_cents ?? null,
    latest_version_no: latestNo,
    itinerary_version_count: versions.length,
    expense_total_cents: expenseTotal,
    budget_estimate_yuan: budgetEstimate,
  };
}

/** 分享链接元信息视图。 */
function shareLinkView(link: FakeShareLink): Record<string, unknown> {
  return {
    id: link.id,
    plan_id: link.plan_id,
    token: link.token,
    include_budget: link.include_budget,
    show_members: link.show_members,
    include_notes: link.include_notes,
    expires_at: link.expires_at ?? null,
    has_password: link.has_password,
    max_views: link.max_views ?? null,
    view_count: link.view_count,
    revoked: link.revoked,
    created_at: link.created_at,
    revoked_at: link.revoked_at ?? null,
    mode: link.mode,
    frozen_version_id: link.frozen_version_id ?? null,
    show_map: link.show_map,
  };
}

/** 公开分享 DTO（物理隔离：仅行程域）。 */
function publicDto(plan: FakePlan, link: FakeShareLink): Record<string, unknown> {
  const frozen = link.mode === 'frozen' && link.frozen_version_id
    ? state.versions.find((v) => v.id === link.frozen_version_id)
    : undefined;
  const v = frozen ?? activeVersion(plan.id) ?? state.versions.find((x) => x.plan_id === plan.id);
  const trip = (v?.data ?? {}) as Record<string, unknown>;
  const meta = (trip['meta'] as Record<string, unknown>) ?? {};
  const includeNotes = link.include_notes;
  const stripNote = <T extends Record<string, unknown>>(arr: T[]): T[] =>
    includeNotes ? arr : arr.map((item) => {
      const copy = { ...item };
      delete copy['note'];
      return copy;
    });
  const days = Array.isArray(trip['days']) ? (trip['days'] as Array<Record<string, unknown>>) : [];
  const budget = Array.isArray(trip['budget_items'])
    ? (trip['budget_items'] as Array<Record<string, unknown>>)
    : [];
  const dto: Record<string, unknown> = {
    plan_public: {
      title: (trip['title'] as string) ?? plan.name,
      subtitle: (trip['subtitle'] as string) ?? '',
      meta: {
        headcount: (meta['travelers'] as number) ?? plan.headcount,
        origin: (meta['origin'] as string) ?? plan.origin,
        destinations: (meta['destinations'] as string[]) ?? plan.destinations,
        ...(typeof meta['date_from'] === 'string' ? { start_date: meta['date_from'] } : {}),
        ...(typeof meta['date_to'] === 'string' ? { end_date: meta['date_to'] } : {}),
        days: (meta['days'] as number) ?? days.length,
        nights: (meta['nights'] as number) ?? Math.max(0, days.length - 1),
      },
      ...(link.show_members
        ? {
            members: state.members
              .filter((m) => m.plan_id === plan.id && m.status === 'active')
              .map((m) => ({ display_name: m.display_name })),
          }
        : {}),
    },
    itinerary: {
      contract_version: (trip['contract_version'] as string) ?? '1.0',
      renderer_version: (trip['renderer_version'] as string) ?? '1.0',
      title: (trip['title'] as string) ?? plan.name,
      subtitle: (trip['subtitle'] as string) ?? '',
      meta: trip['meta'] ?? {},
      overview: trip['overview'] ?? { kpis: [], route: [], decisions: [] },
      stays: trip['stays'] ?? [],
      reminders: trip['reminders'] ?? [],
      days: stripNote(days),
      places: trip['places'] ?? [],
      place_infos: trip['place_infos'] ?? {},
      ratings: trip['ratings'] ?? {},
      meals: trip['meals'] ?? {},
      segments: trip['segments'] ?? [],
      transit_details: trip['transit_details'] ?? {},
      phases: v?.phases ?? [],
    },
    public_meta: {
      share_id: link.id,
      generated_at: now(),
      includes_budget: link.include_budget,
      show_members: link.show_members,
      include_notes: includeNotes,
      show_map: link.show_map,
      renderer_version: (trip['renderer_version'] as string) ?? '1.0',
      contract_version: (trip['contract_version'] as string) ?? '1.0',
      read_only: true,
    },
  };
  if (link.include_budget) dto['budget_items'] = stripNote(budget);
  return dto;
}

/** 账单视图。 */
function expenseView(e: FakeExpense): Record<string, unknown> {
  return { ...e };
}

/** 草稿视图。 */
function draftView(d: FakeDraft): Record<string, unknown> {
  return {
    id: d.id,
    plan_id: d.plan_id,
    base_version_no: d.base_version_no,
    status: d.status,
    source_channel: d.source_channel,
    created_at: d.created_at,
    expires_at: d.expires_at,
    expired: d.expired,
    adopted_version_id: d.adopted_version_id,
    payload: d.payload,
    issues: d.issues,
    reply: d.reply,
    created_by: d.created_by,
    conflict: null,
    impact: { summary: '', days: [], budget_changed: false },
  };
}

/* ── 路由 ─────────────────────────────────────────────────────── */

interface Ctx {
  method: string;
  path: string;
  query: Record<string, string>;
  body: Record<string, unknown>;
  userId: string | null;
  auth: string | null;
}

/** 从请求体里读字符串数组。 */
function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

/** 主路由：返回 Response。 */
async function route(ctx: Ctx): Promise<Response> {
  const { method, path, body, userId } = ctx;

  // 健康检查
  if (path === '/api/health' && method === 'GET') return json({ status: 'ok' });

  // ── 认证 ──
  if (path === '/api/auth/register' && method === 'POST') {
    const email = String(body['email'] ?? '');
    if (state.users.some((u) => u.email === email)) {
      return errorRes(409, 'EMAIL_TAKEN', '该邮箱已被注册');
    }
    const user: FakeUser = {
      id: nextId('u'),
      email,
      display_name: String(body['display_name'] ?? ''),
      platform_role: 'user',
      status: 'active',
      created_at: now(),
    };
    state.users.push(user);
    const token = `tok_${user.id}`;
    state.tokens.set(token, user.id);
    return json({ token, user }, 201);
  }
  if (path === '/api/auth/login' && method === 'POST') {
    const user = state.users.find((u) => u.email === String(body['email'] ?? ''));
    if (!user) return errorRes(401, 'INVALID_CREDENTIALS', '邮箱或密码不正确');
    const token = `tok_${user.id}`;
    state.tokens.set(token, user.id);
    return json({ token, user });
  }
  if (path === '/api/auth/logout' && method === 'POST') {
    if (ctx.auth) state.tokens.delete(ctx.auth.replace(/^Bearer\s+/i, ''));
    return noContent();
  }
  if (path === '/api/me' && method === 'GET') {
    if (!userId) return errorRes(401, 'UNAUTHORIZED', '未登录');
    const user = state.users.find((u) => u.id === userId);
    if (!user) return errorRes(401, 'UNAUTHORIZED', '未登录');
    const memberships = state.members.filter((m) => m.user_id === userId);
    return json({ user, memberships });
  }

  // ── 平台管理 ──
  if (path.startsWith('/api/admin/')) {
    const user = state.users.find((u) => u.id === userId);
    if (!user || user.platform_role !== 'super_admin') {
      return errorRes(403, 'FORBIDDEN', '普通用户无权访问平台管理接口');
    }
    return adminRoute(ctx);
  }

  // ── 草稿（采纳/打回不依赖 planId 前缀） ──
  const draftAdopt = /^\/api\/drafts\/([^/]+)\/adopt$/.exec(path);
  if (draftAdopt && method === 'POST') return adoptDraft(draftAdopt[1]!);
  const draftReject = /^\/api\/drafts\/([^/]+)\/reject$/.exec(path);
  if (draftReject && method === 'POST') {
    const d = state.drafts.find((x) => x.id === draftReject[1]);
    if (!d) return errorRes(404, 'NOT_FOUND', '草稿不存在');
    d.status = 'rejected';
    d.reply = typeof body['reply'] === 'string' ? body['reply'] : null;
    return json(draftView(d));
  }
  const draftGet = /^\/api\/drafts\/([^/]+)$/.exec(path);
  if (draftGet && method === 'GET') {
    const d = state.drafts.find((x) => x.id === draftGet[1]);
    if (!d) return errorRes(404, 'NOT_FOUND', '草稿不存在');
    return json(draftView(d));
  }

  // ── 公开分享（匿名） ──
  const pub = /^\/api\/public\/plans\/([^/]+)$/.exec(path);
  if (pub && method === 'GET') {
    const link = state.shareLinks.find((l) => l.token === pub[1]);
    if (!link) return errorRes(404, 'NOT_FOUND', '分享链接不存在');
    if (link.revoked) return errorRes(410, 'LINK_REVOKED', '分享链接已撤销');
    if (link.expires_at && new Date(link.expires_at).getTime() < Date.now()) {
      return errorRes(410, 'LINK_EXPIRED', '分享链接已过期');
    }
    if (link.has_password) {
      const pwd = ctx.query['_pwd'];
      if (pwd !== link.password) return errorRes(401, 'PASSWORD_REQUIRED', '该链接需要访问密码');
    }
    const plan = state.plans.find((p) => p.id === link.plan_id);
    if (!plan) return errorRes(404, 'NOT_FOUND', '计划不存在');
    link.view_count += 1;
    return json(publicDto(plan, link));
  }

  // ── 计划域（以下需登录） ──
  if (!userId) return errorRes(401, 'UNAUTHORIZED', '未登录');

  if (path === '/api/plans' && method === 'GET') {
    const mine = state.members.filter((m) => m.user_id === userId && m.status === 'active').map((m) => m.plan_id);
    const list = state.plans
      .filter((p) => !p.deleted_at && (mine.includes(p.id) || p.owner_user_id === userId))
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .map((p) => planSummary(p, userId));
    return json(list);
  }
  if (path === '/api/plans' && method === 'POST') {
    const created = createPlan(body, userId);
    return json(created, 201);
  }

  const planRestore = /^\/api\/plans\/([^/]+)\/restore$/.exec(path);
  if (planRestore && method === 'POST') {
    const plan = state.plans.find((p) => p.id === planRestore[1]);
    if (!plan) return errorRes(404, 'NOT_FOUND', '计划不存在');
    delete plan.deleted_at;
    plan.updated_at = now();
    return json(planView(plan, userId));
  }
  const planTransfer = /^\/api\/plans\/([^/]+)\/transfer-ownership$/.exec(path);
  if (planTransfer && method === 'POST') {
    const plan = state.plans.find((p) => p.id === planTransfer[1]);
    if (!plan) return errorRes(404, 'NOT_FOUND', '计划不存在');
    const target = state.members.find((m) => m.id === String(body['to_member_id'] ?? ''));
    if (!target) return errorRes(404, 'NOT_FOUND', '目标成员不存在');
    const owner = state.members.find((m) => m.plan_id === plan.id && m.role === 'owner');
    if (owner) owner.role = 'admin';
    target.role = 'owner';
    plan.owner_user_id = target.user_id;
    plan.updated_at = now();
    return json(planView(plan, userId));
  }

  // 草稿创建（plan 域）
  const draftsCreate = /^\/api\/plans\/([^/]+)\/drafts$/.exec(path);
  if (draftsCreate && method === 'POST') return createDraft(draftsCreate[1]!, body, userId);

  // 行程
  const itin = /^\/api\/plans\/([^/]+)\/itinerary$/.exec(path);
  if (itin && method === 'GET') {
    const planId = itin[1]!;
    const versions = state.versions.filter((v) => v.plan_id === planId).sort((a, b) => b.version_no - a.version_no);
    const active = versions.find((v) => v.is_active);
    return json({
      versions: versions.map(versionSummary),
      active: active ? versionSummary(active) : null,
      data: active?.data ?? null,
      phases: active?.phases ?? [],
    });
  }
  const itinVersion = /^\/api\/plans\/([^/]+)\/itinerary\/versions\/([^/]+)$/.exec(path);
  if (itinVersion && method === 'GET') {
    const v = state.versions.find((x) => x.plan_id === itinVersion[1] && x.id === itinVersion[2]);
    if (!v) return errorRes(404, 'NOT_FOUND', '行程版本不存在');
    return json(versionDetail(v));
  }
  if (itinVersion && method === 'DELETE') {
    const idx = state.versions.findIndex((x) => x.plan_id === itinVersion[1] && x.id === itinVersion[2]);
    if (idx >= 0) state.versions.splice(idx, 1);
    return noContent();
  }
  const itinCreate = /^\/api\/plans\/([^/]+)\/itinerary\/versions$/.exec(path);
  if (itinCreate && method === 'POST') return createVersion(itinCreate[1]!, body, userId);
  const phasesPut = /^\/api\/plans\/([^/]+)\/phases$/.exec(path);
  if (phasesPut && method === 'PUT') return json(Array.isArray(body['phases']) ? body['phases'] : []);

  // 成员
  const membersList = /^\/api\/plans\/([^/]+)\/members$/.exec(path);
  if (membersList && method === 'GET') {
    const planId = membersList[1]!;
    const selfMember = memberOf(planId, userId);
    const rows = state.members
      .filter((m) => m.plan_id === planId)
      .sort((a, b) => (a.role === 'owner' ? -1 : b.role === 'owner' ? 1 : a.seq - b.seq));
    return json(rows.map((m) => memberView(m, selfMember?.id ?? null)));
  }
  const inviteCreate = /^\/api\/plans\/([^/]+)\/members\/invitations$/.exec(path);
  if (inviteCreate && method === 'POST') {
    const token = `inv_${nextId('t')}`;
    const inv = {
      id: nextId('inv'),
      plan_id: inviteCreate[1]!,
      role: String(body['role'] ?? 'participant'),
      token,
      expires_at: new Date(Date.now() + 86400000).toISOString(),
    };
    state.invitations.push(inv);
    return json({ id: inv.id, token, url: `/invite/${token}`, expires_at: inv.expires_at }, 201);
  }
  const memberPatch = /^\/api\/plans\/([^/]+)\/members\/([^/]+)$/.exec(path);
  if (memberPatch && method === 'PATCH') {
    const m = state.members.find((x) => x.plan_id === memberPatch[1] && x.id === memberPatch[2]);
    if (!m) return errorRes(404, 'NOT_FOUND', '成员不存在');
    m.role = (body['role'] as FakeMember['role']) ?? m.role;
    return json(memberView(m, memberOf(m.plan_id, userId)?.id ?? null));
  }
  if (memberPatch && method === 'DELETE') {
    const m = state.members.find((x) => x.plan_id === memberPatch[1] && x.id === memberPatch[2]);
    if (m) m.status = 'exited';
    return noContent();
  }

  // 账单
  const expList = /^\/api\/plans\/([^/]+)\/expenses$/.exec(path);
  if (expList && method === 'GET') return json(listExpenses(expList[1]!, userId));
  if (expList && method === 'POST') return createExpense(expList[1]!, body);
  const expSummary = /^\/api\/plans\/([^/]+)\/expenses\/summary$/.exec(path);
  if (expSummary && method === 'GET') return json({ groups: [] });
  const expMine = /^\/api\/plans\/([^/]+)\/expenses\/mine$/.exec(path);
  if (expMine && method === 'GET') return json({ balances: [], my_expenses: [], to_pay: 0, to_receive: 0 });
  const settlement = /^\/api\/plans\/([^/]+)\/settlement$/.exec(path);
  if (settlement && method === 'GET') {
    return json({ balances: [], transfers: [], member_count: 0 });
  }
  const expRestore = /^\/api\/plans\/([^/]+)\/expenses\/([^/]+)\/restore$/.exec(path);
  if (expRestore && method === 'POST') {
    const e = state.expenses.find((x) => x.plan_id === expRestore[1] && x.id === expRestore[2]);
    if (!e) return errorRes(404, 'NOT_FOUND', '账单不存在');
    delete e.deleted_at;
    e.revision += 1;
    return json(expenseView(e));
  }
  const expItem = /^\/api\/plans\/([^/]+)\/expenses\/([^/]+)$/.exec(path);
  if (expItem && method === 'PATCH') {
    const e = state.expenses.find((x) => x.plan_id === expItem[1] && x.id === expItem[2]);
    if (!e) return errorRes(404, 'NOT_FOUND', '账单不存在');
    Object.assign(e, pickExpenseWrite(body), { revision: e.revision + 1, updated_at: now() });
    return json(expenseView(e));
  }
  if (expItem && method === 'DELETE') {
    const e = state.expenses.find((x) => x.plan_id === expItem[1] && x.id === expItem[2]);
    if (e) e.deleted_at = now();
    return noContent();
  }

  // 分享链接
  const shareList = /^\/api\/plans\/([^/]+)\/share-links$/.exec(path);
  if (shareList && method === 'GET') {
    const self = memberOf(shareList[1]!, userId);
    if (!self || (self.role !== 'owner' && self.role !== 'admin')) {
      return errorRes(403, 'FORBIDDEN', '无权管理分享链接');
    }
    return json(state.shareLinks.filter((l) => l.plan_id === shareList[1]).map(shareLinkView));
  }
  if (shareList && method === 'POST') {
    const self = memberOf(shareList[1]!, userId);
    if (!self || (self.role !== 'owner' && self.role !== 'admin')) {
      return errorRes(403, 'FORBIDDEN', '无权创建分享链接');
    }
    return createShareLink(shareList[1]!, body);
  }
  const shareRevoke = /^\/api\/plans\/([^/]+)\/share-links\/([^/]+)$/.exec(path);
  if (shareRevoke && method === 'DELETE') {
    const l = state.shareLinks.find((x) => x.plan_id === shareRevoke[1] && x.id === shareRevoke[2]);
    if (l) {
      l.revoked = true;
      l.revoked_at = now();
    }
    return noContent();
  }

  // 计划详情 / 更新 / 删除（放最后，避免吞掉子路由）
  const planItem = /^\/api\/plans\/([^/]+)$/.exec(path);
  if (planItem) {
    const plan = state.plans.find((p) => p.id === planItem[1]);
    if (!plan) return errorRes(404, 'NOT_FOUND', '计划不存在');
    if (method === 'GET') return json(planView(plan, userId));
    if (method === 'PATCH') {
      applyPlanPatch(plan, body);
      return json(planView(plan, userId));
    }
    if (method === 'DELETE') {
      plan.deleted_at = now();
      return noContent();
    }
  }

  return errorRes(404, 'NOT_FOUND', `接口不存在：${method} ${path}`);
}

/* ── 业务小工具 ───────────────────────────────────────────────── */

/** 从创建请求体落地一个计划 + owner 成员。 */
function createPlan(body: Record<string, unknown>, userId: string): Record<string, unknown> {
  const id = nextId('plan');
  const preferences = (body['preferences'] as FakePlan['preferences']) ?? {};
  const plan: FakePlan = {
    id,
    owner_user_id: userId,
    name: String(body['name'] ?? '未命名计划'),
    origin: String(body['origin'] ?? ''),
    destinations: asStringArray(body['destinations']),
    headcount: typeof body['headcount'] === 'number' ? body['headcount'] : 1,
    ...(typeof body['start_date'] === 'string' && body['start_date'] ? { start_date: body['start_date'] } : {}),
    ...(typeof body['end_date'] === 'string' && body['end_date'] ? { end_date: body['end_date'] } : {}),
    ...(typeof body['budget_low_cents'] === 'number' ? { budget_low_cents: body['budget_low_cents'] } : {}),
    ...(typeof body['budget_high_cents'] === 'number' ? { budget_high_cents: body['budget_high_cents'] } : {}),
    ...(typeof body['notes'] === 'string' ? { notes: body['notes'] } : {}),
    preferences,
    revision: 1,
    status: 'active',
    created_at: now(),
    updated_at: now(),
  };
  state.plans.push(plan);
  const user = state.users.find((u) => u.id === userId);
  state.members.push({
    id: nextId('mem'),
    plan_id: id,
    user_id: userId,
    display_name: user?.display_name ?? '我',
    role: 'owner',
    contact: 'none',
    joined_at: now(),
    status: 'active',
    seq: 1,
  });
  return planView(plan, userId);
}

/** 应用计划补丁（wire 字段名）。 */
function applyPlanPatch(plan: FakePlan, body: Record<string, unknown>): void {
  if (typeof body['name'] === 'string') plan.name = body['name'];
  if (typeof body['origin'] === 'string') plan.origin = body['origin'];
  if (Array.isArray(body['destinations'])) plan.destinations = asStringArray(body['destinations']);
  if (typeof body['headcount'] === 'number') plan.headcount = body['headcount'];
  if (typeof body['start_date'] === 'string') plan.start_date = body['start_date'];
  if (typeof body['end_date'] === 'string') plan.end_date = body['end_date'];
  if (typeof body['notes'] === 'string') plan.notes = body['notes'];
  if (typeof body['budget_low_cents'] === 'number') plan.budget_low_cents = body['budget_low_cents'];
  if (typeof body['budget_high_cents'] === 'number') plan.budget_high_cents = body['budget_high_cents'];
  if (body['preferences'] && typeof body['preferences'] === 'object') {
    plan.preferences = body['preferences'] as FakePlan['preferences'];
  }
  plan.revision += 1;
  plan.updated_at = now();
}

/** 新建行程版本（扁平 payload）。 */
function createVersion(planId: string, body: Record<string, unknown>, userId: string): Response {
  const plan = state.plans.find((p) => p.id === planId);
  if (!plan) return errorRes(404, 'NOT_FOUND', '计划不存在');
  const payload = (body['payload'] as Record<string, unknown>) ?? {};
  const maxNo = state.versions.filter((v) => v.plan_id === planId).reduce((m, v) => Math.max(m, v.version_no), 0);
  state.versions.filter((v) => v.plan_id === planId).forEach((v) => { v.is_active = false; });
  const created: FakeVersion = {
    id: nextId('itin'),
    plan_id: planId,
    version_no: maxNo + 1,
    source: (body['source'] as FakeVersion['source']) ?? 'import',
    ...(typeof body['import_level'] === 'string' ? { import_level: body['import_level'] as 'L0' | 'L1' | 'L2' } : {}),
    ...(typeof body['note'] === 'string' ? { note: body['note'] } : {}),
    fingerprint: `fp_${maxNo + 1}`,
    contract_version: String(payload['contract_version'] ?? '1.0'),
    renderer_version: String(payload['renderer_version'] ?? '1.0'),
    is_active: true,
    created_by: userId,
    created_at: now(),
    data: payload,
    phases: [],
  };
  state.versions.push(created);
  plan.updated_at = now();
  return json(versionDetail(created), 201);
}

/** 创建草稿。 */
function createDraft(planId: string, body: Record<string, unknown>, userId: string): Response {
  const active = activeVersion(planId);
  const draft: FakeDraft = {
    id: nextId('draft'),
    plan_id: planId,
    base_version_no: active?.version_no ?? 0,
    status: 'pending',
    source_channel: String(body['source_channel'] ?? 'inbox_text'),
    created_at: now(),
    expires_at: new Date(Date.now() + 30 * 86400000).toISOString(),
    expired: false,
    adopted_version_id: null,
    payload: (body['payload'] as Record<string, unknown>)['trip'] as Record<string, unknown> ?? {},
    issues: Array.isArray(body['issues']) ? (body['issues'] as FakeDraft['issues']) : [],
    reply: null,
    created_by: userId,
  };
  state.drafts.push(draft);
  return json(draftView(draft), 201);
}

/** 采纳草稿 → 落新版本（source=ai）。 */
function adoptDraft(draftId: string): Response {
  const d = state.drafts.find((x) => x.id === draftId);
  if (!d) return errorRes(404, 'NOT_FOUND', '草稿不存在');
  const plan = state.plans.find((p) => p.id === d.plan_id);
  if (!plan) return errorRes(404, 'NOT_FOUND', '计划不存在');
  const maxNo = state.versions.filter((v) => v.plan_id === d.plan_id).reduce((m, v) => Math.max(m, v.version_no), 0);
  state.versions.filter((v) => v.plan_id === d.plan_id).forEach((v) => { v.is_active = false; });
  const created: FakeVersion = {
    id: nextId('itin'),
    plan_id: d.plan_id,
    version_no: maxNo + 1,
    source: 'ai',
    fingerprint: `fp_${maxNo + 1}`,
    contract_version: '1.0',
    renderer_version: '1.0',
    is_active: true,
    created_by: d.created_by,
    created_at: now(),
    data: d.payload,
    phases: [],
  };
  state.versions.push(created);
  d.status = 'adopted';
  d.adopted_version_id = created.id;
  return json({ draft: draftView(d), version: versionDetail(created) });
}

/** 列出账单（participant 裁剪）。 */
function listExpenses(planId: string, userId: string): Record<string, unknown>[] {
  const self = memberOf(planId, userId);
  return state.expenses
    .filter((e) => e.plan_id === planId && !e.deleted_at)
    .filter((e) => {
      if (self?.role !== 'participant') return true;
      return e.payer_id === self.id || e.participants.includes(self.id);
    })
    .map(expenseView);
}

/** 账单写字段白名单。 */
function pickExpenseWrite(body: Record<string, unknown>): Partial<FakeExpense> {
  const out: Partial<FakeExpense> = {};
  const keys: Array<keyof FakeExpense> = [
    'occurred_on', 'phase_id', 'phase_auto', 'category', 'payment_method', 'payer_id',
    'amount', 'currency', 'fx_rate', 'unit_basis', 'unit_price', 'quantity', 'split_mode',
    'participants', 'shares', 'note', 'related_expense_id',
  ];
  for (const key of keys) {
    if (body[key] !== undefined) {
      (out as Record<string, unknown>)[key] = body[key];
    }
  }
  return out;
}

/** 创建账单。 */
function createExpense(planId: string, body: Record<string, unknown>): Response {
  const write = pickExpenseWrite(body);
  const amount = typeof write.amount === 'number' ? write.amount : 0;
  const expense: FakeExpense = {
    id: nextId('exp'),
    plan_id: planId,
    occurred_on: String(write.occurred_on ?? now().slice(0, 10)),
    ...(write.phase_id !== undefined ? { phase_id: write.phase_id } : {}),
    phase_auto: write.phase_auto ?? true,
    category: String(write.category ?? '其他'),
    payment_method: String(write.payment_method ?? '未指定'),
    payer_id: String(write.payer_id ?? ''),
    amount,
    amount_cny: amount,
    currency: String(write.currency ?? 'CNY'),
    ...(typeof write.fx_rate === 'number' ? { fx_rate: write.fx_rate } : {}),
    unit_basis: String(write.unit_basis ?? 'per_group'),
    ...(typeof write.unit_price === 'number' ? { unit_price: write.unit_price } : {}),
    ...(typeof write.quantity === 'number' ? { quantity: write.quantity } : {}),
    split_mode: String(write.split_mode ?? 'equal'),
    participants: Array.isArray(write.participants) ? write.participants : [],
    shares: (write.shares as Record<string, number>) ?? {},
    ...(typeof write.note === 'string' ? { note: write.note } : {}),
    receipts: [],
    ...(typeof write.related_expense_id === 'string' ? { related_expense_id: write.related_expense_id } : {}),
    revision: 1,
    created_at: now(),
    updated_at: now(),
  };
  state.expenses.push(expense);
  return json(expenseView(expense), 201);
}

/** 创建分享链接。 */
function createShareLink(planId: string, body: Record<string, unknown>): Response {
  const id = nextId('share');
  const token = `share_${id}`;
  const active = activeVersion(planId);
  const mode = body['mode'] === 'frozen' ? 'frozen' : 'latest';
  const link: FakeShareLink = {
    id,
    plan_id: planId,
    token,
    include_budget: body['include_budget'] !== false,
    show_members: body['show_members'] === true,
    include_notes: body['include_notes'] !== false,
    ...(typeof body['expires_at'] === 'string' ? { expires_at: body['expires_at'] } : {}),
    has_password: typeof body['password'] === 'string' && body['password'].length > 0,
    ...(typeof body['password'] === 'string' ? { password: body['password'] } : {}),
    ...(typeof body['max_views'] === 'number' ? { max_views: body['max_views'] } : {}),
    view_count: 0,
    revoked: false,
    created_at: now(),
    mode,
    frozen_version_id: mode === 'frozen' ? active?.id ?? null : null,
    show_map: body['show_map'] !== false,
  };
  state.shareLinks.push(link);
  return json(
    { id, token, url: `/s/${token}`, expires_at: link.expires_at ?? null },
    201,
  );
}

/** 平台管理子路由。 */
function adminRoute(ctx: Ctx): Response {
  const { method, path } = ctx;
  if (path === '/api/admin/plans' && method === 'GET') {
    const items = state.plans.map((p) => ({
      id: p.id,
      name: p.name,
      owner: { id: p.owner_user_id, display_name: state.users.find((u) => u.id === p.owner_user_id)?.display_name ?? '' },
      created_at: p.created_at,
      member_count: state.members.filter((m) => m.plan_id === p.id && m.status === 'active').length,
      itinerary_version_count: state.versions.filter((v) => v.plan_id === p.id).length,
      status: p.deleted_at ? 'archived' : 'active',
    }));
    return json({ items, total: items.length, page: 1, pageSize: 20 });
  }
  if (path === '/api/admin/users' && method === 'GET') {
    const items = state.users.map((u) => ({
      id: u.id,
      display_name: u.display_name,
      email_masked: u.email.replace(/^(.).*(@.*)$/, '$1***$2'),
      platform_role: u.platform_role,
      status: u.status,
      ...(u.banned_until ? { banned_until: u.banned_until } : {}),
      created_at: u.created_at,
      plan_count: 0,
    }));
    return json({ items, total: items.length, page: 1, pageSize: 20 });
  }
  if (path === '/api/admin/audit-logs' && method === 'GET') {
    return json({ items: [], total: 0, page: 1, pageSize: 20 });
  }
  const ban = /^\/api\/admin\/users\/([^/]+)\/ban$/.exec(path);
  if (ban && method === 'POST') {
    const u = state.users.find((x) => x.id === ban[1]);
    if (u) u.status = 'banned';
    return json({ id: ban[1], status: 'banned' });
  }
  const unban = /^\/api\/admin\/users\/([^/]+)\/unban$/.exec(path);
  if (unban && method === 'POST') {
    const u = state.users.find((x) => x.id === unban[1]);
    if (u) u.status = 'active';
    return json({ id: unban[1], status: 'active' });
  }
  const grant = /^\/api\/admin\/users\/([^/]+)\/grant-superadmin$/.exec(path);
  if (grant && method === 'POST') {
    const u = state.users.find((x) => x.id === grant[1]);
    if (u) u.platform_role = 'super_admin';
    return json({ id: grant[1], platform_role: 'super_admin' });
  }
  const revoke = /^\/api\/admin\/users\/([^/]+)\/revoke-superadmin$/.exec(path);
  if (revoke && method === 'POST') {
    const u = state.users.find((x) => x.id === revoke[1]);
    if (u) u.platform_role = 'user';
    return json({ id: revoke[1], platform_role: 'user' });
  }
  const reset = /^\/api\/admin\/users\/([^/]+)\/password-reset$/.exec(path);
  if (reset && method === 'POST') return json({ reset_sent: true, expires_in: 1800 });
  return errorRes(404, 'NOT_FOUND', '接口不存在');
}

/* ── fetch 拦截 ───────────────────────────────────────────────── */

/** 解析 URL 查询参数。 */
function parseQuery(url: URL): Record<string, string> {
  const out: Record<string, string> = {};
  url.searchParams.forEach((value, key) => {
    out[key] = value;
  });
  return out;
}

/** 读出请求头里的 Authorization。 */
function readAuth(init: RequestInit | undefined): string | null {
  const headers = init?.headers;
  if (!headers) return null;
  if (headers instanceof Headers) return headers.get('authorization');
  if (Array.isArray(headers)) {
    const found = headers.find(([k]) => k.toLowerCase() === 'authorization');
    return found ? found[1] : null;
  }
  const record = headers as Record<string, string>;
  const key = Object.keys(record).find((k) => k.toLowerCase() === 'authorization');
  return key ? record[key] ?? null : null;
}

/** 拦截器实现。 */
async function handleFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const url = new URL(rawUrl, 'http://localhost');
  const path = url.pathname;
  const method = (init?.method ?? 'GET').toUpperCase();
  const query = parseQuery(url);
  const auth = readAuth(init);
  let body: Record<string, unknown> = {};
  if (typeof init?.body === 'string' && init.body) {
    try {
      body = JSON.parse(init.body) as Record<string, unknown>;
    } catch {
      body = {};
    }
  }
  state.requests.push({ method, path, body, query, auth });

  if (state.offline) {
    throw new TypeError('fetch failed: offline');
  }

  // 一次性失败注入（先匹配先返回，用后即焚）。
  const ruleIndex = state.failNext.findIndex((r) => r.matcher({ method, path }));
  if (ruleIndex >= 0) {
    const rule = state.failNext[ruleIndex]!;
    state.failNext.splice(ruleIndex, 1);
    return errorRes(rule.status, rule.code, rule.message);
  }

  const ctx: Ctx = { method, path, query, body, userId: userFromAuth(auth), auth };
  return route(ctx);
}

/* ── 公共 API ─────────────────────────────────────────────────── */

export const fakeServer = {
  /** 安装 fetch 拦截。 */
  install(): void {
    if (savedFetch) return;
    savedFetch = globalThis.fetch;
    globalThis.fetch = handleFetch as typeof globalThis.fetch;
  },
  /** 还原 fetch。 */
  uninstall(): void {
    if (savedFetch) {
      globalThis.fetch = savedFetch;
      savedFetch = null;
    }
  },
  /** 清空全部状态与调用记录。 */
  reset(): void {
    state.users = [];
    state.members = [];
    state.plans = [];
    state.versions = [];
    state.expenses = [];
    state.shareLinks = [];
    state.invitations = [];
    state.drafts = [];
    state.tokens.clear();
    state.requests = [];
    state.offline = false;
    state.failNext = [];
    seq = 0;
  },
  /** 直接落数据（页面测试用，不走鉴权）。 */
  seed(input: SeedInput): void {
    if (input.users) state.users.push(...input.users);
    if (input.members) state.members.push(...input.members);
    if (input.plans) state.plans.push(...input.plans);
    if (input.versions) state.versions.push(...input.versions);
    if (input.expenses) state.expenses.push(...input.expenses);
    if (input.shareLinks) state.shareLinks.push(...input.shareLinks);
    if (input.drafts) state.drafts.push(...input.drafts);
    if (input.invitations) {
      state.invitations.push(...input.invitations.map((inv) => ({ id: inv.id ?? nextId('inv'), ...inv })));
    }
  },
  /** 内部签发 token 并返回会话（测试再自行 `persistSession`）。 */
  loginAs(email: string): { token: string; user: FakeUser } {
    let user = state.users.find((u) => u.email === email);
    if (!user) {
      user = {
        id: nextId('u'),
        email,
        display_name: email.split('@')[0] ?? email,
        platform_role: 'user',
        status: 'active',
        created_at: now(),
      };
      state.users.push(user);
    }
    const token = `tok_${user.id}`;
    state.tokens.set(token, user.id);
    return { token, user };
  },
  /** 直接发一个用户（供 seed 前置）。 */
  addUser(user: FakeUser): void {
    state.users.push(user);
  },
  /** 读状态（只读快照）。 */
  get state(): Readonly<typeof state> {
    return state;
  },
  /** 请求记录。 */
  get requests(): RecordedRequest[] {
    return state.requests;
  },
  /** 让下一次匹配的请求返回指定错误（一次性）。 */
  failNext(
    matcher: (req: { method: string; path: string }) => boolean,
    fail: { status: number; code: string; message: string },
  ): void {
    state.failNext.push({ matcher, ...fail });
  },
  /** 开关离线（fetch reject → ApiError.status 0）。 */
  setOffline(offline: boolean): void {
    state.offline = offline;
  },
};

export default fakeServer;
