/**
 * 取材出口接口（R5 / R7）。
 * ---------------------------------------------------------------
 * 与服务端 M6a 已落地的两个端点严格对齐：
 * - `GET /api/plans/:id/ai-channels` → 通道分级（内部字段 `l1..l4`，界面上**绝不**展示代号）；
 * - `GET /plan/:id/ai.txt` → 机器可读纯文本（`text/plain`，**不在 `/api` 前缀下**）。
 *
 * 【为什么要单独 fetch】`ai.txt` 返回的是 `text/plain`，不是 JSON；
 * `client.ts` 的 `request()` 固定按 JSON 解析响应体，直接复用会把纯文本解析成 `null`。
 * 因此这里**复用** `API_BASE_URL` 与 `getAuthToken()` 的同一套 baseUrl / 鉴权逻辑，
 * 只把「解析方式」换成 `.text()`，不新造任何 baseUrl 规则。
 */

import { ApiError, API_BASE_URL, getAuthToken } from './client';

/** 通道分级响应（与服务端 `AiChannels` 一致）。 */
export interface AiChannels {
  /** 是否已配置免复制的取材方式（配置了令牌且端点已挂载）。 */
  l1: boolean;
  /** 单文件 HTML 取材（恒可用）。 */
  l2: boolean;
  /** 只读 URL 取材（恒可用）。 */
  l3: boolean;
  /** 纯文本材料取材（恒可用）。 */
  l4: boolean;
  /** 免复制取材的端点地址；未配置时为 `null`。 */
  mcp_endpoint: string | null;
  /** 中文说明（面向实现者；不含界面禁用词）。 */
  notes: string[];
}

/** 通道分级的默认值：全部回落到「只有文件 / 链接」这一档。 */
const FALLBACK_CHANNELS: AiChannels = {
  l1: false,
  l2: true,
  l3: true,
  l4: true,
  mcp_endpoint: null,
  notes: [],
};

/**
 * 把服务端返回的任意对象收敛成 `AiChannels`（缺字段一律给安全默认值）。
 *
 * @param raw 原始响应体
 * @returns 归一化后的分级
 */
function normalizeChannels(raw: unknown): AiChannels {
  if (raw === null || typeof raw !== 'object') return { ...FALLBACK_CHANNELS };
  const record = raw as Record<string, unknown>;
  const notes = Array.isArray(record['notes'])
    ? record['notes'].filter((item): item is string => typeof item === 'string')
    : [];
  return {
    l1: record['l1'] === true,
    l2: record['l2'] !== false,
    l3: record['l3'] !== false,
    l4: record['l4'] !== false,
    mcp_endpoint: typeof record['mcp_endpoint'] === 'string' ? record['mcp_endpoint'] : null,
    notes,
  };
}

/**
 * 读取通道分级（进抽屉时调用一次）。
 *
 * @param planId 计划 id
 * @returns 通道分级；请求失败时回落到「只有文件 / 链接」档，绝不抛错打断抽屉
 */
export async function getAiChannels(planId: string): Promise<AiChannels> {
  try {
    const url = new URL(`/api/plans/${encodeURIComponent(planId)}/ai-channels`, API_BASE_URL);
    const headers: Record<string, string> = { Accept: 'application/json' };
    const token = getAuthToken();
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetch(url.toString(), { method: 'GET', headers });
    if (!response.ok) return { ...FALLBACK_CHANNELS };
    const text = await response.text();
    const parsed: unknown = text ? JSON.parse(text) : null;
    return normalizeChannels(parsed);
  } catch {
    // 分级只是锦上添花：拿不到就按「文件 / 链接」给材料，保证抽屉可用。
    return { ...FALLBACK_CHANNELS };
  }
}

/**
 * 读取只读纯文本视图（`GET /plan/:id/ai.txt`，`text/plain`）。
 *
 * 【关键】**不要** `JSON.parse` —— 这是机器可读的纯文本，原样返回。
 *
 * @param planId 计划 id
 * @returns 纯文本全文
 * @throws {ApiError} 非 2xx 时抛出（UI 侧据此提示）
 */
export async function getAiTxt(planId: string): Promise<string> {
  // 与 `client.ts` 的 baseUrl 规则完全一致：`new URL(path, API_BASE_URL)`。
  const url = new URL(`/plan/${encodeURIComponent(planId)}/ai.txt`, API_BASE_URL);
  const headers: Record<string, string> = { Accept: 'text/plain' };
  const token = getAuthToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  let response: Response;
  try {
    response = await fetch(url.toString(), { method: 'GET', headers });
  } catch (error) {
    throw new ApiError(0, `网络不可用：${error instanceof Error ? error.message : String(error)}`);
  }
  if (!response.ok) {
    throw new ApiError(response.status, `读取只读视图失败（HTTP ${response.status}）`);
  }
  return response.text();
}
