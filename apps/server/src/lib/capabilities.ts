/**
 * 计划级能力矩阵。
 *
 * 【与平台级角色分表正交，平台级角色与计划级角色分表正交】
 * 本文件只描述**计划内**的角色 → 能力映射：
 * - 计划级角色来自 `plan_members.role`（owner / admin / participant）；
 * - 平台级角色来自 `users.platform_role`（user / super_admin），**不在本文件**；
 * - `viewer` 是分享访客的**虚拟主体**（持分享 token 派生），不是成员角色，
 *   其能力由分享路由白名单单独界定（见 `modules/share/publicDto.ts`）。
 *
 * 【服务端强制】前端隐藏只是体验优化；本矩阵是**唯一的判定依据**，
 * 每次请求都重新读 `plan_members` → 权限变更下一次请求即生效（权限变更的实时性）。
 */

/** 计划级角色。 */
export type PlanRole = 'owner' | 'admin' | 'participant';

/** 15 条服务端强制能力（C01–C15）。 */
export type Capability =
  /** C01 查看行程（全部 Tab，含预算估算）。 */
  | 'itinerary:read'
  /** C02 查看「总览与提醒」。 */
  | 'overview:read'
  /** C03 编辑 / 重新导入行程。 */
  | 'itinerary:write'
  /** C04 导出 HTML。 */
  | 'itinerary:export'
  /** C05 新增账单。 */
  | 'expense:create'
  /** C06 编辑账单。 */
  | 'expense:update'
  /** C07 删除账单。 */
  | 'expense:delete'
  /** C08 查看团队总额 / 分类汇总。 */
  | 'expense:team_summary'
  /** C09 查看他人分摊明细。 */
  | 'expense:others_detail'
  /** C10 查看结算清单（全局）。 */
  | 'settlement:view'
  /** C11 查看自己的应付/已付/净额。 */
  | 'settlement:self'
  /** C12 邀请/移除成员、改角色。 */
  | 'member:manage'
  /** C13 创建/撤销分享链接。 */
  | 'share:manage'
  /** C14 删除整个 Plan。 */
  | 'plan:delete'
  /** C15 转移所有权。 */
  | 'plan:transfer';

/** 能力码 → 人类可读说明（用于 403 响应与日志）。 */
export const CAPABILITY_LABELS: Readonly<Record<Capability, string>> = {
  'itinerary:read': '查看行程',
  'overview:read': '查看总览与提醒',
  'itinerary:write': '编辑行程',
  'itinerary:export': '导出 HTML',
  'expense:create': '新增账单',
  'expense:update': '编辑账单',
  'expense:delete': '删除账单',
  'expense:team_summary': '查看团队总额与分类汇总',
  'expense:others_detail': '查看他人分摊明细',
  'settlement:view': '查看全局结算清单',
  'settlement:self': '查看自己的结算信息',
  'member:manage': '管理成员',
  'share:manage': '管理分享链接',
  'plan:delete': '删除计划',
  'plan:transfer': '转移所有权',
};

/** 全部 15 条能力的顺序清单（测试逐条断言用）。 */
export const ALL_CAPABILITIES: readonly Capability[] = [
  'itinerary:read',
  'overview:read',
  'itinerary:write',
  'itinerary:export',
  'expense:create',
  'expense:update',
  'expense:delete',
  'expense:team_summary',
  'expense:others_detail',
  'settlement:view',
  'settlement:self',
  'member:manage',
  'share:manage',
  'plan:delete',
  'plan:transfer',
];

/** 角色 → 能力集合。 */
export const CAPABILITY_MATRIX: Readonly<Record<PlanRole, ReadonlySet<Capability>>> = {
  // owner：全部 15 条
  owner: new Set<Capability>(ALL_CAPABILITIES),
  // admin：除「删除计划」「转移所有权」外的 13 条
  admin: new Set<Capability>([
    'itinerary:read',
    'overview:read',
    'itinerary:write',
    'itinerary:export',
    'expense:create',
    'expense:update',
    'expense:delete',
    'expense:team_summary',
    'expense:others_detail',
    'settlement:view',
    'settlement:self',
    'member:manage',
    'share:manage',
  ]),
  // participant：只读行程 + 自己的账 + 自己的结算（13 条能力里仅 6 条）
  // 注：C06 / C07 对 participant 额外限定「仅自己付款的账单」—— 由服务层加条件，
  //     能力矩阵只表达「有没有这个能力」，不表达「能操作谁的数据」。
  participant: new Set<Capability>([
    'itinerary:read',
    'overview:read',
    'itinerary:export',
    'expense:create',
    'expense:update',
    'expense:delete',
    'settlement:self',
  ]),
};

/** 判定角色是否具备某项能力。 */
export function hasCapability(role: PlanRole, capability: Capability): boolean {
  return CAPABILITY_MATRIX[role].has(capability);
}

/** 列出角色拥有的全部能力码（供 `/api/me` 返回，客户端用于体验优化）。 */
export function capabilitiesOf(role: PlanRole): Capability[] {
  return ALL_CAPABILITIES.filter((capability) => CAPABILITY_MATRIX[role].has(capability));
}

/** 角色权重（用于「谁能改谁」的层级判定）。 */
export const ROLE_RANK: Readonly<Record<PlanRole, number>> = { owner: 3, admin: 2, participant: 1 };
