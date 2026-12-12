/**
 * 能力矩阵（12 项能力 + 2 项独占能力 = 15 条服务端强制点）。
 * ---------------------------------------------------------------
 * 【纯函数模块】不依赖 React，可直接被单元测试覆盖。
 *
 * 【两套角色严格正交】
 * - `MemberRole`（owner / admin / participant）描述**计划内**关系；
 * - `PlatformRole`（user / super_admin）描述**平台级**身份；
 *   超管**不是**任何计划的成员，平台能力**不推导**出计划能力。
 *
 * 【scope 语义】
 * - `plan`：该角色拥有此能力；
 * - `self`：能力存在，但**只覆盖自己的记录**（participant 只能改自己付款的账单）。
 */

import type { MemberRole } from '@tripatlas/shared/types';

/** 能力码。 */
export type CapabilityId =
  | 'C01'
  | 'C02'
  | 'C03'
  | 'C04'
  | 'C05'
  | 'C06'
  | 'C07'
  | 'C08'
  | 'C09'
  | 'C10'
  | 'C11'
  | 'C12'
  | 'C13'
  | 'C14'
  | 'C15';

/** 能力作用域。 */
export type CapabilityScope = 'plan' | 'self';

/** 能力定义。 */
export interface CapabilityDef {
  /** 能力码。 */
  id: CapabilityId;
  /** 中文名。 */
  label: string;
  /** 拥有该能力的计划内角色。 */
  roles: readonly MemberRole[];
  /** 作用域。 */
  scope: CapabilityScope;
  /** 说明（用于团队 Tab 的「权限说明」区块）。 */
  note: string;
}

const OWNER: readonly MemberRole[] = ['owner'];
const OWNER_ADMIN: readonly MemberRole[] = ['owner', 'admin'];
const ALL_MEMBERS: readonly MemberRole[] = ['owner', 'admin', 'participant'];

/** 全部 15 条能力。 */
export const CAPABILITIES: readonly CapabilityDef[] = [
  {
    id: 'C01',
    label: '查看行程',
    roles: ALL_MEMBERS,
    scope: 'plan',
    note: '含预算估算',
  },
  {
    id: 'C02',
    label: '查看总览与提醒',
    roles: ALL_MEMBERS,
    scope: 'plan',
    note: '',
  },
  {
    id: 'C03',
    label: '编辑 / 重新导入行程',
    roles: OWNER_ADMIN,
    scope: 'plan',
    note: '',
  },
  {
    id: 'C04',
    label: '导出 HTML',
    roles: ALL_MEMBERS,
    scope: 'plan',
    note: '分享访客不可导出',
  },
  {
    id: 'C05',
    label: '新增账单',
    roles: ALL_MEMBERS,
    scope: 'plan',
    note: '',
  },
  {
    id: 'C06',
    label: '编辑账单',
    roles: ALL_MEMBERS,
    scope: 'self',
    note: '参与角色仅限自己付款的账单',
  },
  {
    id: 'C07',
    label: '删除账单',
    roles: ALL_MEMBERS,
    scope: 'self',
    note: '参与角色仅限自己付款的账单',
  },
  {
    id: 'C08',
    label: '查看团队总额 / 分类汇总',
    roles: OWNER_ADMIN,
    scope: 'plan',
    note: '服务端裁剪字段',
  },
  {
    id: 'C09',
    label: '查看他人分摊明细',
    roles: OWNER_ADMIN,
    scope: 'plan',
    note: '',
  },
  {
    id: 'C10',
    label: '查看结算清单（全局）',
    roles: OWNER_ADMIN,
    scope: 'plan',
    note: '',
  },
  {
    id: 'C11',
    label: '查看自己的应付 / 已付 / 净额',
    roles: ALL_MEMBERS,
    scope: 'plan',
    note: '',
  },
  {
    id: 'C12',
    label: '邀请 / 移除成员、改角色',
    roles: OWNER_ADMIN,
    scope: 'plan',
    note: '管理角色不含转移所有权',
  },
  {
    id: 'C13',
    label: '创建 / 撤销分享链接',
    roles: OWNER_ADMIN,
    scope: 'plan',
    note: '',
  },
  {
    id: 'C14',
    label: '删除整个计划',
    roles: OWNER,
    scope: 'plan',
    note: '仅拥有者',
  },
  {
    id: 'C15',
    label: '转移所有权',
    roles: OWNER,
    scope: 'plan',
    note: '仅拥有者',
  },
];

/** 分享访客（viewer）的能力集合 —— 只有查看行程与总览。 */
export const VIEWER_CAPABILITIES: readonly CapabilityId[] = ['C01', 'C02'];

/** 能力定义索引。 */
const CAPABILITY_INDEX = new Map<CapabilityId, CapabilityDef>(
  CAPABILITIES.map((capability) => [capability.id, capability]),
);

/**
 * 取能力定义。
 *
 * @param id 能力码
 * @returns 能力定义（不存在时返回 undefined）
 */
export function getCapability(id: CapabilityId): CapabilityDef | undefined {
  return CAPABILITY_INDEX.get(id);
}

/**
 * 判断某角色是否拥有某能力。
 *
 * @param role 计划内角色（null = 非成员）
 * @param id 能力码
 * @returns 是否拥有
 */
export function roleHasCapability(role: MemberRole | null, id: CapabilityId): boolean {
  if (!role) return false;
  const capability = CAPABILITY_INDEX.get(id);
  if (!capability) return false;
  return capability.roles.includes(role);
}

/**
 * 列出某角色拥有的全部能力码。
 *
 * @param role 计划内角色（null = 非成员）
 * @returns 能力码数组
 */
export function capabilitiesForRole(role: MemberRole | null): CapabilityId[] {
  if (!role) return [];
  return CAPABILITIES.filter((capability) => capability.roles.includes(role)).map(
    (capability) => capability.id,
  );
}

/** 计划内角色的中文名。 */
export const MEMBER_ROLE_LABELS: Readonly<Record<MemberRole, string>> = {
  owner: '拥有者',
  admin: '管理',
  participant: '参与',
};

/** 计划内角色的权限说明（团队 Tab 使用）。 */
export const MEMBER_ROLE_DESCRIPTIONS: Readonly<Record<MemberRole, string>> = {
  owner: '拥有者 = 全部权限',
  admin: '管理 = 编辑行程 + 账单 + 成员',
  participant: '参与 = 看行程 + 记自己的账',
};
