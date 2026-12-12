/**
 * 同步域仓储。
 *
 * 【幂等表】`sync_mutations.client_mutation_id` 是唯一主键 —— 重复 push 直接返回首次结果。
 */
import type { Database, Row } from '../../db/driver/types.js';

/** 同步变更项。 */
export interface SyncChange {
  entity: 'plan' | 'expense';
  id: string;
  op: 'upsert' | 'delete';
  rev: number;
  updated_at: string;
  payload: Record<string, unknown>;
}

/**
 * 单次 pull 的最大返回条数。
 *
 * 【为什么必须设上限】`since` 完全由客户端给，空游标等价于「从头全量拉」。
 * 不设上限时，一个刚换设备或换了账号的客户端会一次性把全部历史账单拉成
 * 一个响应体 —— 既撑爆内存，也让慢客户端把连接占满。上限之外的部分
 * 由客户端拿 `server_cursor` 继续翻页（游标语义天然支持分批）。
 */
const PULL_LIMIT = 500;

/** 同步仓储。 */
export class SyncRepository {
  constructor(private readonly db: Database) {}

  /**
   * 查询幂等键的**归属用户**。
   *
   * 【为什么返回归属而不是布尔值】`client_mutation_id` 由客户端生成，
   * 服务端无法阻止两个账号撞同一个键。若只判断「这个键存在」，
   * 攻击者（或巧合）用别人的键推送时，服务端会回 `already_applied`，
   * 客户端据此**删掉自己的队列行** —— 账静默丢失，且没有任何报错。
   * 因此必须区分「我自己的键」与「别人的键」。
   *
   * @param clientMutationId 幂等键
   * @returns 归属用户 id；键不存在时返回 null
   */
  async findMutationOwner(clientMutationId: string): Promise<string | null> {
    const { rows } = await this.db.query<{ user_id: string }>(
      'SELECT user_id FROM sync_mutations WHERE client_mutation_id = ?',
      [clientMutationId],
    );
    if (rows.length === 0) return null;
    return String(rows[0]?.['user_id'] ?? '');
  }

  /** 记录幂等键。 */
  async recordMutation(clientMutationId: string, userId: string, planId: string | null): Promise<void> {
    await this.db.exec('INSERT INTO sync_mutations (client_mutation_id, user_id, plan_id, applied_at) VALUES (?, ?, ?, ?)', [
      clientMutationId,
      userId,
      planId,
      new Date().toISOString(),
    ]);
  }

  /** 拉取计划变更（仅用户参与的计划）。 */
  async pullPlansSince(userId: string, since: string): Promise<SyncChange[]> {
    const { rows } = await this.db.query<Row>(
      `SELECT p.id, p.name, p.subtitle, p.origin, p.destinations_json, p.headcount, p.start_date,
              p.end_date, p.days, p.budget_low_cents, p.budget_high_cents, p.currency, p.roles_json,
              p.preferences_json, p.must_visit_json, p.avoid_json, p.special_needs, p.notes,
              p.active_version_id, p.status, p.revision, p.updated_at
         FROM plans p
         JOIN plan_members m ON m.plan_id = p.id AND m.user_id = ? AND m.status = 'active'
        WHERE p.updated_at > ?
        ORDER BY p.updated_at ASC, p.id ASC
        LIMIT ${PULL_LIMIT}`,
      [userId, since],
    );
    return rows.map((row) => ({
      entity: 'plan' as const,
      id: String(row['id']),
      op: 'upsert' as const,
      rev: Number(row['revision'] ?? 0),
      updated_at: String(row['updated_at']),
      payload: row,
    }));
  }

  /** 拉取账单变更（仅用户参与的计划）。 */
  async pullExpensesSince(userId: string, since: string, planId?: string): Promise<SyncChange[]> {
    const { rows } = await this.db.query<Row>(
      `SELECT e.* FROM expenses e
         JOIN plan_members m ON m.plan_id = e.plan_id AND m.user_id = ? AND m.status = 'active'
        WHERE e.updated_at > ? ${planId ? 'AND e.plan_id = ?' : ''}
        ORDER BY e.updated_at ASC, e.id ASC
        LIMIT ${PULL_LIMIT}`,
      planId ? [userId, since, planId] : [userId, since],
    );
    return rows.map((row) => ({
      entity: 'expense' as const,
      id: String(row['id']),
      op: row['deleted_at'] ? ('delete' as const) : ('upsert' as const),
      rev: Number(row['revision'] ?? 0),
      updated_at: String(row['updated_at']),
      payload: row,
    }));
  }
}
