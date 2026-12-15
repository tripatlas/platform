/**
 * 外部 AI 接入文案构造：MCP 配置片段、使用提示词与只读链接。
 * 纯函数便于单测，不把令牌硬编码进任何全局配置。
 */

/** MCP 配置文本入参。 */
export interface McpConfigTextInput {
  endpoint: string;
  token: string;
}

/** 构造可粘贴到 MCP 客户端的 JSON 配置片段。 */
export function buildMcpConfigText(input: McpConfigTextInput): string {
  return JSON.stringify(
    {
      mcpServers: {
        tripatlas: {
          type: 'http',
          url: input.endpoint,
          headers: { Authorization: `Bearer ${input.token}` },
        },
      },
    },
    null,
    2,
  );
}

/** MCP 使用提示词入参。 */
export interface McpPromptInput {
  planId: string;
  planTitle: string;
  endpoint: string;
}

/** 构造给已连接 MCP 的 AI 的使用提示词。 */
export function buildMcpPrompt(input: McpPromptInput): string {
  return [
    `请通过 TripAtlas MCP 服务（${input.endpoint}）修改我的旅行《${input.planTitle}》（plan_id: ${input.planId}）。`,
    '步骤：',
    '1. 先调用 get_trip 读取当前生效版本，记下返回的 version_no；',
    '2. 在保留完整 TripData 结构和未要求修改内容的前提下，按我的要求修改整份行程；',
    '3. 调用 create_draft 提交草稿（plan_id 使用上面的 id，payload 传完整行程，base_version_no 填刚读取的 version_no）；',
    '4. 调用 check_draft 确认冲突与影响摘要，并把 review_path 发给我，由我到平台确认采纳。',
    '不要直接声称行程已经生效，也不要修改账单、成员或结算信息。',
  ].join('\n');
}

/** 构造公开的只读纯文本链接（由分享令牌授权）。 */
export function buildReadonlyLink(planId: string, token: string, origin: string): string {
  const base = origin.replace(/\/+$/, '');
  return `${base}/plan/${encodeURIComponent(planId)}/ai.txt?share=${encodeURIComponent(token)}`;
}
