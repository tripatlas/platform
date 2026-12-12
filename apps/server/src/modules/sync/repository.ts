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

/** 同步仓储。 */
export class SyncRepository {
  constructor(private readonly db: Database) {}

  /** 幂等键是否已存在。 */
  async hasMutation(clientMutationId: string): Promise<boolean> {
    const { rows } = await this.db.query<{ client_mutation_id: string }>(
      'SELECT client_mutation_id FROM sync_mutations WHERE client_mutation_id = ?',
      [clientMutationId],
    );
    return rows.length > 0;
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
        ORDER BY p.updated_at ASC, p.id ASC`,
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
        ORDER BY e.updated_at ASC, e.id ASC`,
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
