/**
 * 最小取材端点（`POST /api/mcp`，R7 · 第一档）。
 *
 * 【协议】JSON-RPC 2.0，单次请求单次响应（不做 SSE、不做 OAuth 授权码流程）。
 * 方法：`initialize` / `ping` / `tools/list` / `tools/call`。
 *
 * 【鉴权】`Authorization: Bearer <MCP_TOKEN>`：
 * - 未配置令牌 → `503` + 「取材通道未配置」；
 * - 令牌不匹配 → `401`。
 *
 * 【工具集】只有四个 —— `list_trips` / `get_trip` / `create_draft` / `check_draft`。
 * **绝不暴露「采纳 / 发布 / 打回」**：AI 永远不能直接改写真源，
 * 草稿必须由人在平台上确认后才落版本（规格 §2.1 不变量 2）。
 *
 * 【审计】每次工具调用写一条 `mcp.tool_call`。
 */
import { timingSafeEqual } from 'node:crypto';

import { Router, type Request, type Response } from 'express';

import { writeAudit } from '../../lib/audit.js';
import { extractBearer } from '../../middleware/auth.js';
import {
  DRAFT_SOURCE_CHANNELS,
  createDraft,
  getDraft,
  type DraftActor,
  type DraftCreateInput,
  type DraftSourceChannel,
} from '../drafts/service.js';
import { getItinerary } from '../itinerary/service.js';
import type { AiDeps } from './routes.js';

/** 工具调用在审计里的虚拟操作者（端点没有登录用户）。 */
export const MCP_ACTOR_USER_ID = 'mcp_client';

/** 服务端自报名称（进 `initialize` 的 `serverInfo`）。 */
const MCP_SERVER_NAME = 'tripatlas-itinerary';

/** 服务端自报版本 —— **与 `app.ts` 的 `SERVER_VERSION` 同步**（不 import，避免循环依赖）。 */
const MCP_SERVER_VERSION = '0.3.0';

/** JSON-RPC 协议版本（初始化应答用）。 */
const MCP_PROTOCOL_VERSION = '2024-11-05';

/** 工具名白名单（顺序即 `tools/list` 的返回顺序）。 */
export const MCP_TOOL_NAMES = ['list_trips', 'get_trip', 'create_draft', 'check_draft'] as const;

/** 工具清单（`tools/list` 的返回体）。 */
export const MCP_TOOLS = [
  {
    name: 'list_trips',
    description: '列出取材范围内的旅行（标题与当前版本号）。',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'get_trip',
    description: '读取当前生效版本的行程数据。',
    inputSchema: {
      type: 'object',
      properties: { plan_id: { type: 'string', description: '旅行 id（可省略，省略即为取材范围内的那一份）' } },
      additionalProperties: false,
    },
  },
  {
    name: 'create_draft',
    description: '提交一份行程草稿供人确认；不会直接改动正式行程。',
    inputSchema: {
      type: 'object',
      properties: {
        plan_id: { type: 'string', description: '旅行 id（可省略，省略即为取材范围内的那一份）' },
        payload: { type: 'object', description: '完整行程数据（与当前生效版本同构）' },
        source_channel: { type: 'string', description: '来源标记，默认 ai_mcp' },
        base_version_no: { type: 'number', description: '草稿基于的版本号，缺省为当前最新版本' },
        client_mutation_id: { type: 'string', description: '幂等键' },
      },
      required: ['payload'],
      additionalProperties: false,
    },
  },
  {
    name: 'check_draft',
    description: '查看草稿状态与影响范围摘要。',
    inputSchema: {
      type: 'object',
      properties: { draft_id: { type: 'string', description: '草稿 id' } },
      required: ['draft_id'],
      additionalProperties: false,
    },
  },
] as const;

/** 工具级失败（返回 `isError: true`，不是协议错误）。 */
class ToolFault extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolFault';
  }
}

/** 协议级错误（返回 JSON-RPC `error`）。 */
class JsonRpcFault extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
    this.name = 'JsonRpcFault';
  }
}

/** 判断是否为普通对象。 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** 读字符串（去空白）。 */
function readString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** 读整数（非法 / 负数 → `undefined`）。 */
function readOptionalInt(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const rounded = Math.trunc(value);
  return rounded >= 0 ? rounded : undefined;
}

