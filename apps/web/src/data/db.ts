/**
 * 本地库（IndexedDB / Dexie）。
 * ---------------------------------------------------------------
 * 【离线优先】**所有页面数据都先读本地库**，服务端同步是可选路径。
 * 因此 React 层的读取入口一律走 `repository`，而不是直接 fetch。
 */

import Dexie, { type Table } from 'dexie';
import type {
  AuditLog,
  Expense,
  ItineraryVersion,
  Member,
  Plan,
  ShareLinkMeta,
  User,
} from './types';

/** 设置项（键值对）。 */
export interface SettingRecord {
  key: string;
  value: unknown;
}

/** 同步队列条目。 */
export interface SyncQueueRecord {
  client_mutation_id: string;
  entity: string;
  op: 'create' | 'update' | 'delete';
  payload: unknown;
  base_rev?: number;
  created_at: string;
  attempts: number;
}

/** 本地数据库。 */
export class TripAtlasDB extends Dexie {
  plans!: Table<Plan, string>;
  itineraryVersions!: Table<ItineraryVersion, string>;
  expenses!: Table<Expense, string>;
  members!: Table<Member, string>;
  shareLinks!: Table<ShareLinkMeta, string>;
  users!: Table<User, string>;
  auditLogs!: Table<AuditLog, string>;
  settings!: Table<SettingRecord, string>;
  syncQueue!: Table<SyncQueueRecord, string>;

  constructor() {
    super('tripatlas-web');
    this.version(1).stores({
      plans: 'id, created_at, updated_at, deleted_at, owner_user_id',
      itineraryVersions: 'id, plan_id, version_no, created_at',
      expenses: 'id, plan_id, occurred_on, payer_id, category, deleted_at',
      members: 'id, plan_id, user_id, role, status',
      shareLinks: 'id, plan_id, created_at, revoked',
      users: 'id, email, platform_role, status',
      auditLogs: 'id, created_at, actor_user_id, action',
      settings: 'key',
      syncQueue: 'client_mutation_id, created_at',
    });
  }
}

/** 数据库单例。 */
export const db = new TripAtlasDB();

/** 读取设置。 */
export async function readSetting<T>(key: string, fallback: T): Promise<T> {
  const row = await db.settings.get(key);
  if (!row) return fallback;
  return row.value as T;
}

/** 写入设置。 */
export async function writeSetting(key: string, value: unknown): Promise<void> {
  await db.settings.put({ key, value });
}
