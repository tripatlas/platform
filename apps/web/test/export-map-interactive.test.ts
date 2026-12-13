/**
 * 导出 HTML 的地图不能是一张固定静态图。
 * ---------------------------------------------------------------
 * 执行共享包内联的运行时脚本后，静态 SVG 应升级为可缩放 / 拖拽的瓦片平面；
 * 点击「＋」必须真的换到更高 zoom 的瓦片，而不是只放大位图。
 */
import { describe, expect, it } from 'vitest';
import { renderTripHtml } from '@tripatlas/shared/renderer';

import { buildReferenceTrip } from '../src/data/referenceTrip';

/** 把完整 HTML 文档挂进 jsdom，并执行渲染器内联脚本。 */
function mountExportedHtml(): void {
  const html = renderTripHtml(buildReferenceTrip());
  const doc = new DOMParser().parseFromString(html, 'text/html');
  document.head.innerHTML = doc.head.innerHTML;
  document.body.innerHTML = doc.body.innerHTML;

  const script = document.querySelector<HTMLScriptElement>('script#trip-renderer');
  expect(script).not.toBeNull();
  // 用 Function 执行与浏览器 `<script>` 相同的源码（jsdom 不执行 innerHTML 注入的脚本）。
  new Function(script!.textContent ?? '')();
}

describe('导出 HTML 交互地图', () => {
  it('运行时把静态示意图升级为瓦片平面，并提供缩放控件', () => {
    mountExportedHtml();

    expect(document.querySelector('.mpsvg__view')).not.toBeNull();
    expect(document.querySelectorAll('.mpsvg__tiles img').length).toBeGreaterThan(0);
    expect(document.querySelectorAll('.mpsvg__zoom button').length).toBe(3);
  });

  it('日期 / 方式筛选会同时收敛导出地图上的线段', () => {
    mountExportedHtml();

    const lineCount = (): number => document.querySelectorAll('.mpsvg__overlay line').length;
    const before = lineCount();
    expect(before).toBeGreaterThan(1);

    document.dispatchEvent(new CustomEvent('trip:filter', { detail: { mode: 'air' } }));
    const after = lineCount();
    expect(after).toBeGreaterThan(0);
    expect(after).toBeLessThan(before);

    document.dispatchEvent(new CustomEvent('trip:filter', { detail: {} }));
    expect(lineCount()).toBe(before);
  });

  it('点击放大后加载更高 zoom 的瓦片', () => {
    mountExportedHtml();

    const zoomOf = (): number => {
      const src = document.querySelector<HTMLImageElement>('.mpsvg__tiles img')?.getAttribute('src') ?? '';
      const match = /[&?]z=(\d+)/.exec(src);
      return Number(match?.[1] ?? '0');
    };
    const before = zoomOf();
    expect(before).toBeGreaterThan(0);

    const buttons = document.querySelectorAll<HTMLButtonElement>('.mpsvg__zoom button');
    buttons[0]!.click();
    expect(zoomOf()).toBe(before + 1);

    buttons[1]!.click();
    expect(zoomOf()).toBe(before);
  });
});
