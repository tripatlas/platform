/**
 * API 传输层（唯一一处直接接触 `fetch` 的地方）。
 * ---------------------------------------------------------------
 * - 路径 / 方法 / 入参 / 出参 **严格对齐服务端接口清单**；
 *   前端不自行发明接口约定；若后端实现与此不一致，应当由后端改，
 *   而不是前端私改。
 * - 鉴权令牌通过 `Authorization: Bearer <token>` 传递；
 *   分享页口令通过 `x-share-password` 头传递（**绝不放进 URL**）。
 * - 后端未就绪时由 `src/data/repository.ts` 探测并整体降级为「本地模式」，
 *   本模块不做降级判断，只负责把失败翻译成 `ApiError`。
 */

import type { Session, User } from '../data/types';

/** API 错误。 */
export class ApiError extends Error {
  /** HTTP 状态码（0 = 网络不可用）。 */
  readonly status: number;
  /** 业务错误码（如 `FORBIDDEN`）。 */
  readonly code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }

  /** 是否为「未登录 / token 过期」。 */
  get isUnauthorized(): boolean {
    return this.status === 401;
  }

  /** 是否为「权限不足」。 */
  get isForbidden(): boolean {
    return this.status === 403;
  }
}

/**
 * 解析 API 基地址。
 *
 * 三档优先级：
 * 1. 显式绝对地址（`https://api.example.com`）→ 原样使用（跨源部署，需服务端
 *    `CORS_ORIGINS` 白名单放行本前端来源）；
 * 2. 显式相对路径（`/api-proxy`）→ 拼到当前 `origin`（同源反代）；
 * 3. **未配置** → 生产取 `window.location.origin`（同源托管：镜像里的 server
 *    同时提供 UI 与 API），开发态退回 `http://localhost:8080`（`vite dev` 在 5173）。
 *
 * 【为什么不能简单回退到 `http://localhost:8080`】生产同源部署时，那会让**远端用户**
 * 把请求打到自己的机器（页面能开、接口全挂，且表现为「本地模式」而不是报错）。
 * 【为什么也不能把 base 写成 `/`】`new URL(path, '/')` 会抛 `Invalid URL` ——
 * base 必须是绝对 URL。所以这里统一归一化成**绝对 origin**，下游三处 `new URL` 才安全。
 */
function resolveApiBaseUrl(): string {
  const raw = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim();
  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  if (raw) {
    if (raw.startsWith('/')) return `${origin}${raw.replace(/\/+$/, '')}`;
    return raw.replace(/\/+$/, '');
  }
  return import.meta.env.DEV ? 'http://localhost:8080' : origin;
}

/** API 基地址（绝对 URL，无尾斜杠）。 */
export const API_BASE_URL: string = resolveApiBaseUrl();

/** 分享页口令（通过请求头传递，绝不放进 URL）。 */
let sharePassword: string | undefined;

/** 设置分享口令。 */
export function setSharePassword(password: string | undefined): void {
  sharePassword = password;
}

let authToken: string | null = null;

/** 设置登录令牌。 */
export function setAuthToken(token: string | null): void {
  authToken = token;
}

/** 读取登录令牌。 */
export function getAuthToken(): string | null {
  return authToken;
}

/** 请求选项。 */
export interface RequestOptions {
  /** HTTP 方法。 */
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  /** 请求体（自动 JSON 序列化）。 */
  body?: unknown;
  /** 查询参数（`undefined` 的键会被忽略）。 */
  query?: Record<string, string | number | boolean | undefined>;
  /** 取消信号。 */
  signal?: AbortSignal;
}

/** 发起一次请求。 */
export async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const url = new URL(path.startsWith('/') ? path : `/${path}`, API_BASE_URL);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  if (sharePassword) headers['x-share-password'] = sharePassword;

  let response: Response;
  try {
    response = await fetch(url.toString(), {
      method: options.method ?? 'GET',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: options.signal,
    });
  } catch (error) {
    throw new ApiError(0, `网络不可用：${error instanceof Error ? error.message : String(error)}`);
  }

  if (response.status === 204) return undefined as T;

  const text = await response.text();
  const payload: unknown = text ? safeJsonParse(text) : null;

  if (!response.ok) {
    const code = extractCode(payload);
    const message = extractMessage(payload) ?? `请求失败（HTTP ${response.status}）`;
    throw new ApiError(response.status, message, code);
  }
  return payload as T;
}

/** 宽松 JSON 解析。 */
function safeJsonParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** 从错误响应体里取错误码。 */
function extractCode(payload: unknown): string | undefined {
  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    const code = record['code'] ?? record['error'] ?? record['error_code'];
    if (typeof code === 'string') return code;
  }
  return undefined;
}

/** 从错误响应体里取错误文案。 */
function extractMessage(payload: unknown): string | undefined {
  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    const message = record['message'] ?? record['detail'] ?? record['error_message'];
    if (typeof message === 'string') return message;
  }
  return undefined;
}

/**
 * 上传 multipart 表单（票据上传）。
 *
 * 不能复用 `request()` —— 它固定以 JSON 序列化请求体。
 *
 * @param path 路径
 * @param form 表单数据
 */
export async function uploadMultipart<T>(path: string, form: FormData): Promise<T> {
  const url = new URL(path.startsWith('/') ? path : `/${path}`, API_BASE_URL);
  const headers: Record<string, string> = {};
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  if (sharePassword) headers['x-share-password'] = sharePassword;

  let response: Response;
  try {
    response = await fetch(url.toString(), { method: 'POST', headers, body: form });
  } catch (error) {
    throw new ApiError(0, `网络不可用：${error instanceof Error ? error.message : String(error)}`);
  }
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  if (!response.ok) {
    throw new ApiError(response.status, extractMessage(safeJsonParse(text)) ?? '上传失败');
  }
  return (text ? safeJsonParse(text) : null) as T;
}

/** 探测后端是否可用（带超时）。 */
export async function probeApi(timeoutMs = 1500): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(new URL('/api/health', API_BASE_URL).toString(), {
      method: 'GET',
      signal: controller.signal,
    });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

/* ── 认证 ─────────────────────────────────────────────────────────── */

/** 认证接口。 */
export const authApi = {
  /** 注册。 */
  register: (body: { email: string; password: string; display_name: string }) =>
    request<{ token: string; user: User }>('/api/auth/register', { method: 'POST', body }),
  /** 登录。 */
  login: (body: { email: string; password: string }) =>
    request<{ token: string; user: User }>('/api/auth/login', { method: 'POST', body }),
  /** 登出。 */
  logout: () => request<void>('/api/auth/logout', { method: 'POST' }),
  /** 当前用户与成员身份。 */
  me: () => request<{ user: User; memberships: unknown[] }>('/api/me'),
};

/** 把后端会话写入传输层（登录后调用）。 */
export function applySession(session: Session): void {
  setAuthToken(session.token);
}
