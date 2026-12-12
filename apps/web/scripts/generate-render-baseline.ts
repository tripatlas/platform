/**
 * 生成同源渲染基线快照。
 * ---------------------------------------------------------------
 * 用法（必须在 `apps/web` 目录下执行）：
 * ```bash
 * npx vite-node scripts/generate-render-baseline.ts
 * ```
 *
 * 【产物】`src/test/__snapshots__/trip-render-reference.html`
 *   = `renderTripHtml(trip)` 的**原始完整 HTML 文档**
 *   （不是挂载后的 fragment，也不是加了 CSS 作用域的版本）。
 *
 * 【与本地播种同源】迁移逻辑直接复用 `src/data/seed.ts` 导出的
 * `buildSeedTrip()`，因此基线与 App 实际展示的数据**在构造路径上就是同一份**，
 * 不存在「基线用一套参数、App 用另一套」导致漂移的可能。
 *
 * 【跨端对拍】移动端仓库存有一份同名同路径的基线快照，两份**逐字节相同**；
 * 任一端改动渲染器输出，对拍门禁都会立刻失败。
 *
 * 【为什么要用 vite-node】因为要复用 TS 源码里的 `buildSeedTrip()`，
 * 普通的 `node` 无法直接加载 `.ts`。
 */

import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Dexie 需要 IndexedDB；本地模块在导入时会构造数据库实例。
import 'fake-indexeddb/auto';

import { renderTripHtml } from '@tripatlas/shared/renderer';
import { buildSeedTrip } from '../src/data/seed';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUTPUT = path.join(HERE, '..', 'src', 'test', '__snapshots__', 'trip-render-reference.html');

/** 渲染参考行程（与本地播种完全同一条路径）。 */
const trip = buildSeedTrip();

/** 渲染产物（原始完整 HTML 文档，不传任何 options）。 */
const rendered = renderTripHtml(trip);

mkdirSync(path.dirname(OUTPUT), { recursive: true });
writeFileSync(OUTPUT, rendered, 'utf8');

const sha256 = createHash('sha256').update(rendered, 'utf8').digest('hex');
console.log('baseline written :', OUTPUT);
console.log('bytes            :', Buffer.byteLength(rendered, 'utf8'));
console.log('sha256           :', sha256);
