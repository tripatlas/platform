/**
 * R7 · 最小取材端点（`POST /api/mcp`）。
 * ---------------------------------------------------------------
 * 验收口径：
 * - 未配置令牌 → 503；令牌不匹配 / 缺凭证 → 401；
 * - `initialize` / `ping` / `tools/list` / `tools/call` 可用；
 * - 工具**只有四个**，且**绝不暴露采纳 / 发布 / 打回**（AI 不能直接写真源）；
 * - `create_draft` 只写草稿：真源版本数不变；`check_draft` 返回影响摘要；
 * - 配置读取 `MCP_TOKEN` / `MCP_PLAN_ID` / `MCP_PUBLIC_BASE_URL` 均为可选。
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadConfig } from '../src/config.js';
import { createHarness, createPlan, registerUser, type Harness } from './helpers/harness.js';

/** 端点令牌（测试值）。 */
const MCP_TOKEN = 'mcp-token-for-test-123';

/** 最小可用 TripData（两天 + 一段航班 + 一条预算）。 */
function buildTrip(title = 'AI 合成行程'): Record<string, unknown> {
  return {
    contract_version: '1.0',
    renderer_version: '1.0',
    title,
    subtitle: '昆明 · 2 天',
    meta: {
      travelers: 2,
      origin: '昆明',
      destinations: ['大理'],
      date_from: '2032-06-01',
      date_to: '2032-06-02',
      days: 2,
      nights: 1,
    },
    overview: { kpis: [], route: [], decisions: [] },
    stays: [],
    reminders: [],
    days: [
      {
        day_no: 1,
        title: '出发',
        place_keys: ['p1', 'p2'],
        slots: { morning: '机场集合', afternoon: '飞抵大理', evening: '入住' },
      },
      {
        day_no: 2,
        title: '古城',
        place_keys: ['p2'],
        slots: { morning: '古城', afternoon: '返程', evening: '' },
      },
    ],
    places: [
      { key: 'p1', name: '昆明', type: 'city' },
      { key: 'p2', name: '大理', type: 'city' },
    ],
    place_infos: {},
    ratings: {},
    meals: {},
    segments: [{ id: 's1', day_no: 1, mode: 'air', from_key: 'p1', to_key: 'p2', name: '昆明—大理' }],
    transit_details: {},
    budget_items: [{ day_no: 1, category: '机票', item: '往返', low: 1000, high: 2000 }],
  };
}

