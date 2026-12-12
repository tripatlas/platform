/**
 * 行程版本切换器。
 * ---------------------------------------------------------------
 * 导入产生**新版本**（旧版本保留可回滚），
 * 因此详情页顶部必须提供版本切换入口。
 */

import type { ItineraryVersion } from '../data/types';

/** 版本切换器属性。 */
export interface VersionSwitcherProps {
  /** 全部版本（按版本号倒序）。 */
  versions: ItineraryVersion[];
  /** 当前版本 id。 */
  currentVersionId: string | null;
  /** 切换回调。 */
  onChange: (versionId: string) => void;
  /** 禁用。 */
  disabled?: boolean;
}

/** 导入级别文案。 */
const LEVEL_LABELS: Readonly<Record<string, string>> = {
  L0: '完美',
  L1: '降级',
  L2: '已确认',
  L3: '受限',
};

/** 版本切换器。 */
export function VersionSwitcher({
  versions,
  currentVersionId,
  onChange,
  disabled = false,
}: VersionSwitcherProps): JSX.Element {
  if (versions.length === 0) {
    return <span className="ta-muted ta-small">暂无版本</span>;
  }
  const current = versions.find((item) => item.id === currentVersionId) ?? versions[0];
  return (
    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      <span className="ta-muted ta-small">版本</span>
      <select
        value={current?.id ?? ''}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        data-testid="version-switcher"
        style={{
          border: '1px solid var(--line)',
          borderRadius: 'var(--radius-sm)',
          background: 'var(--card)',
          color: 'var(--ink)',
          padding: '4px 8px',
          fontSize: 12.5,
          fontFamily: 'inherit',
        }}
      >
        {versions.map((version) => (
          <option key={version.id} value={version.id}>
            v{version.version_no}
            {version.import_level ? ` · ${LEVEL_LABELS[version.import_level] ?? version.import_level}` : ''}
          </option>
        ))}
      </select>
    </label>
  );
}

export default VersionSwitcher;
