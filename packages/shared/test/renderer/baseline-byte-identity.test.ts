/**
 * M2 · 同源渲染基线**逐字节自证**（仓内门禁，不依赖 apps/web）。
 * ---------------------------------------------------------------
 * 【要证明的事】
 * `renderTripHtml(buildReferenceTrip())` 的**默认产物**（默认 options）
 * 与历史基线**逐字节相同**：sha256 = `5228fd79…`，字节数 = `212013`。
 *
 * 这条是 M2 的核心门禁：投影层 / 稳定 id 的加入**不得**改变默认导出字节。
 * ⚠️ 若变红，**说明渲染器默认产物被改了**，应查根因 —— **不许**为了变绿改期望值。
 *
 * 【数据来源】与 `scripts/render-baseline.mjs` 完全一致：
 * `src/__fixtures__/reference-sample.json` + `migrateLegacyToTripData(legacy, { travelers: 3 })`。
 */
import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { migrateLegacyToTripData } from '../../src/migrate/index.js';
import { renderTripHtml } from '../../src/renderer/index.js';
import { loadLegacyFixture } from '../helpers/fixture.js';

/** 基线固定 sha256（与 apps/web `test/render-baseline.test.ts` 同值）。 */
const BASELINE_SHA256 = '5228fd79429c0095c3f7961b3cbb111afdf809c40aae78966cdf894bcb5b2e5a';

/** 基线固定字节数。 */
const BASELINE_BYTES = 212013;

/** 计算 sha256（十六进制小写）。 */
function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

describe('M2 · 默认产物逐字节不变（核心门禁）', () => {
  // 与 render-baseline.mjs 同一条构造路径（迁移参数显式钉死 travelers=3，避免年份漂移）。
  const legacy = loadLegacyFixture();
  const { data } = migrateLegacyToTripData(legacy, { travelers: 3 });
  const html = renderTripHtml(data);

  it('字节数与基线一致（212013）', () => {
    expect(Buffer.byteLength(html, 'utf8')).toBe(BASELINE_BYTES);
  });

  it('sha256 与基线一致（5228fd79…）', () => {
    expect(sha256(html)).toBe(BASELINE_SHA256);
  });

  it('迁移参数已显式钉死（不随墙上时钟漂移）', () => {
    expect(data.meta.date_from).toBe('2031-05-01');
    expect(data.meta.date_to).toBe('2031-05-09');
    expect(data.meta.travelers).toBe(3);
    expect(data.title).toBe('合成样例');
  });

  it('默认产物确定（同一数据渲染两次完全相同）', () => {
    const { data: again } = migrateLegacyToTripData(loadLegacyFixture(), { travelers: 3 });
    expect(renderTripHtml(again)).toBe(html);
  });
});