/** 定长比较令牌（避免逐字符短路带来的时序差异）。 */
function tokenMatches(provided: string | null, expected: string): boolean {
  if (!provided) return false;
  const actual = Buffer.from(provided, 'utf8');
  const wanted = Buffer.from(expected, 'utf8');
  if (actual.length !== wanted.length) return false;
  return timingSafeEqual(actual, wanted);
}

/** 审计所需的虚拟操作者。 */
function mcpActor(req: Request): DraftActor {
  return {
    userId: MCP_ACTOR_USER_ID,
    platformRole: 'mcp',
    ip: req.ip ?? 'unknown',
    userAgent: req.header('user-agent') ?? null,
    requestId: req.requestId,
  };
}

/** JSON-RPC 错误响应体。 */
function jsonRpcError(id: unknown, code: number, message: string): Record<string, unknown> {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

/** 工具成功结果（同时给文本与结构化两份，兼容不同客户端）。 */
function toolResult(payload: Record<string, unknown>): Record<string, unknown> {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload) }],
    structuredContent: payload,
    isError: false,
  };
}

/** 工具失败结果。 */
function toolError(message: string): Record<string, unknown> {
  return { content: [{ type: 'text', text: message }], isError: true };
}

/**
 * 解析目标计划：必须落在取材范围内。
 *
 * 【为什么不做「未绑定时可读全部计划」】那等于把整个平台的计划暴露给一个静态令牌。
 * 未绑定时直接给出可操作的中文提示，比含糊地全量放行更安全。
 */
function resolvePlanId(deps: AiDeps, requested: unknown): string {
  const bound = deps.config.mcpPlanId;
  if (!bound) throw new ToolFault('取材范围未绑定：请先在服务端配置旅行 id');
  const asked = readString(requested);
  if (asked && asked !== bound) throw new ToolFault('超出取材范围：只能访问已绑定的旅行');
  return bound;
}

/** `list_trips` 实现。 */
async function toolListTrips(deps: AiDeps): Promise<Record<string, unknown>> {
  const planId = resolvePlanId(deps, null);
  const plan = await deps.plans.findById(planId);
  if (!plan || plan.deleted_at) throw new ToolFault('旅行不存在或已删除');
  const versionNo = await deps.itinerary.currentVersionNo(planId);
  return { trips: [{ plan_id: plan.id, title: plan.name, version_no: versionNo }] };
}

/** `get_trip` 实现。 */
async function toolGetTrip(deps: AiDeps, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const planId = resolvePlanId(deps, args['plan_id']);
  const view = await getItinerary(deps, planId);
  if (!view.active || !view.data) throw new ToolFault('该旅行还没有可读取的行程版本');
  return { plan_id: planId, version_no: view.active.version_no, data: view.data };
}

/** `create_draft` 实现（只写草稿，不落版本）。 */
async function toolCreateDraft(
  deps: AiDeps,
  req: Request,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const planId = resolvePlanId(deps, args['plan_id']);
  const payload = isRecord(args['payload']) ? args['payload'] : null;
  if (!payload || Object.keys(payload).length === 0) throw new ToolFault('草稿载荷不能为空');

  const requestedChannel = readString(args['source_channel']);
  const sourceChannel: DraftSourceChannel = (DRAFT_SOURCE_CHANNELS as readonly string[]).includes(requestedChannel)
    ? (requestedChannel as DraftSourceChannel)
    : 'ai_mcp';

  const input: DraftCreateInput = { payload, source_channel: sourceChannel };
  const baseVersionNo = readOptionalInt(args['base_version_no']);
  if (baseVersionNo !== undefined) input.base_version_no = baseVersionNo;
  const mutationId = readString(args['client_mutation_id']);
  if (mutationId) input.client_mutation_id = mutationId;

  const created = await createDraft(deps, planId, mcpActor(req), input);
  return { draft_id: created.id, base_version_no: created.base_version_no, status: created.status };
}

/** `check_draft` 实现（只读状态与影响摘要，不回传完整载荷）。 */
async function toolCheckDraft(deps: AiDeps, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const draftId = readString(args['draft_id']);
  if (!draftId) throw new ToolFault('缺少草稿 id');

  const draft = await getDraft(deps, draftId);
  if (deps.config.mcpPlanId && draft.plan_id !== deps.config.mcpPlanId) {
    throw new ToolFault('超出取材范围：只能查看已绑定旅行的草稿');
  }
  return {
    draft_id: draft.id,
    plan_id: draft.plan_id,
    status: draft.status,
    base_version_no: draft.base_version_no,
    expires_at: draft.expires_at,
    conflict: draft.conflict,
    impact: draft.impact,
  };
}

