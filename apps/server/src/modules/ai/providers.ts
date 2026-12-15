/**
 * 主流 AI 协议适配器。
 *
 * 只使用标准 HTTPS JSON 请求，不引入供应商 SDK：OpenAI 兼容 Chat Completions、
 * Anthropic Messages、Google Gemini generateContent 三条路径覆盖主流供应商。
 * Key 只放进请求头，绝不进 URL；上游错误正文不回传、不记录。
 */
import { AI_PROTOCOLS, type AiProtocol } from '@tripatlas/shared/ai';

import { AppError } from '../../lib/errors.js';
import {
  buildEndpointUrl,
  requestHttpsJson,
  resolvePublicHttpsTarget,
  type JsonRequester,
  type SafeTarget,
} from './safeHttp.js';

/** 运行时凭据（只在服务端内存中使用）。 */
export interface AiRuntimeConfig {
  protocol: AiProtocol;
  baseUrl: string;
  model: string;
  apiKey: string;
}

/** 连通测试结果。 */
export interface AiConnectionTestResult {
  ok: boolean;
  code: string | null;
  message: string;
  latency_ms: number;
}

/** 供应商客户端依赖（单测可注入目标解析与传输）。 */
export interface AiProviderClientOptions {
  /** 解析并校验 Base URL；缺省用公网 HTTPS 解析。 */
  resolveTarget?: (baseUrl: string) => Promise<SafeTarget>;
  /** 出站 JSON 请求；缺省用钉住已校验地址的 HTTPS 实现。 */
  requester?: JsonRequester;
  /** 用于单测断言请求构造。 */
  generateTimeoutMs?: number;
  testTimeoutMs?: number;
}

/** 供应商客户端。 */
export interface AiProviderClient {
  /** 最小请求测试鉴权 / 模型 / 网络，不携带任何用户数据。 */
  testConnection(config: AiRuntimeConfig): Promise<AiConnectionTestResult>;
  /** 生成一次；失败抛 AppError。 */
  generate(
    config: AiRuntimeConfig,
    prompt: string,
    options?: { signal?: AbortSignal; maxOutputChars?: number },
  ): Promise<{ text: string }>;
}

/** 协议断言（防止绕过路由校验直接调用适配器）。 */
function assertProtocol(protocol: string): asserts protocol is AiProtocol {
  if (!(AI_PROTOCOLS as readonly string[]).includes(protocol)) {
    throw new AppError(400, 'AI_CONFIG_INVALID', { field: 'protocol' }, '不支持的 AI 协议');
  }
}

/** 构造协议请求。 */
function buildRequest(
  config: AiRuntimeConfig,
  prompt: string,
  maxTokens: number,
  jsonMode: boolean,
): { headers: Record<string, string>; body: string } {
  if (config.protocol === 'openai_chat') {
    return {
      headers: { Authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify({
        model: config.model,
        messages: [{ role: 'user', content: prompt }],
        max_tokens: maxTokens,
      }),
    };
  }
  if (config.protocol === 'anthropic_messages') {
    return {
      headers: {
        'x-api-key': config.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: config.model,
        max_tokens: maxTokens,
        messages: [{ role: 'user', content: prompt }],
      }),
    };
  }
  return {
    headers: { 'x-goog-api-key': config.apiKey },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        maxOutputTokens: maxTokens,
        ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
      },
    }),
  };
}

/** 取对象（非数组）。 */
function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** 从协议响应中提取文本；结构不符抛 AI_BAD_RESPONSE。 */
function extractText(protocol: AiProtocol, json: unknown): string {
  if (protocol === 'openai_chat') {
    const choices = asRecord(json)?.['choices'];
    const first = Array.isArray(choices) ? asRecord(choices[0]) : null;
    const message = asRecord(first?.['message']);
    const content = message?.['content'];
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      const text = content
        .map((part) => {
          const block = asRecord(part);
          return typeof block?.['text'] === 'string' ? block['text'] : '';
        })
        .join('');
      if (text) return text;
    }
    if (typeof first?.['text'] === 'string') return first['text'];
    throw new AppError(502, 'AI_BAD_RESPONSE', {}, 'AI 服务返回的内容结构无法识别');
  }
  if (protocol === 'anthropic_messages') {
    const content = asRecord(json)?.['content'];
    if (!Array.isArray(content)) {
      throw new AppError(502, 'AI_BAD_RESPONSE', {}, 'AI 服务返回的内容结构无法识别');
    }
    const text = content
      .map((part) => {
        const block = asRecord(part);
        return block?.['type'] === 'text' && typeof block['text'] === 'string' ? block['text'] : '';
      })
      .join('');
    return text;
  }
  const candidates = asRecord(json)?.['candidates'];
  const first = Array.isArray(candidates) ? asRecord(candidates[0]) : null;
  const content = asRecord(first?.['content']);
  const parts = content?.['parts'];
  if (!Array.isArray(parts)) {
    throw new AppError(502, 'AI_BAD_RESPONSE', {}, 'AI 服务返回的内容结构无法识别');
  }
  return parts
    .map((part) => {
      const block = asRecord(part);
      return typeof block?.['text'] === 'string' ? block['text'] : '';
    })
    .join('');
}

