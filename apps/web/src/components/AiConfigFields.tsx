/**
 * AI 配置表单字段（个人管理与平台管理共用）。
 *
 * 服务商预设只负责填协议与 Base URL，真正保存的仍是协议 + Base URL + 模型 + Key；
 * 这样任何 OpenAI 兼容网关都能通过「自定义」接入。
 */
import { useState, type InputHTMLAttributes } from 'react';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import { AI_PROTOCOLS, AI_PROTOCOL_LABELS, type AiProtocol } from '@tripatlas/shared/ai';

/** 表单值。 */
export interface AiFormValue {
  protocol: AiProtocol;
  base_url: string;
  model: string;
  api_key: string;
}

/** 服务商预设。 */
interface AiPreset {
  id: string;
  label: string;
  protocol: AiProtocol;
  base_url: string;
  modelHint: string;
}

const PRESETS: readonly AiPreset[] = [
  { id: 'openai', label: 'OpenAI', protocol: 'openai_chat', base_url: 'https://api.openai.com/v1', modelHint: '例如 gpt-4.1-mini' },
  { id: 'deepseek', label: 'DeepSeek', protocol: 'openai_chat', base_url: 'https://api.deepseek.com/v1', modelHint: '例如 deepseek-chat' },
  {
    id: 'qwen',
    label: '通义千问（兼容模式）',
    protocol: 'openai_chat',
    base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    modelHint: '例如 qwen-plus',
  },
  { id: 'moonshot', label: 'Kimi（Moonshot）', protocol: 'openai_chat', base_url: 'https://api.moonshot.cn/v1', modelHint: '例如 moonshot-v1-8k' },
  { id: 'zhipu', label: '智谱 GLM', protocol: 'openai_chat', base_url: 'https://open.bigmodel.cn/api/paas/v4', modelHint: '例如 glm-4-flash' },
  { id: 'openrouter', label: 'OpenRouter', protocol: 'openai_chat', base_url: 'https://openrouter.ai/api/v1', modelHint: '例如 openai/gpt-4o-mini' },
  { id: 'anthropic', label: 'Anthropic', protocol: 'anthropic_messages', base_url: 'https://api.anthropic.com/v1', modelHint: '例如 claude-sonnet-4-5' },
  {
    id: 'gemini',
    label: 'Google Gemini',
    protocol: 'gemini_generate',
    base_url: 'https://generativelanguage.googleapis.com/v1beta',
    modelHint: '例如 gemini-2.5-flash',
  },
  { id: 'custom', label: '自定义地址（协议自选）', protocol: 'openai_chat', base_url: '', modelHint: '填写服务商提供的模型 ID' },
];

/** 组件属性。 */
export interface AiConfigFieldsProps {
  value: AiFormValue;
  onChange: (patch: Partial<AiFormValue>) => void;
  /** 是否已有保存过的 Key（留空即沿用）。 */
  hasSavedKey: boolean;
  /** 保存过的 Key 末四位提示。 */
  keyHint: string | null;
  /** 测试 id 前缀。 */
  testIdPrefix: string;
  disabled?: boolean;
}

/** 找到与当前值匹配的预设。 */
function matchPreset(value: AiFormValue): string {
  const matched = PRESETS.find(
    (preset) => preset.id !== 'custom' && preset.protocol === value.protocol && preset.base_url === value.base_url,
  );
  return matched?.id ?? 'custom';
}

/** AI 配置字段。 */
export function AiConfigFields({
  value,
  onChange,
  hasSavedKey,
  keyHint,
  testIdPrefix,
  disabled = false,
}: AiConfigFieldsProps): JSX.Element {
  const [chosenPreset, setChosenPreset] = useState<string | null>(null);
  const presetValue = chosenPreset ?? matchPreset(value);
  const currentPreset = PRESETS.find((preset) => preset.id === presetValue) ?? PRESETS[PRESETS.length - 1]!;

  const pickPreset = (id: string): void => {
    setChosenPreset(id);
    const preset = PRESETS.find((item) => item.id === id);
    if (!preset || preset.id === 'custom') return;
    onChange({ protocol: preset.protocol, base_url: preset.base_url });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
        <TextField
          select
          size="small"
          label="服务商"
          value={presetValue}
          onChange={(event) => pickPreset(event.target.value)}
          disabled={disabled}
          sx={{ flex: '1 1 240px', minWidth: 0 }}
          SelectProps={{ inputProps: { 'data-testid': `${testIdPrefix}-preset` } }}
        >
          {PRESETS.map((preset) => (
            <MenuItem key={preset.id} value={preset.id}>
              {preset.label}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          select
          size="small"
          label="协议"
          value={value.protocol}
          onChange={(event) => {
            setChosenPreset(null);
            onChange({ protocol: event.target.value as AiProtocol });
          }}
          disabled={disabled}
          sx={{ flex: '1 1 200px', minWidth: 0 }}
          SelectProps={{ inputProps: { 'data-testid': `${testIdPrefix}-protocol` } }}
        >
          {AI_PROTOCOLS.map((protocol) => (
            <MenuItem key={protocol} value={protocol}>
              {AI_PROTOCOL_LABELS[protocol]}
            </MenuItem>
          ))}
        </TextField>
      </div>

      <TextField
        size="small"
        label="Base URL"
        value={value.base_url}
        onChange={(event) => {
          setChosenPreset(null);
          onChange({ base_url: event.target.value });
        }}
        disabled={disabled}
        placeholder="https://api.example.com/v1"
        helperText="只支持公网 HTTPS 地址；内网与本机地址会被拒绝"
        fullWidth
        inputProps={{ 'data-testid': `${testIdPrefix}-base-url`, autoComplete: 'off' } as InputHTMLAttributes<HTMLInputElement>}
      />

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
        <TextField
          size="small"
          label="模型"
          value={value.model}
          onChange={(event) => onChange({ model: event.target.value })}
          disabled={disabled}
          placeholder={currentPreset.modelHint}
          sx={{ flex: '1 1 220px', minWidth: 0 }}
          inputProps={{ 'data-testid': `${testIdPrefix}-model`, autoComplete: 'off' } as InputHTMLAttributes<HTMLInputElement>}
        />
        <TextField
          size="small"
          type="password"
          label="API Key"
          value={value.api_key}
          onChange={(event) => onChange({ api_key: event.target.value })}
          disabled={disabled}
          placeholder={hasSavedKey ? `已保存（${keyHint ?? '••••'}），留空沿用` : '填写 API Key'}
          helperText={hasSavedKey ? '留空表示保留已保存的 Key，填写则替换' : '保存后只显示末四位，不会再回传明文'}
          sx={{ flex: '1 1 280px', minWidth: 0 }}
          inputProps={{ 'data-testid': `${testIdPrefix}-api-key`, autoComplete: 'new-password' } as InputHTMLAttributes<HTMLInputElement>}
        />
      </div>
    </div>
  );
}
