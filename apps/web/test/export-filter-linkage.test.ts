/**
 * 导出 HTML 的筛选必须真的改「下面的面板」和「地图」，不能只换 chip 选中态。
 * ---------------------------------------------------------------
 * 这条用例直接执行共享包内联的运行时脚本（与浏览器里同一段代码），
 * 覆盖：行程日期 / 方式 → 日卡片，费用日期 / 类型 → 费用表，看点 → 地图聚焦。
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
  new Function(script!.textContent ?? '')();
}

/** 当前渲染出的日卡片编号。 */
function renderedDays(): number[] {
  return [...document.querySelectorAll<HTMLElement>('.daycard')].map((card) =>
    Number(card.getAttribute('data-d')),
  );
}

describe('导出 HTML 的筛选联动', () => {
  it('日期 / 方式筛选会重渲染下方的日卡片', () => {
    mountExportedHtml();
    const trip = buildReferenceTrip();
    expect(renderedDays().length).toBe(trip.days.length);

    document.querySelector<HTMLButtonElement>('#daybar button[data-day="2"]')!.click();
    expect(renderedDays()).toEqual([2]);

    document.querySelector<HTMLButtonElement>('#daybar button[data-day="0"]')!.click();
    const mode = trip.segments[0]!.mode;
    document.querySelector<HTMLButtonElement>(`#typebar button[data-mode="${mode}"]`)!.click();
    const expected = trip.days
      .filter((day) => trip.segments.some((segment) => segment.day_no === day.day_no && segment.mode === mode))
      .map((day) => day.day_no);
    expect(renderedDays()).toEqual(expected);
  });

  it('费用日期 / 类型筛选会重渲染费用明细与汇总', () => {
    mountExportedHtml();
    const trip = buildReferenceTrip();
    const rowCount = (): number =>
      document.querySelectorAll('#costdetail tr:not(.daygrp):not(.sum)').length;
    const before = rowCount();
    expect(before).toBe(trip.budget_items.length);

    document.querySelector<HTMLButtonElement>('#costdaybar button[data-cday="2"]')!.click();
    const day2 = trip.budget_items.filter((item) => item.day_no === 2).length;
    expect(rowCount()).toBe(day2);

    document.querySelector<HTMLButtonElement>('#costdaybar button[data-cday="0"]')!.click();
    const category = trip.budget_items[0]!.category;
    document.querySelector<HTMLButtonElement>(`#costtypebar button[data-ctype="${category}"]`)!.click();
    const categoryRows = trip.budget_items.filter((item) => item.category === category).length;
    expect(rowCount()).toBe(categoryRows);
    expect(document.querySelector('#costtypesum')?.textContent).toContain(category);
  });

  it('点看点 → 导出地图收敛到该地点；再点一次恢复', () => {
    mountExportedHtml();
    const circles = (): number => document.querySelectorAll('.mpsvg__overlay circle').length;
    const before = circles();
    expect(before).toBeGreaterThan(1);

    const spot = document.querySelector<HTMLElement>('.spot[data-key]');
    expect(spot).not.toBeNull();
    spot!.click();
    const focused = circles();
    expect(focused).toBeGreaterThan(0);
    expect(focused).toBeLessThan(before);

    spot!.click();
    expect(circles()).toBe(before);
  });
});