/** 写一条 `mcp.tool_call` 审计（失败只记日志，不阻断工具结果）。 */
async function auditToolCall(deps: AiDeps, req: Request, tool: string, result: 'success' | 'failed'): Promise<void> {
  try {
    await writeAudit(deps.db, {
      actorUserId: MCP_ACTOR_USER_ID,
      actorRole: 'mcp',
      action: 'mcp.tool_call',
      targetType: 'system',
      targetId: deps.config.mcpPlanId ?? null,
      result,
      afterSnapshot: { tool, plan_id: deps.config.mcpPlanId ?? null },
      reason: null,
      ip: req.ip ?? 'unknown',
      userAgent: req.header('user-agent') ?? null,
      requestId: req.requestId,
    });
  } catch (error) {
    deps.logger.warn('mcp.audit_failed', {
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

/** 执行 `tools/call`。 */
async function callTool(
  deps: AiDeps,
  req: Request,
  params: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const name = readString(params['name']);
  if (!name) throw new JsonRpcFault(-32602, '缺少工具名');
  if (!(MCP_TOOL_NAMES as readonly string[]).includes(name)) {
    throw new JsonRpcFault(-32602, `未知工具：${name}`);
  }
  const args = isRecord(params['arguments']) ? params['arguments'] : {};

  try {
    let payload: Record<string, unknown>;
    switch (name) {
      case 'list_trips':
        payload = await toolListTrips(deps);
        break;
      case 'get_trip':
        payload = await toolGetTrip(deps, args);
        break;
      case 'create_draft':
        payload = await toolCreateDraft(deps, req, args);
        break;
      case 'check_draft':
        payload = await toolCheckDraft(deps, args);
        break;
      default:
        throw new JsonRpcFault(-32602, `未知工具：${name}`);
    }
    await auditToolCall(deps, req, name, 'success');
    return toolResult(payload);
  } catch (error) {
    if (error instanceof ToolFault) {
      await auditToolCall(deps, req, name, 'failed');
      return toolError(error.message);
    }
    throw error;
  }
}

/** 方法分发。 */
async function dispatch(
  deps: AiDeps,
  req: Request,
  method: string,
  params: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  switch (method) {
    case 'initialize':
      return {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
      };
    case 'ping':
      return {};
    case 'notifications/initialized':
      return {};
    case 'tools/list':
      return { tools: MCP_TOOLS };
    case 'tools/call':
      return callTool(deps, req, params);
    default:
      throw new JsonRpcFault(-32601, `未知方法：${method}`);
  }
}

/**
 * 创建取材端点路由（挂在 `/api/mcp`）。
 *
 * @param deps 取材依赖。
 * @returns Express Router。
 */
export function createMcpRouter(deps: AiDeps): Router {
  const router = Router();

  router.post('/', async (req: Request, res: Response) => {
    const expected = deps.config.mcpToken;
    if (!expected) {
      res.status(503).json({ error: { code: 'CHANNEL_NOT_CONFIGURED', message: '取材通道未配置' } });
      return;
    }

    if (!tokenMatches(extractBearer(req), expected)) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: '令牌无效' } });
      return;
    }

    const body: unknown = req.body;
    if (!isRecord(body) || typeof body['method'] !== 'string') {
      res.status(200).json(jsonRpcError(isRecord(body) ? body['id'] : null, -32600, '无效的请求'));
      return;
    }

    const id = body['id'] ?? null;
    const method = body['method'];
    const params = isRecord(body['params']) ? body['params'] : {};

    try {
      const result = await dispatch(deps, req, method, params);
      res.status(200).json({ jsonrpc: '2.0', id, result });
    } catch (error) {
      if (error instanceof JsonRpcFault) {
        res.status(200).json(jsonRpcError(id, error.code, error.message));
        return;
      }
      deps.logger.error('mcp.internal_error', {
        requestId: req.requestId,
        message: error instanceof Error ? error.message : String(error),
      });
      res.status(200).json(jsonRpcError(id, -32603, '服务内部错误'));
    }
  });

  return router;
}