/** 上游非 2xx → 用户可读且不含上游正文的错误。 */
function mapHttpError(status: number): AppError {
  if (status === 401 || status === 403) {
    return new AppError(502, 'AI_AUTH_FAILED', {}, 'AI 服务鉴权失败，请检查 API Key');
  }
  if (status === 404) {
    return new AppError(502, 'AI_MODEL_NOT_FOUND', {}, 'AI 服务或模型不存在，请检查地址与模型名称');
  }
  if (status === 429) {
    return new AppError(429, 'AI_RATE_LIMITED', {}, 'AI 服务限流或额度不足，请稍后重试');
  }
  if (status === 400 || status === 422) {
    return new AppError(502, 'AI_REQUEST_REJECTED', {}, 'AI 服务拒绝了请求，请检查模型名称与参数');
  }
  if (status >= 500) {
    return new AppError(502, 'AI_UPSTREAM_ERROR', {}, 'AI 服务暂时不可用，请稍后重试');
  }
  return new AppError(502, 'AI_BAD_RESPONSE', { status }, 'AI 服务返回了异常响应');
}

/**
 * 创建默认供应商客户端。
 *
 * @param options 可注入依赖（单测）。
 */
export function createAiProviderClient(options: AiProviderClientOptions = {}): AiProviderClient {
  const resolveTarget = options.resolveTarget ?? ((baseUrl: string) => resolvePublicHttpsTarget(baseUrl));
  const requester = options.requester ?? requestHttpsJson;
  const testTimeoutMs = options.testTimeoutMs ?? 15_000;
  const generateTimeoutMs = options.generateTimeoutMs ?? 180_000;

  async function call(
    config: AiRuntimeConfig,
    prompt: string,
    callOptions: {
      maxTokens: number;
      timeoutMs: number;
      maxBytes: number;
      jsonMode: boolean;
      signal?: AbortSignal;
    },
  ): Promise<string> {
    assertProtocol(config.protocol);
    if (!config.apiKey) throw new AppError(400, 'AI_KEY_MISSING', {}, '缺少 API Key');
    if (!config.model.trim()) throw new AppError(400, 'AI_CONFIG_INVALID', { field: 'model' }, '模型名称不能为空');
    const target = await resolveTarget(config.baseUrl);
    const url = buildEndpointUrl(target.url.toString().replace(/\/+$/, ''), config.protocol, config.model);
    const request = buildRequest(config, prompt, callOptions.maxTokens, callOptions.jsonMode);
    const response = await requester({
      url,
      method: 'POST',
      headers: request.headers,
      body: request.body,
      timeoutMs: callOptions.timeoutMs,
      maxBytes: callOptions.maxBytes,
      addresses: target.addresses,
      ...(callOptions.signal ? { signal: callOptions.signal } : {}),
    });
    if (response.status < 200 || response.status >= 300) throw mapHttpError(response.status);
    const text = extractText(config.protocol, response.json);
    if (!text.trim()) throw new AppError(502, 'AI_BAD_RESPONSE', {}, 'AI 服务返回了空内容');
    return text;
  }

  return {
    async testConnection(config) {
      const startedAt = Date.now();
      try {
        await call(config, '请只回复 OK', {
          // 给推理型模型留出思考余量，避免 64 token 全花在推理上、正文为空被误判失败。
          maxTokens: 256,
          timeoutMs: testTimeoutMs,
          maxBytes: 128 * 1024,
          jsonMode: false,
        });
        return { ok: true, code: null, message: '连接成功', latency_ms: Date.now() - startedAt };
      } catch (error) {
        if (error instanceof AppError) {
          return { ok: false, code: error.code, message: error.message, latency_ms: Date.now() - startedAt };
        }
        return {
          ok: false,
          code: 'AI_BAD_RESPONSE',
          message: '连接测试失败，请检查地址、模型与密钥',
          latency_ms: Date.now() - startedAt,
        };
      }
    },

    async generate(config, prompt, generateOptions = {}) {
      const text = await call(config, prompt, {
        maxTokens: 8192,
        timeoutMs: generateTimeoutMs,
        maxBytes: 2 * 1024 * 1024,
        jsonMode: true,
        ...(generateOptions.signal ? { signal: generateOptions.signal } : {}),
      });
      if (generateOptions.maxOutputChars && text.length > generateOptions.maxOutputChars) {
        throw new AppError(502, 'AI_OUTPUT_INVALID', {}, '模型返回内容过长，未生成草稿');
      }
      return { text };
    },
  };
}
