/**
 * 可编辑锚点注解器（**DOM 侧**，M2）。
 * ---------------------------------------------------------------
 * 【为什么在 DOM 侧打标，而不是让渲染器发 `data-eid`】
 * `renderDayCards` 的源码会被逐字内联进导出 HTML 的运行时 `<script id="trip-renderer">`
 * （同源渲染），因此**改它的函数体会改变导出字节与指纹** —— 与「默认输出逐字节不变」红线冲突。
 * 所以稳定锚点改在**挂载后的 DOM 上**追加：
 * - 渲染产物字符串里**不出现**任何 `data-eid`（基线逐字节不变、指纹不变）；
 * - 由宿主在挂载后调用 `annotateEditableAnchors(root, data)` 把锚点写到真实节点上；
 * - 渲染器自己重渲染（点日期 / 方式 chip 时替换 `#daylist` 的 innerHTML）后，
 *   由 `MutationObserver` **重新打标**，保证「筛完不丢锚点」。
 *
 * 【R-6 约束】本模块**顶层不执行任何 DOM 访问**，只导出函数；DOM 类型来自全局
 * `lib.dom`，运行期只在被调用时才接触 `document` 侧对象。
 *
 * 【打标顺序的唯一真源】`h2` / `ol.slots > li` / `.daynote` 的顺序一律来自
 * `projection.expectedDayNodes()`（与 `renderDayCards` 同序），Web 端不得另写一套顺序判断。
 */

import type { TripData } from '../types/index.js';
import { EID_ATTRIBUTE, expectedDayNodes, type EidDescriptor } from './projection.js';

/**
 * 取某天内层节点序列里**只属于 `<li>`** 的锚点（餐食 / 时段正文）。
 *
 * @param data 行程数据
 * @param dayNo 行程日
 * @returns 与 `ol.slots > li` 一一对应的锚点序列
 */
function liDescriptors(data: TripData, dayNo: number): EidDescriptor[] {
  return expectedDayNodes(data, dayNo).filter(
    (node) => node.kind === 'meal' || node.kind === 'slot',
  );
}

/**
 * 把一个 `<li>` 描述符渲染成 eid 字符串。
 *
 * @param dayNo 行程日
 * @param descriptor 餐食 / 时段描述符
 * @returns 对应 `data-eid` 值（其它类型返回空串，交由调用方跳过）
 */
function liEid(dayNo: number, descriptor: EidDescriptor): string {
  if (descriptor.kind === 'meal') return `day:${dayNo}:meal:${descriptor.meal_slot}`;
  if (descriptor.kind === 'slot') return `day:${dayNo}:slot:${descriptor.slot_key}`;
  return '';
}

/**
 * 给单张日卡片的 DOM 节点打标（幂等；只改属性、不增删节点）。
 *
 * @param article 日卡片元素
 * @param data 行程数据
 * @param dayNo 行程日
 */
function annotateArticle(article: Element, data: TripData, dayNo: number): void {
  // 日卡片容器。
  article.setAttribute(EID_ATTRIBUTE, `day:${dayNo}`);

  // 当日标题 `<h2>`。
  const title = article.querySelector('h2');
  if (title) title.setAttribute(EID_ATTRIBUTE, `day:${dayNo}:title`);

  // 时段 / 餐食 `<li>`：按 expectedDayNodes 的 <li> 序列顺序对齐。
  const liNodes = article.querySelectorAll('ol.slots > li');
  const descriptors = liDescriptors(data, dayNo);
  const limit = Math.min(liNodes.length, descriptors.length);
  for (let index = 0; index < limit; index += 1) {
    const node = liNodes[index];
    const descriptor = descriptors[index];
    if (!node || !descriptor) continue;
    const eid = liEid(dayNo, descriptor);
    if (eid !== '') node.setAttribute(EID_ATTRIBUTE, eid);
  }

  // 当天备注。
  const note = article.querySelector('.daynote');
  if (note) note.setAttribute(EID_ATTRIBUTE, `day:${dayNo}:note`);

  // 看点：`data-key` 即 place_key。
  for (const spot of article.querySelectorAll('.spot[data-key]')) {
    const key = spot.getAttribute('data-key');
    if (key) spot.setAttribute(EID_ATTRIBUTE, `day:${dayNo}:spot:${key}`);
  }

  // 交通段：`data-segment-id` 即 segment.id。
  for (const mini of article.querySelectorAll('.mini[data-segment-id]')) {
    const id = mini.getAttribute('data-segment-id');
    if (id) mini.setAttribute(EID_ATTRIBUTE, `seg:${id}`);
  }
}

/**
 * 给一段已挂载的行程 DOM 打上稳定锚点，并在渲染器重渲染后自动重打。
 *
 * @param root 已挂载渲染产物的宿主元素（包含 `#daylist`）
 * @param data 行程数据（唯一真源）
 * @returns cleanup：断开观察器（在宿主卸载时调用）
 */
export function annotateEditableAnchors(root: HTMLElement, data: TripData): () => void {
  const annotateNow = (): void => {
    const daylist = root.querySelector<HTMLElement>('#daylist');
    if (!daylist) return;
    for (const article of daylist.querySelectorAll('article.daycard')) {
      const dayNo = Number(article.getAttribute('data-d'));
      if (!Number.isInteger(dayNo) || dayNo < 1) continue;
      annotateArticle(article, data, dayNo);
    }
  };

  // 首次打标（同步，挂载后即可用）。
  annotateNow();

  // 渲染器重渲染（替换 `#daylist` 的 innerHTML）后重新打标。
  // 只观察 childList / subtree；打标仅改属性（且 `attributes: false`）→ 不会自触发死循环。
  let observer: MutationObserver | null = null;
  const daylist = root.querySelector<HTMLElement>('#daylist');
  if (daylist && typeof MutationObserver !== 'undefined') {
    observer = new MutationObserver(() => annotateNow());
    observer.observe(daylist, { childList: true, subtree: true, attributes: false });
  }

  return () => {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
  };
}
