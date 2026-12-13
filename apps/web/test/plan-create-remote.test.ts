/**
 * 远程模式创建计划：必须等服务端成功，并用服务端 id 落本地。
 * ---------------------------------------------------------------
 * 旧实现是 fire-and-forget + 吞错：服务端 400 时计划只留在本机，
 * 平台管理自然看不到。这条用例把「等待 + 使用服务端 id」钉死。
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api/client')>();
  return { ...actual, probeApi: vi.fn(async () => true) };
});

vi.mock('../src/api/plans', () => ({
  planApi: {
    create: vi.fn(async () => ({
      id: 'server-plan-1',
      title: '五一婺源三日',
      origin: '杭州',
      destinations: ['婺源'],
      travelers: 3,
      preferences: [],
      accommodation_standard: '',
      member_roles: [],
      notes: '',
      owner_user_id: 'user-1',
      created_at: '2031-04-01T00:00:00.000Z',
      updated_at: '2031-04-01T00:00:00.000Z',
    })),
  },
}));

import { db } from '../src/data/db';
import { initDataLayer, createPlan, getDataMode } from '../src/data/repository';
import { planApi } from '../src/api/plans';
import type { PlanForm } from '../src/data/types';

const FORM: PlanForm = {
  title: '五一婺源三日',
  origin: '杭州',
  destinations: ['婺源'],
  travelers: 3,
  preferences: [],
  accommodation_standard: '',
  member_roles: [],
  notes: '',
};

describe('远程模式创建计划', () => {
  beforeEach(async () => {
    await db.plans.clear();
    await db.members.clear();
  });

  it('等待服务端创建，并用服务端 id 落本地', async () => {
    await initDataLayer();
    expect(getDataMode()).toBe('remote');

    const plan = await createPlan(FORM, 'user-1');

    expect(planApi.create).toHaveBeenCalledTimes(1);
    expect(plan.id).toBe('server-plan-1');
    expect((await db.plans.get('server-plan-1'))?.title).toBe('五一婺源三日');
    const members = await db.members.where('plan_id').equals('server-plan-1').toArray();
    expect(members).toHaveLength(1);
    expect(members[0]!.user_id).toBe('user-1');
  });
});