/** 深拷贝（避免用例间互相污染）。 */
function clone(value: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

describe('R7 · 最小取材端点', () => {
  let harness: Harness;
  let ownerToken: string;
  let planId: string;
  let versionId: string;

  beforeAll(async () => {
    harness = await createHarness();
    const owner = await registerUser(harness, 'owner@example.com', 'password-123', '拥有者');
    ownerToken = owner.token;
    const plan = await createPlan(harness, ownerToken, '取材端点');
    planId = plan.planId;

    const created = await harness
      .request()
      .post(`/api/plans/${planId}/itinerary/versions`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .send({ payload: buildTrip(), source: 'import' });
    expect(created.status).toBe(201);
    versionId = String(created.body['id']);

    // 请求期读取 → 创建之后再注入配置即可生效。
    harness.config.mcpToken = MCP_TOKEN;
    harness.config.mcpPlanId = planId;
  });

  afterAll(async () => {
    await harness?.cleanup();
  });

  /** 发一条 JSON-RPC 请求。 */
  function rpc(method: string, params?: unknown, token: string | null = MCP_TOKEN) {
    const request = harness.request().post('/api/mcp');
    if (token !== null) request.set('Authorization', `Bearer ${token}`);
    return request.send({ jsonrpc: '2.0', id: 1, method, params });
  }

  it('未配置令牌 → 503 中文提示', async () => {
    const fresh = await createHarness();
    try {
      const response = await fresh.request().post('/api/mcp').send({ jsonrpc: '2.0', id: 1, method: 'initialize' });
      expect(response.status).toBe(503);
      expect(response.body['error']['message']).toContain('取材通道未配置');
    } finally {
      await fresh.cleanup();
    }
  });

  it('缺少凭证 → 401', async () => {
    const response = await rpc('initialize', undefined, null);
    expect(response.status).toBe(401);
    expect(response.body['error']['code']).toBe('UNAUTHORIZED');
  });

  it('令牌不匹配 → 401', async () => {
    const response = await rpc('initialize', undefined, 'wrong-token');
    expect(response.status).toBe(401);
  });

  it('initialize → 返回协议版本与服务端信息', async () => {
    const response = await rpc('initialize', {});
    expect(response.status).toBe(200);
    expect(response.body['jsonrpc']).toBe('2.0');
    expect(response.body['result']['protocolVersion']).toBeTruthy();
    expect(response.body['result']['serverInfo']['name']).toBe('tripatlas-itinerary');
    expect(response.body['result']['capabilities']['tools']).toBeTruthy();
  });

  it('ping → 空结果', async () => {
    const response = await rpc('ping');
    expect(response.status).toBe(200);
    expect(response.body['result']).toEqual({});
  });

  it('tools/list → 只有四个只读/草稿工具，绝无采纳 / 发布 / 打回', async () => {
    const response = await rpc('tools/list');
    expect(response.status).toBe(200);

    const tools = response.body['result']['tools'] as { name: string }[];
    expect(tools.map((tool) => tool.name)).toEqual(['list_trips', 'get_trip', 'create_draft', 'check_draft']);
    for (const tool of tools) {
      expect(tool.name).not.toMatch(/adopt|publish|reject/i);
    }
  });

  it('list_trips → 返回绑定旅行的标题与版本号', async () => {
    const response = await rpc('tools/call', { name: 'list_trips', arguments: {} });
    expect(response.status).toBe(200);
    const trips = response.body['result']['structuredContent']['trips'] as Record<string, unknown>[];
    expect(trips).toHaveLength(1);
    expect(trips[0]!['plan_id']).toBe(planId);
    expect(trips[0]!['title']).toBe('取材端点');
    expect(trips[0]!['version_no']).toBe(1);
  });

  it('get_trip → 返回生效版本的 TripData 与版本号', async () => {
    const response = await rpc('tools/call', { name: 'get_trip', arguments: {} });
    expect(response.status).toBe(200);
    const payload = response.body['result']['structuredContent'] as Record<string, unknown>;
    expect(payload['plan_id']).toBe(planId);
    expect(payload['version_no']).toBe(1);
    expect((payload['data'] as Record<string, unknown>)['title']).toBe('AI 合成行程');
  });

  it('get_trip 越界请求别的计划 → 工具级错误', async () => {
    const response = await rpc('tools/call', { name: 'get_trip', arguments: { plan_id: 'plan_other' } });
    expect(response.status).toBe(200);
    expect(response.body['result']['isError']).toBe(true);
  });

  it('create_draft → 只落草稿，真源版本数不变', async () => {
    const payload = clone(buildTrip());
    const days = payload['days'] as Record<string, unknown>[];
    (days[0]!['slots'] as Record<string, unknown>)['afternoon'] = '改去喜洲古镇';

    const response = await rpc('tools/call', { name: 'create_draft', arguments: { payload } });
    expect(response.status).toBe(200);
    const created = response.body['result']['structuredContent'] as Record<string, unknown>;
    expect(String(created['draft_id'])).toMatch(/^draft_/);
    expect(created['status']).toBe('pending');
    expect(created['base_version_no']).toBe(1);

    const itinerary = await harness
      .request()
      .get(`/api/plans/${planId}/itinerary`)
      .set('Authorization', `Bearer ${ownerToken}`);
    const versions = itinerary.body['versions'] as unknown[];
    expect(versions).toHaveLength(1);
    expect(itinerary.body['active']['id']).toBe(versionId);
  });

  it('check_draft → 返回状态与影响摘要', async () => {
    const payload = clone(buildTrip());
    const days = payload['days'] as Record<string, unknown>[];
    (days[0]!['slots'] as Record<string, unknown>)['afternoon'] = '改去喜洲古镇';

    const created = await rpc('tools/call', { name: 'create_draft', arguments: { payload } });
    const draftId = String(created.body['result']['structuredContent']['draft_id']);

    const response = await rpc('tools/call', { name: 'check_draft', arguments: { draft_id: draftId } });
    expect(response.status).toBe(200);
    const detail = response.body['result']['structuredContent'] as Record<string, unknown>;
    expect(detail['draft_id']).toBe(draftId);
    expect(detail['status']).toBe('pending');
    expect(detail['impact']).toBeTruthy();
    expect(String((detail['impact'] as Record<string, unknown>)['summary'])).toContain('第1天');
  });

  it('未知工具 / 未知方法 → JSON-RPC 错误', async () => {
    const unknownTool = await rpc('tools/call', { name: 'adopt_draft', arguments: {} });
    expect(unknownTool.status).toBe(200);
    expect(unknownTool.body['error']['code']).toBe(-32602);

    const unknownMethod = await rpc('resources/list');
    expect(unknownMethod.status).toBe(200);
    expect(unknownMethod.body['error']['code']).toBe(-32601);
  });
});

describe('配置读取 · 取材端点可选变量', () => {
  it('MCP_TOKEN / MCP_PUBLIC_BASE_URL 有值即读入，MCP_PLAN_ID 缺省为 null', () => {
    const dir = mkdtempSync(join(tmpdir(), 'tripatlas-mcp-config-'));
    try {
      const config = loadConfig({
        NODE_ENV: 'test',
        DATA_DIR: dir,
        JWT_SECRET: 'test-jwt-secret-0000000000000000000000000000',
        SECRET_KEY: 'test-app-secret-000000000000000000000000000',
        MCP_TOKEN: 'token-abc',
        MCP_PUBLIC_BASE_URL: 'https://mcp.example.test',
      });
      expect(config.mcpToken).toBe('token-abc');
      expect(config.mcpPublicBaseUrl).toBe('https://mcp.example.test');
      expect(config.mcpPlanId).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
