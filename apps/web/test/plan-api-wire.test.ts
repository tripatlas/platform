/**
 * 计划接口的传输层字段映射。
 * ---------------------------------------------------------------
 * 服务端 schema 是 `.strict()`，用本地 DTO 直接 POST 会 400（且旧实现吞掉了错误，
 * 计划只留在本机，平台管理看不到）。这里钉死两套字段的换算规则。
 */
import { describe, expect, it } from 'vitest';

import { fromPlanWire, toPlanWireBody } from '../src/api/plans';
import type { PlanForm } from '../src/data/types';

describe('计划传输层映射', () => {
  it('创建载荷把本地字段改成服务端契约字段，预算从元换成整数分', () => {
    const form: PlanForm = {
      title: '五一婺源三日',
      origin: '杭州',
      destinations: ['婺源'],
      date_from: '2031-05-01',
      date_to: '2031-05-03',
      travelers: 3,
      budget_min: 3000,
      budget_max: 5000,
      preferences: ['赏花', '慢节奏'],
      accommodation_standard: '舒适',
      member_roles: ['司机'],
      notes: '不赶路',
    };

    const body = toPlanWireBody(form);
    expect(body).toEqual({
      name: '五一婺源三日',
      origin: '杭州',
      destinations: ['婺源'],
      start_date: '2031-05-01',
      end_date: '2031-05-03',
      headcount: 3,
      notes: '不赶路',
      preferences: {
        tags: ['赏花', '慢节奏'],
        accommodation_standard: '舒适',
        member_roles: ['司机'],
      },
      budget_low_cents: 300000,
      budget_high_cents: 500000,
    });
    expect(body).not.toHaveProperty('title');
    expect(body).not.toHaveProperty('date_from');
    expect(body).not.toHaveProperty('travelers');
  });

  it('服务端计划视图能还原成本地 DTO（名称 / 日期 / 人数 / 预算）', () => {
    const plan = fromPlanWire(
      {
        id: 'plan-1',
        name: '五一婺源三日',
        origin: '杭州',
        destinations: ['婺源'],
        start_date: '2031-05-01',
        end_date: '2031-05-03',
        headcount: 3,
        budget_low_cents: 300000,
        budget_high_cents: 500000,
        preferences: {
          tags: ['赏花'],
          accommodation_standard: '舒适',
          member_roles: ['司机'],
        },
        notes: '不赶路',
        created_at: '2031-04-01T00:00:00.000Z',
        updated_at: '2031-04-02T00:00:00.000Z',
        deleted_at: null,
      },
      'user-1',
    );

    expect(plan).toMatchObject({
      id: 'plan-1',
      title: '五一婺源三日',
      date_from: '2031-05-01',
      date_to: '2031-05-03',
      travelers: 3,
      budget_min: 3000,
      budget_max: 5000,
      preferences: ['赏花'],
      accommodation_standard: '舒适',
      member_roles: ['司机'],
      owner_user_id: 'user-1',
    });
  });
});
